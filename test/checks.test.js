// Unit tests for the checks that every AI answer goes through (node --test).
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { contains, contrast, extractJson, isPromptEcho, slugify } from '../lib/util.js';
import { approvalProblem, contentHash, fixContrast, validateAnalysis, validateIdeas, validatePost, verifyFacts } from '../lib/validate.js';
import { extractStyle, htmlToText, stems } from '../lib/sources.js';
import { reformatPrompt } from '../lib/prompts.js';

const analysis = () => ({
  summary: 's', audience: 'a', tone: ['warm'], brand_hashtag: '#dida',
  palette: { background: '#fbf4e4', text: '#48301e', accent: '#56652c', accent_text: '#ffffff' },
  fonts: { headline: 'Lora', body: 'Open Sans' }, products: [], forbidden_claims: ['bez šećera'],
  facts: [
    { id: 'f1', claim: 'only plums', excerpt: 'Sastojci: šljiva', source: 'website', url: 'https://www.x.hr/sljiva/', status: 'verified' },
    { id: 'f2', claim: 'vitamins', excerpt: 'pun vitamina', source: 'website', url: 'https://www.x.hr/sljiva/', status: 'verified' },
    { id: 'f3', claim: 'from the brief', excerpt: 'bez dodanog šećera', source: 'brief', url: null, status: 'verified' },
  ],
});

function crawlDir() {
  const dir = mkdtempSync(join(tmpdir(), 'crawl-'));
  mkdirSync(join(dir, 'txt'));
  writeFileSync(join(dir, 'txt', '001.txt'), 'Sastojci:\n  šljiva. Bez dodanog šećera.', 'utf8');
  writeFileSync(join(dir, 'pages.json'), JSON.stringify({ pages: [{ id: '001', url: 'https://www.x.hr/sljiva/' }] }));
  return dir;
}

const checked = () => {
  const a = analysis();
  verifyFacts(a, crawlDir());
  return a;
};

const slide = (kind, extra = {}) => ({ kind, product: null, background: null, headline: 'Didina šljiva', text: 'Samo šljiva u tegli.', ...extra });

const carousel = () => ({
  id: 'post2', format: 'carousel', title: 't', goal: 'saves', fact_ids: ['f1'],
  slides: [slide('cover', { product: 'jar.png', background: { id: 'post2_s1', prompt: 'a kitchen table' } }), slide('text'), slide('cta')],
  caption: 'Probaj uz sir.', hashtags: ['#dida', '#pekmez'], alt_text: ['a', 'b', 'c'],
});

const ctx = (format, id, offer = null) => ({ analysis: checked(), photoFiles: ['jar.png'], offer, format, id });

test('extractJson reads a fenced block or the first object in a chat answer', () => {
  assert.deepEqual(extractJson('Evo:\n```json\n{"a": 1}\n```\nNadam se da pomaže.'), { a: 1 });
  assert.deepEqual(extractJson('Sure! {"a": {"b": [1, 2]}} Done.'), { a: { b: [1, 2] } });
  assert.throws(() => extractJson('no json here'), /nema JSON bloka/);
  assert.deepEqual(extractJson('```json\n{"a": "x"}\n```'), { a: 'x' });
});

test('a prompt pasted back instead of the answer is recognised', () => {
  const prompt = `You are a brand strategist preparing Instagram posts.\n\nBRIEF\nBrand: X\n${'page text '.repeat(80)}\n{"palette": {"background": "#rrggbb"}}`;
  assert.ok(isPromptEcho(prompt, prompt));
  assert.ok(isPromptEcho(`  ${prompt.replace(/\n/g, '\r\n')}  `, prompt)); // copied with other line breaks
  assert.ok(!isPromptEcho('```json\n{"summary": "Brend X…", "palette": {"background": "#ffffff"}}\n```', prompt));
});

test('an answer in prose is flagged, and the convert prompt carries the answer shape', () => {
  assert.throws(() => extractJson('1. Analiza brenda GymBeam\n* Tržišno pozicioniranje: …'), (e) => e.code === 'NO_JSON');
  const p = reformatPrompt('RULES\n- quotes word for word\n\nAnswer with ONE ```json block. Shape:\n{"summary": "…", "facts": []}');
  assert.match(p, /same content again as ONE ```json code block/);
  assert.match(p, /\{"summary": "…", "facts": \[\]\}/);
});

test('slugify and crawl keywords handle Croatian letters', () => {
  assert.equal(slugify('Dida Boža'), 'dida-boza');
  assert.equal(slugify('Đurđevac Čokolada'), 'durdevac-cokolada');
  assert.deepEqual(stems('Pekmez od smokve i šljive'), ['pekme', 'smokv', 'sljiv']);
});

test('contains ignores case, line breaks and quote styles', () => {
  assert.ok(contains('Dida je rekao:\n „Priroda je u najmanjemu NAJVEĆA”', '"priroda je u najmanjemu najveća"'));
});

test('contrast follows WCAG', () => {
  assert.equal(Math.round(contrast('#000000', '#ffffff')), 21);
  assert.ok(contrast('#777777', '#ffffff') < 4.5);
});

test('website facts are usable only when the quote is found again in the stored page', () => {
  const a = analysis();
  const r = verifyFacts(a, crawlDir(), null, 'Pekmez od šljive (bez dodanog šećera)');
  assert.deepEqual(r, { checked: 2, found: 1 });
  assert.equal(a.facts[0].verification.found, true);
  assert.equal(a.facts[0].verification.source_sha256.length, 64);
  assert.equal(a.facts[1].verification.found, false);
  assert.equal(a.facts[2].verification.found, true); // the user wrote it in the brief
});

test('a "brief" fact counts only if the user actually wrote it in the brief', () => {
  const a = analysis();
  a.facts.push({ id: 'f9', claim: 'photos', excerpt: 'Photos uploaded by the user (file names): x.webp', source: 'brief', url: null, status: 'verified' });
  verifyFacts(a, crawlDir(), null, 'zelim hero post najpopularnijeg proizvoda');
  assert.equal(a.facts[2].verification.found, false);
  assert.equal(a.facts[3].verification.found, false);
});

test('superlatives need a source quote; quantity words are fine', () => {
  const a = checked();
  a.facts[0].excerpt = '9000+ proizvoda najširi asortiman na tržištu';
  const post = carousel();
  post.caption = 'Naš najrecenziraniji protein, iz najšireg asortimana, s najmanje 22 g proteina.';
  const p = validatePost(post, { analysis: a, photoFiles: ['jar.png'], offer: null, format: 'carousel', id: 'post2' });
  assert.deepEqual(p, ['superlative "najrecenziraniji" is not supported by a checked source quote.']);
});

test('Paint slides are short jokes; the note is only for Paint', () => {
  const paint = { ...carousel(), id: 'post3', format: 'paint', alt_text: ['a'],
    slides: [slide('paint', { headline: 'Ja: samo vitamin B', text: 'Također ja nakon 40 minuta na webshopu:', note: 'ja, 23:47' })] };
  assert.deepEqual(validatePost(paint, ctx('paint', 'post3')), []);
  paint.slides[0].headline = 'Više od 9.000 proizvoda na jednom mjestu';
  paint.slides[0].text = 'Dođeš po jedan Vitamin B-Complex i shvatiš da biraš u ponudi koju prati preko 6 milijuna zadovoljnih kupaca.';
  paint.slides[0].note = 'ovo je predugačka bilješka';
  const p = validatePost(paint, ctx('paint', 'post3'));
  assert.ok(p.some((x) => x.includes('headline is 40 characters (max 26)')));
  assert.ok(p.some((x) => x.includes('max 90')));
  assert.ok(p.some((x) => x.includes('"note"')));
});

test('Instagram quotes are verified only against captions the user pasted', () => {
  const a = analysis();
  a.facts.push({ id: 'f4', claim: 'handmade', excerpt: 'ručni rad', source: 'instagram', url: null, status: 'verified' });
  verifyFacts(a, crawlDir());
  assert.equal(a.facts[3].verification.found, false);
  verifyFacts(a, crawlDir(), 'Nova torba! Ručni rad, svaka je jedinstvena.');
  assert.equal(a.facts[3].verification.method, 'pasted_instagram');
  assert.equal(a.facts[3].verification.found, true);
});

test('unreadable text on a brand colour is swapped for a readable brand colour', () => {
  const a = analysis();
  a.palette = { background: '#ffffff', text: '#00112c', accent: '#ff4100', accent_text: '#ffffff' }; // GymBeam orange + white: 3.5
  const notes = fixContrast(a);
  assert.equal(notes.length, 1);
  assert.equal(a.palette.accent_text, '#00112c');
  assert.ok(contrast(a.palette.accent_text, a.palette.accent) >= 4.5);
  assert.deepEqual(validateAnalysis(a), []);
});

test('analysis with unreadable colours is rejected', () => {
  const a = analysis();
  a.palette.text = '#f0f0f0';
  assert.ok(validateAnalysis(a).some((p) => p.includes('contrast')));
  assert.deepEqual(validateAnalysis(analysis()), []);
});

test('ideas use known formats, checked facts and uploaded photos', () => {
  const ok = { ideas: [{ format: 'hero', title: 't', concept: 'c', fact_ids: ['f1'], product: 'jar.png' }] };
  assert.deepEqual(validateIdeas(ok, checked(), ['jar.png']), []);
  const bad = { ideas: [{ format: 'reel', title: 't', concept: 'c', fact_ids: ['f2'], product: 'x.png' }] };
  const p = validateIdeas(bad, checked(), ['jar.png']);
  assert.ok(p.some((x) => x.includes('format')));
  assert.ok(p.some((x) => x.includes('f2')));
  assert.ok(p.some((x) => x.includes('x.png')));
});

test('a carousel is cover, text slides, cta; backgrounds only on covers', () => {
  assert.deepEqual(validatePost(carousel(), ctx('carousel', 'post2')), []);
  const bad = carousel();
  bad.slides[2].kind = 'text';
  bad.slides[1].background = { id: 'post2_s2', prompt: 'x' };
  const p = validatePost(bad, ctx('carousel', 'post2'));
  assert.ok(p.some((x) => x.includes('slide 3: in a carousel this slide must be "cta"')));
  assert.ok(p.some((x) => x.includes('only cover slides')));
});

test('hero is one cover slide and paint has only paint slides', () => {
  const hero = { ...carousel(), id: 'post1', format: 'hero', slides: [carousel().slides[0]], alt_text: ['a'] };
  assert.deepEqual(validatePost(hero, ctx('hero', 'post1')), []);
  const paint = { ...carousel(), id: 'post3', format: 'paint', slides: [slide('paint'), slide('cover')], alt_text: ['a', 'b'] };
  const p = validatePost(paint, ctx('paint', 'post3'));
  assert.ok(p.some((x) => x.includes('only paint slides')));
});

test('copy rules: forbidden phrase as a whole word, no offer when none is allowed, brand hashtag, unchecked facts', () => {
  const c = carousel();
  c.caption = 'Pekmez bez šećera, sada uz popust!';
  c.hashtags = ['#pekmez'];
  c.fact_ids = ['f2'];
  const p = validatePost(c, ctx('carousel', 'post2'));
  assert.ok(p.some((x) => x.includes('"bez šećera"')));
  assert.ok(p.some((x) => x.includes('no offer')));
  assert.ok(p.some((x) => x.includes('#dida')));
  assert.ok(p.some((x) => x.includes('f2')));
  const ok = carousel();
  ok.caption = 'Bez dodanog šećera. Sada 20 % popusta.'; // "bez šećera" is not inside "bez dodanog šećera"; the offer is allowed
  assert.deepEqual(validatePost(ok, ctx('carousel', 'post2', '20 % popusta')), []);
});

test('approval is bound to the post hash', () => {
  const p = carousel();
  p.approval = { by: 'test', sha256: contentHash(p) };
  assert.equal(approvalProblem(p), null);
  p.slides[0].headline = 'changed';
  assert.match(approvalProblem(p), /changed after/);
  assert.match(approvalProblem(carousel()), /not approved/);
});

test('crawler helpers: page text and CSS colours/fonts', () => {
  const t = htmlToText('<html><script>x()</script><h1>Naslov</h1><p>Prvi&nbsp;red</p><ul><li>jedan</li></ul></html>');
  assert.match(t, /# Naslov/);
  assert.match(t, /Prvi red/);
  assert.doesNotMatch(t, /x\(\)/);
  const s = extractStyle('a{color:#FFF} b{color:#ffffff;font-family:"Lora",serif} c{font-family:inherit}');
  assert.deepEqual(s.colours[0], { value: '#ffffff', count: 2 });
  assert.deepEqual(s.fonts, [{ value: 'Lora', count: 1 }]);
});

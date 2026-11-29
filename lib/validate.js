// Checks for the AI answers (analysis, ideas, one post). Each function returns a list of problems in plain words (empty = OK).
// The same checks run whether the answer came from the Claude API or was pasted from a free chat.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FORMATS, LIMITS } from "./prompts.js";
import { contains, contrast, isHex, readJson, sha256 } from './util.js';

const KINDS = ['cover', 'text', 'cta', 'paint'];
// Claims that are risky for any brand on Instagram (superlatives, health, guarantees). Brand-specific ones come from the analysis.
export const GENERIC_FORBIDDEN = ['najbolji', 'najbolja', 'najbolje', 'liječi', 'lijek za', 'garantirano', 'jamčimo', '100 % prirodno', '100% prirodno', 'bez kemije'];

const urlKey = (u) => String(u || '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '');

// Re-finds each website excerpt in the stored page text and records the page's SHA-256.
// Instagram excerpts are looked up in the captions the user pasted (if any), brief excerpts in the user's own
// brief answers. A fact whose excerpt is not found can not be used by the ideas or the posts.
export function verifyFacts(analysis, crawlDir, instagramText = null, briefText = null) {
  const index = readJson(join(crawlDir, 'pages.json'), { pages: [] });
  const byUrl = new Map(index.pages.map((p) => [urlKey(p.url), p]));
  const read = (p) => {
    const f = join(crawlDir, 'txt', `${p.id}.txt`);
    return existsSync(f) ? readFileSync(f, 'utf8') : '';
  };
  let checked = 0;
  let found = 0;
  for (const fact of analysis.facts) {
    if (fact.source === 'instagram' && instagramText && fact.excerpt && contains(instagramText, fact.excerpt)) {
      fact.verification = { method: 'pasted_instagram', found: true, source_sha256: sha256(instagramText) };
      continue;
    }
    if (fact.source === 'brief') {
      // only what the user actually wrote in the brief counts (not, say, a line about which files were uploaded)
      fact.verification = { method: 'brief', found: Boolean(briefText && fact.excerpt && contains(briefText, fact.excerpt)) };
      continue;
    }
    if (fact.source !== 'website') {
      fact.verification = { method: 'manual', found: false };
      continue;
    }
    checked++;
    // the page the model named first, then any crawled page (the model sometimes names the wrong subpage)
    const named = byUrl.get(urlKey(fact.url));
    const pages = named ? [named, ...index.pages.filter((p) => p !== named)] : index.pages;
    const hit = fact.excerpt ? pages.find((p) => contains(read(p), fact.excerpt)) : null;
    fact.verification = hit
      ? { method: 'excerpt', found: true, page: hit.url, source_sha256: sha256(read(hit)) }
      : { method: 'excerpt', found: false };
    if (hit) found++;
  }
  return { checked, found };
}

// Brand colours are often not readable together (e.g. white on a bright orange). Instead of asking the chat again,
// the text colour is swapped for another brand colour, or black or white, that reaches WCAG 4.5:1. Returns notes in Croatian.
export function fixContrast(a) {
  const notes = [];
  const p = a?.palette;
  if (!p) return notes;
  const fmt = (n) => n.toFixed(1).replace('.', ',');
  for (const [fg, bg, label] of [['text', 'background', 'pozadini'], ['accent_text', 'accent', 'naglasnoj boji']]) {
    if (!isHex(p[fg]) || !isHex(p[bg])) continue;
    const before = contrast(p[fg], p[bg]);
    if (before >= 4.5) continue;
    const options = [p.text, p.background, p.accent, p.accent_text, '#ffffff', '#000000']
      .filter((c) => isHex(c) && c.toLowerCase() !== p[bg].toLowerCase());
    const best = options.find((c) => contrast(c, p[bg]) >= 4.5);
    if (!best) continue; // validateAnalysis reports it
    notes.push(`Tekst na ${label} (${p[bg]}) bio bi ${p[fg]} s kontrastom ${fmt(before)}, a za čitljivost na mobitelu treba barem 4,5. Uzela sam ${best} (kontrast ${fmt(contrast(best, p[bg]))}).`);
    p[fg] = best;
  }
  return notes;
}

export function validateAnalysis(a) {
  const p = [];
  if (!a || typeof a !== 'object') return ['The answer is not a JSON object.'];
  for (const k of ['summary', 'audience', 'brand_hashtag']) if (typeof a[k] !== 'string' || !a[k].trim()) p.push(`"${k}" is missing.`);
  if (!Array.isArray(a.tone) || !a.tone.length) p.push('"tone" must be a list.');
  for (const k of ['background', 'text', 'accent', 'accent_text']) if (!isHex(a.palette?.[k])) p.push(`palette.${k} must be a #rrggbb colour.`);
  if (!p.some((x) => x.startsWith('palette'))) {
    const c1 = contrast(a.palette.text, a.palette.background);
    const c2 = contrast(a.palette.accent_text, a.palette.accent);
    if (c1 < 4.5) p.push(`palette.text on palette.background has contrast ${c1.toFixed(2)}; it must be at least 4.5.`);
    if (c2 < 4.5) p.push(`palette.accent_text on palette.accent has contrast ${c2.toFixed(2)}; it must be at least 4.5.`);
  }
  if (!a.fonts?.headline || !a.fonts?.body) p.push('fonts.headline and fonts.body are required.');
  if (a.brand_hashtag && !/^#[\p{L}\p{N}_]+$/u.test(a.brand_hashtag)) p.push('brand_hashtag must look like #brandname.');
  if (!Array.isArray(a.products)) p.push('"products" must be a list.');
  if (!Array.isArray(a.facts) || !a.facts.length) p.push('"facts" must be a non-empty list.');
  else {
    const ids = new Set();
    for (const f of a.facts) {
      if (!f.id || ids.has(f.id)) p.push(`fact id "${f.id}" is missing or repeated.`);
      ids.add(f.id);
      if (!['website', 'instagram', 'brief', 'label'].includes(f.source)) p.push(`fact ${f.id}: source must be website, instagram or brief.`);
      if (f.source === 'website' && (!f.excerpt || !f.url)) p.push(`fact ${f.id}: website facts need "excerpt" and "url".`);
    }
  }
  if (!Array.isArray(a.forbidden_claims)) p.push('"forbidden_claims" must be a list.');
  return p;
}

export const usableFactIds = (analysis) =>
  new Set(analysis.facts.filter((f) => f.verification?.found).map((f) => f.id));

const FORMAT_KEYS = Object.keys(FORMATS);

// Ideas to choose from: known formats, only checked facts, only uploaded photos.
export function validateIdeas(answer, analysis, photoFiles) {
  const p = [];
  if (!Array.isArray(answer?.ideas) || answer.ideas.length < 1 || answer.ideas.length > 4) return ['"ideas" must be a list of 1-4 ideas.'];
  const usable = usableFactIds(analysis);
  answer.ideas.forEach((idea, i) => {
    const w = `idea ${i + 1}`;
    if (!FORMAT_KEYS.includes(idea.format)) p.push(`${w}: format must be one of ${FORMAT_KEYS.join(', ')}.`);
    if (!idea.title || !idea.concept) p.push(`${w}: "title" and "concept" are required.`);
    for (const id of idea.fact_ids || []) if (!usable.has(id)) p.push(`${w}: fact ${id} is not a checked fact.`);
    if (idea.product && !photoFiles.includes(idea.product)) p.push(`${w}: product photo "${idea.product}" was not uploaded.`);
  });
  return p;
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// One finished post: format rules (slides), sources (facts, photos) and copy rules (length, hashtags, claims, offer).
export function validatePost(post, ctx) {
  const { analysis, photoFiles, offer, format, id } = ctx;
  const p = [];
  if (!post || typeof post !== 'object') return ['The answer is not a JSON object.'];
  if (post.id !== id) p.push(`"id" must be "${id}".`);
  if (post.format !== format) p.push(`"format" must be "${format}" (the chosen idea).`);
  const f = FORMATS[format];
  const slides = Array.isArray(post.slides) ? post.slides : [];
  const [min, max] = f.slides;
  if (slides.length < min || slides.length > max) p.push(`A ${format} post has ${min === max ? min : `${min}-${max}`} slide${max > 1 ? 's' : ''}, got ${slides.length}.`);
  const usable = usableFactIds(analysis);
  const bgIds = new Set();
  slides.forEach((s, j) => {
    const w = `slide ${j + 1}`;
    if (!KINDS.includes(s.kind)) p.push(`${w}: kind must be one of ${KINDS.join(', ')}.`);
    if (format === 'paint' && s.kind !== 'paint') p.push(`${w}: a paint post has only paint slides.`);
    if (format !== 'paint' && s.kind === 'paint') p.push(`${w}: paint slides belong to a paint post.`);
    if (format === 'hero' && s.kind !== 'cover') p.push(`${w}: a hero post is one cover slide.`);
    if (format === 'carousel') {
      const want = j === 0 ? 'cover' : j === slides.length - 1 ? 'cta' : 'text';
      if (s.kind !== want) p.push(`${w}: in a carousel this slide must be "${want}".`);
    }
    if (s.product && !photoFiles.includes(s.product)) p.push(`${w}: product photo "${s.product}" was not uploaded.`);
    if (s.kind === 'cover') {
      if (!s.background?.id || !s.background?.prompt) p.push(`${w}: a cover needs background.id and background.prompt.`);
      else if (!/^[a-z0-9_]+$/.test(s.background.id)) p.push(`${w}: background.id may use only a-z, 0-9 and _ (e.g. "${id}_s1").`);
      else if (bgIds.has(s.background.id)) p.push(`${w}: background id ${s.background.id} is used twice.`);
      else bgIds.add(s.background.id);
    } else if (s.background) p.push(`${w}: only cover slides have a background.`);
    // a Paint slide is a joke: short headline, one short sentence, an optional little note next to the drawn arrow
    const maxHead = s.kind === 'paint' ? LIMITS.paint_headline : LIMITS.headline;
    const maxText = s.kind === 'paint' ? LIMITS.paint_text : s.kind === 'text' ? LIMITS.slide_text : LIMITS.cover_text;
    if ((s.headline || '').length > maxHead) p.push(`${w}: headline is ${s.headline.length} characters (max ${maxHead}).`);
    if ((s.text || '').length > maxText) p.push(`${w}: text is ${s.text.length} characters (max ${maxText}).`);
    if (s.note && (s.kind !== 'paint' || String(s.note).length > LIMITS.paint_note)) p.push(`${w}: "note" is only for paint slides, at most ${LIMITS.paint_note} characters.`);
    if (!(s.headline || s.text)) p.push(`${w}: no text at all.`);
  });
  for (const fid of post.fact_ids || []) if (!usable.has(fid)) p.push(`fact ${fid} is not a checked fact.`);
  if (!post.caption || post.caption.length > LIMITS.caption) p.push(`caption is missing or longer than ${LIMITS.caption} characters.`);
  const tag = analysis.brand_hashtag.toLowerCase();
  if (!Array.isArray(post.hashtags) || post.hashtags.length < 1 || post.hashtags.length > LIMITS.hashtags) p.push(`1-${LIMITS.hashtags} hashtags.`);
  else if (!post.hashtags.map((h) => String(h).toLowerCase()).includes(tag)) p.push(`hashtags must include ${analysis.brand_hashtag}.`);
  if (!Array.isArray(post.alt_text) || post.alt_text.length !== slides.length) p.push('one alt_text per slide.');

  const forbidden = [...new Set([...GENERIC_FORBIDDEN, ...(analysis.forbidden_claims || [])].map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
  const all = [post.caption, ...slides.flatMap((s) => [s.headline, s.text, s.note]), ...(post.alt_text || [])].join(' \n ').toLowerCase();
  for (const word of forbidden) {
    if (new RegExp(`(^|[^\\p{L}])${escRe(word)}($|[^\\p{L}])`, 'u').test(all)) p.push(`uses the forbidden phrase "${word}".`);
  }
  for (const word of unsupportedSuperlatives(all, analysis)) p.push(`superlative "${word}" is not supported by a checked source quote.`);
  if (!offer && /(popust|akcij|sniženj|rasprodaj|€|\beur\b|\d+\s?%\s*(off|manje))/i.test(all)) p.push('mentions a price or discount, but the brief allows no offer.');
  return p;
}

// Croatian superlatives start with "naj" (najbolji, najprodavaniji, najrecenziraniji…). One may be used only when a
// checked source quote has it too (e.g. "najširi asortiman" on the website). Quantity words are not claims.
const NEUTRAL_NAJ = new Set(['najmanje', 'najviše', 'najčešće', 'najprije', 'najkasnije', 'najranije', 'najzad', 'najednom', 'najposlije']);

export function unsupportedSuperlatives(text, analysis) {
  const words = [...new Set(String(text).toLowerCase().match(/(?<![\p{L}])naj\p{L}{3,}/gu) || [])];
  const sources = analysis.facts.filter((f) => f.verification?.found).map((f) => String(f.excerpt || '').toLowerCase()).join(' \n ');
  // the same word in another form counts (najširi / najšireg): compare "naj" + the first 3 letters of the word
  return words.filter((w) => !NEUTRAL_NAJ.has(w) && !sources.includes(w.slice(0, 6)));
}

// Hash of the content without the approval itself: any later edit makes the approval stale.
export function contentHash(obj) {
  const { approval, ...body } = obj;
  const canon = (v) => (Array.isArray(v) ? v.map(canon)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  return sha256(JSON.stringify(canon(body)));
}

export function approvalProblem(obj) {
  if (!obj?.approval?.sha256) return 'The post is not approved.';
  if (obj.approval.sha256 !== contentHash(obj)) return 'The post changed after it was approved.';
  return null;
}

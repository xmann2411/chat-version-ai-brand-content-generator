// The conversation. The chat is a guided flow: each step asks one thing, and the answer moves it to the next step.
// After the brief and the brand analysis it works one post at a time:
//   3 ideas -> the user picks one -> the post (slides, text, caption) -> approval -> backgrounds -> PNGs + QA
//   -> "another post?" with the remaining ideas, new ideas or the user's own wish. As many posts as the user wants.
// State lives in projects/<slug>/state.json, so a project can be closed and continued later.
// Messages carry an optional "ui" widget that the browser draws (buttons, upload, prompt to copy, ideas, post, gallery, QA).
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { apiAvailable, runClaude, MODEL } from './llm.js';
import { analysisFixPrompt, analysisPrompt, ideasPrompt, postPrompt, reformatPrompt } from './prompts.js';
import { renderPost, runQa } from './render.js';
import { crawl, suggestSources } from './sources.js';
import { extractJson, isPromptEcho, PROJECTS, readJson, safeJoin, slugify, writeJson } from './util.js';
import { contentHash, fixContrast, validateAnalysis, validateIdeas, validatePost, verifyFacts } from './validate.js';

export const projectDir = (slug) => safeJoin(PROJECTS, slugify(slug));
const file = (state, name) => join(projectDir(state.slug), name);

export const FORMAT_LABEL = { hero: 'hero objava (jedna slika)', carousel: 'karusel', paint: 'Paint objava' };

export function loadState(slug) {
  return readJson(join(projectDir(slug), 'state.json'));
}

function save(state) {
  writeJson(file(state, 'state.json'), state);
  return state;
}

const today = () => new Date().toISOString().slice(0, 10);

function bot(state, text, ui = null) {
  state.messages.push({ from: 'bot', text, ...(ui ? { ui } : {}) });
}

function user(state, text) {
  state.messages.push({ from: 'user', text });
}

// The AI steps all show the same widget: the prompt to copy, links to free chats, a paste box,
// and (if a key is set) a button that sends the prompt to Claude instead.
function askLlm(state, step, prompt, intro, extra = null) {
  state.step = step;
  state.prompts[step] = prompt;
  bot(state, intro, { type: 'llm', step, prompt, api: apiAvailable(), model: MODEL, ...(extra ? { extra } : {}) });
}

export async function createProject(brand) {
  const slug = slugify(brand);
  const dir = projectDir(slug);
  if (existsSync(join(dir, 'state.json'))) return loadState(slug);
  mkdirSync(dir, { recursive: true });
  const state = {
    slug, brand: brand.trim(), created: today(), step: 'sources', sources: [],
    brief: {}, photos: { logo: null, products: [] }, prompts: {}, backgrounds: {},
    ideas: [], used_ideas: [], posts: [], current: null, idea_counter: 0, messages: [],
  };
  user(state, brand.trim());
  const suggestions = await suggestSources(brand, slug);
  const found = suggestions.filter((s) => s.kind === 'website').length;
  bot(state, found
    ? `Super. Našla sam ${found === 1 ? 'web stranicu koja odgovara' : `${found} web stranice koje odgovaraju`}, a Instagram adresu sam pogodila po imenu. Označi što je točno, ispravi ili dodaj svoje izvore. Ako želiš objave o određenim proizvodima, dodaj i adrese njihovih stranica: pročitat ću ih prve.`
    : 'Nisam našla web stranicu po imenu brenda. Upiši adresu weba ako postoji, i provjeri Instagram adresu koju sam pogodila. Ako želiš objave o određenim proizvodima, dodaj i adrese njihovih stranica.',
  // only the first website is ticked: a .com with the same name can be a different company or a parked domain
  { type: 'sources', items: suggestions.map((s, i) => ({ ...s, checked: s.kind === 'website' && i === 0 })) });
  return save(state);
}

const GOALS = [
  { label: 'Spremanja (recepti, savjeti)', value: 'saves: useful content people save' },
  { label: 'Interes za kupnju', value: 'purchase interest: show the product and where to buy' },
  { label: 'Reakcije i dijeljenja', value: 'shares: humour and personality' },
  { label: 'Mješavina', value: 'a mix: saves, purchase interest and shares' },
];

const readAnalysis = (dir) => readJson(join(dir, 'analysis.json'));
const made = (s) => s.posts.map((p) => ({ id: p.id, format: p.format, title: p.title }));
const postCtx = (s, dir, format, id) => ({
  analysis: readAnalysis(dir), photoFiles: s.photos.products.map((p) => p.file), offer: s.brief.offer, format, id,
});

// One step forward. action: what the user did; value: what they sent.
export async function handle(state, action, value) {
  const s = state;
  const dir = projectDir(s.slug);
  // The prompt pasted back instead of the chat's answer: explain and show the same step again, without "fixing" anything.
  if (action === 'paste' && s.prompts[s.step] && (isPromptEcho(value, s.prompts[s.step]) || isPromptEcho(value, reformatPrompt(s.prompts[s.step])))) {
    user(s, `(zalijepljen tekst, ${String(value).length} znakova)`);
    const lastUi = [...s.messages].reverse().find((m) => m.from === 'bot' && m.ui)?.ui ?? null;
    bot(s, 'Ovo je prompt, a ne odgovor. Prompt se lijepi u ChatGPT, Gemini ili Claude.ai. Kad chat odgovori, kopiraj njegov odgovor (tekst s ```json blokom) i zalijepi ga ovdje.', lastUi);
    return save(s);
  }
  try {
    switch (s.step) {
      case 'sources': {
        const items = (Array.isArray(value) ? value : []).filter((x) => /^https?:\/\/[^\s]+$/i.test(x.url || ''));
        s.sources = items.map((x) => ({ kind: /instagram\.com/i.test(x.url) ? 'instagram' : 'website', url: x.url.trim() }));
        // the old widget shows the final choice, not the first suggestion
        const ui = [...s.messages].reverse().find((m) => m.ui?.type === 'sources')?.ui;
        if (ui) {
          for (const it of ui.items) it.checked = s.sources.some((x) => x.url === it.url);
          for (const x of s.sources) if (!ui.items.some((it) => it.url === x.url)) ui.items.push({ ...x, note: 'dodala korisnica', checked: true });
        }
        user(s, s.sources.length ? s.sources.map((x) => x.url).join('\n') : 'Nema izvora');
        s.step = 'brief_products';
        bot(s, 'Koje proizvode ili teme želiš u objavama? Npr. „pekmez od smokve i šljive” ili „nova kolekcija torbi”.', { type: 'text', placeholder: 'Proizvodi ili teme…' });
        break;
      }
      case 'brief_products':
        s.brief.products = String(value).trim();
        user(s, s.brief.products);
        s.step = 'brief_goal';
        bot(s, 'Što objave trebaju postići?', { type: 'buttons', options: GOALS });
        break;
      case 'brief_goal': {
        const g = GOALS.find((x) => x.value === value);
        s.brief.goal = value;
        user(s, g ? g.label : String(value));
        s.step = 'brief_offer';
        bot(s, 'Smije li se u objavama spomenuti neka ponuda ili popust? Napiši točno kakva (npr. „50 % na odabrane modele do 30. 11.”).', { type: 'text', placeholder: 'Ponuda…', options: [{ label: 'Nema ponude', value: '' }] });
        break;
      }
      case 'brief_offer':
        s.brief.offer = String(value || '').trim() || null;
        user(s, s.brief.offer || 'Nema ponude');
        s.step = 'brief_avoid';
        bot(s, 'Ima li nešto što objave ne smiju reći ili pokazati?', { type: 'text', placeholder: 'Npr. zdravstvene tvrdnje, cijene…', options: [{ label: 'Ništa posebno', value: '' }] });
        break;
      case 'brief_avoid':
        s.brief.avoid = String(value || '').trim() || null;
        user(s, s.brief.avoid || 'Ništa posebno');
        s.step = 'photos_logo';
        bot(s, 'Pošalji logo brenda (PNG s prozirnom pozadinom je najbolji). Logo slika samo kod, AI ga nikad ne crta, pa ostaje točan.', { type: 'upload', target: 'logo', multiple: false, skip: 'Nemam logo' });
        break;
      case 'photos_logo':
        user(s, action === 'skip' ? 'Nemam logo' : `Logo: ${s.photos.logo?.file}`);
        s.step = 'photos_products';
        bot(s, 'Sad fotografije proizvoda, može ih više. Najbolje su izrezane (PNG bez pozadine). I njih stavlja kod, pa etiketa ostaje prava.', { type: 'upload', target: 'products', multiple: true, skip: 'Bez fotografija proizvoda' });
        break;
      case 'photos_products':
        user(s, action === 'skip' ? 'Bez fotografija proizvoda' : `Fotografije: ${s.photos.products.map((p) => p.file).join(', ')}`);
        if (s.sources.some((x) => x.kind === 'instagram')) {
          s.step = 'instagram';
          bot(s, 'Instagram ne mogu čitati bez prijave. Ako želiš, zalijepi tekst 3–5 nedavnih objava s profila. Uzet ću ga u obzir za ton i teme, a citate iz njega mogu provjeriti.', { type: 'text', multiline: true, placeholder: 'Opisi objava…', options: [{ label: 'Preskoči', value: '' }] });
          break;
        }
        await startAnalysis(s, dir);
        break;
      case 'instagram':
        s.brief.instagram_text = String(value || '').trim() || null;
        user(s, s.brief.instagram_text ? `(zalijepljeno ${s.brief.instagram_text.length} znakova s Instagrama)` : 'Preskoči');
        await startAnalysis(s, dir);
        break;
      case 'analysis':
        onAnalysis(s, dir, await llmAnswer(s, action, value, dir));
        break;
      case 'ideas':
        if (action === 'back') {
          user(s, 'Natrag na ideje');
          ideasWidget(s, 'U redu, evo ideja koje još čekaju.');
          break;
        }
        onIdeas(s, dir, await llmAnswer(s, action, value, dir));
        break;
      case 'pick':
      case 'finished':
        if (action === 'pick') {
          const idea = s.ideas.find((x) => x.id === value);
          if (!idea) throw new Error('Ta ideja više ne postoji.');
          user(s, `${idea.title} (${FORMAT_LABEL[idea.format]})`);
          s.current = { id: `post${s.posts.length + 1}`, idea };
          if (idea.about_product && !idea.product) {
            // a post about a product needs that product's photo: ask before writing the post
            s.step = 'need_photo';
            bot(s, `Ova objava je o proizvodu „${idea.about_product}”, a njegovu fotku nemam. Pošalji fotku (najbolje PNG bez pozadine, npr. s webshopa) ili nastavi bez nje.`,
              { type: 'upload', target: 'products', multiple: false, skip: 'Nastavi bez fotke' });
            break;
          }
          startPost(s, dir);
        } else if (action === 'uploaded') {
          user(s, `Dodane fotke: ${(value || []).join(', ')}`);
          ideasWidget(s, 'Fotke su dodane. Ako želiš ideje koje ih koriste, klikni „Nove ideje”, ili izaberi jednu od ovih.');
        } else if (action === 'more') {
          const wish = String(value || '').trim() || null;
          user(s, wish ? `Nove ideje: ${wish}` : 'Daj mi nove ideje');
          askLlm(s, 'ideas', ideasPrompt(s, readAnalysis(dir), made(s), wish), 'Evo prompta za nove ideje.',
            s.ideas.some((i) => !s.used_ideas.includes(i.id)) ? [{ label: 'Natrag na ideje', action: 'back' }] : null);
        } else if (action === 'finish') {
          user(s, 'To je sve za sad');
          s.step = 'finished';
          bot(s, s.posts.length
            ? `Gotovo, napravili smo ${s.posts.length} ${s.posts.length === 1 ? 'objavu' : s.posts.length < 5 ? 'objave' : 'objava'}. Sve su u mapi projects/${s.slug}/output/. Kad poželiš, možemo nastaviti.`
            : 'U redu. Kad poželiš, možemo napraviti prvu objavu.',
          { type: 'buttons', options: [{ label: 'Još jedna objava', value: null, action: 'more' }] });
        }
        break;
      case 'need_photo':
        if (action === 'uploaded' && value?.length) {
          s.current.idea = { ...s.current.idea, product: value[0] };
          user(s, `Fotka: ${value[0]}`);
        } else {
          user(s, 'Nastavi bez fotke');
        }
        startPost(s, dir);
        break;
      case 'post':
      case 'post_review':
        if (action === 'back') {
          user(s, 'Odustani od ove objave');
          s.current = null;
          ideasWidget(s, 'U redu, ova objava nije napravljena. Evo ideja koje još čekaju.');
          break;
        }
        if (s.step === 'post') await onPostStep(s, dir, action, value);
        else await onReview(s, dir, action, value);
        break;
      case 'backgrounds':
        if (action === 'skip') {
          s.backgrounds[value] = { origin: 'skipped', date: today(), note: 'gradient from the brand palette' };
          return save(s);
        }
        if (action === 'uploaded') return save(s);
        if (action === 'render') {
          user(s, 'Napravi objavu');
          await renderAndCheck(s, dir, readJson(join(dir, 'posts', `${s.current.id}.json`)));
        }
        break;
      default:
        bot(s, `Nepoznat korak: ${s.step}`);
    }
  } catch (err) {
    // show the error and the same widget again, so the user can retry (e.g. paste the answer again)
    const lastUi = [...s.messages].reverse().find((m) => m.from === 'bot' && m.ui)?.ui ?? null;
    if (err.code === 'NO_JSON' && lastUi?.type === 'llm') {
      // the chat answered with prose: a short prompt in the same conversation turns that answer into JSON
      bot(s, 'Chat je odgovorio običnim tekstom umjesto JSON bloka. To se događa s besplatnim chatovima. U istom razgovoru pošalji mu kratki prompt ispod: isti odgovor će prepisati u JSON. Onda njegov novi odgovor zalijepi ovdje.',
        { ...lastUi, reformat: reformatPrompt(s.prompts[s.step]) });
    } else {
      bot(s, `Nešto je pošlo krivo: ${err.message}`, lastUi);
    }
  }
  return save(s);
}

// Text of an AI answer: from Claude (api) or pasted by the user (paste).
async function llmAnswer(s, action, value, dir) {
  const name = s.step === 'post' ? `${s.step}_${s.current.id}` : s.step;
  if (action === 'api') {
    user(s, `Pošalji Claudeu (${MODEL})`);
    const images = s.step === 'analysis' ? s.photos.products.map((p) => p.path) : [];
    const res = await runClaude(s.prompts[s.step], images);
    s.usage = [...(s.usage || []), { step: name, model: res.model, ...res.usage, date: today() }];
    writeFileSync(join(dir, `answer_${name}.txt`), res.text, 'utf8');
    return res.text;
  }
  user(s, `(zalijepljen odgovor, ${String(value).length} znakova)`);
  writeFileSync(join(dir, `answer_${name}.txt`), String(value), 'utf8');
  return String(value);
}

async function startAnalysis(s, dir) {
  const site = s.sources.find((x) => x.kind === 'website');
  let crawlNote = '';
  if (site) {
    const seeds = s.sources.filter((x) => x.kind === 'website' && x !== site).map((x) => x.url);
    const { pages, style } = await crawl(site.url, join(dir, 'crawl'), { keywords: s.brief.products || '', seeds });
    crawlNote = pages.length
      ? `Pročitala sam ${pages.length} stranica s ${new URL(site.url).hostname}. U CSS-u su najčešće boje ${style.colours.slice(0, 5).map((c) => c.value).join(', ')}${style.fonts.length ? `, a fontovi ${style.fonts.slice(0, 3).map((f) => f.value).join(', ')}` : ''}. `
      : 'Web stranicu nisam uspjela pročitati, pa analiza ide samo iz brifa i Instagrama. ';
  }
  const { prompt, note } = analysisPrompt(s, join(dir, 'crawl'));
  askLlm(s, 'analysis', prompt, `${crawlNote}${note ? note + ' ' : ''}Sljedeći korak je analiza brenda.`);
}

const problemsText = (list) => list.map((p) => `- ${p}`).join('\n');
const count = (n, one, few, many) => `${n} ${n === 1 ? one : n < 5 ? few : many}`;

function onAnalysis(s, dir, text) {
  const analysis = extractJson(text);
  const colourNotes = fixContrast(analysis);
  if (colourNotes.length) analysis.palette_fixes = colourNotes;
  const problems = validateAnalysis(analysis);
  if (problems.length) {
    askLlm(s, 'analysis', analysisFixPrompt(s.prompts.analysis.split('\n\nYOUR PREVIOUS ANSWER')[0], problemsText(problems)),
      `Analiza ima ${count(problems.length, 'problem', 'problema', 'problema')}:\n${problemsText(problems)}\n\nEvo prompta koji traži ispravak.`);
    return;
  }
  const briefText = [s.brief.products, s.brief.offer, s.brief.avoid].filter(Boolean).join('\n');
  const { checked, found } = verifyFacts(analysis, join(dir, 'crawl'), s.brief.instagram_text, briefText);
  analysis.verified = { date: today(), website_facts: checked, found };
  writeJson(join(dir, 'analysis.json'), analysis);
  const missing = analysis.facts.filter((f) => f.source === 'website' && !f.verification.found);
  const manual = analysis.facts.filter((f) => f.verification.method === 'manual');
  const fromIg = analysis.facts.filter((f) => f.verification.method === 'pasted_instagram');
  bot(s, 'Analiza je spremljena.', {
    type: 'analysis', summary: analysis.summary, tone: analysis.tone, palette: analysis.palette, fonts: analysis.fonts,
    hashtag: analysis.brand_hashtag, facts: analysis.facts.map((f) => ({ id: f.id, claim: f.claim, source: f.source, ok: f.verification.found })),
    note: [
      ...colourNotes,
      checked ?`${found}/${checked} činjenica s weba ima citat koji sam ponovno pronašla u tekstu stranice.` : '',
      missing.length ? `${missing.length} bez pronađenog citata ne smije se koristiti.` : '',
      fromIg.length ? `${fromIg.length} s Instagrama pronađeno je u zalijepljenim opisima.` : '',
      manual.length ? `${count(manual.length, 'činjenicu', 'činjenice', 'činjenica')} treba provjeriti ručno, pa se zasad ne koristi.` : '',
    ].filter(Boolean).join(' '),
  });
  askLlm(s, 'ideas', ideasPrompt(s, analysis, made(s)), 'Sad ideje za objave. Ovaj prompt traži tri ideje: hero objavu, karusel i Paint objavu. Radit ćemo jednu po jednu.');
}

function ideasWidget(s, intro) {
  const open = s.ideas.filter((i) => !s.used_ideas.includes(i.id));
  s.step = 'pick';
  bot(s, open.length ? intro : 'Sve ideje su iskorištene. Mogu predložiti nove (upiši želju ako je imaš) ili možemo stati ovdje.',
    { type: 'ideas', ideas: open, made: s.posts.length });
}

function onIdeas(s, dir, text) {
  const answer = extractJson(text);
  const analysis = readAnalysis(dir);
  const problems = validateIdeas(answer, analysis, s.photos.products.map((p) => p.file));
  if (problems.length) {
    askLlm(s, 'ideas', `${s.prompts.ideas.split('\n\nYOUR PREVIOUS ANSWER')[0]}\n\nYOUR PREVIOUS ANSWER HAD THESE PROBLEMS. Answer again with the full JSON and fix them:\n${problemsText(problems)}`,
      `Ideje imaju ${count(problems.length, 'problem', 'problema', 'problema')}:\n${problemsText(problems)}\n\nEvo prompta koji traži ispravak.`);
    return;
  }
  // new ideas replace the unused old ones; each gets an id that is never reused
  s.ideas = s.ideas.filter((i) => s.used_ideas.includes(i.id));
  for (const idea of answer.ideas) s.ideas.push({ ...idea, id: `i${++s.idea_counter}` });
  writeJson(join(dir, 'ideas.json'), s.ideas);
  ideasWidget(s, s.posts.length
    ? 'Evo novih ideja. Izaberi jednu.'
    : 'Evo tri ideje. Izaberi jednu i napravit ćemo je do kraja, a ostale čekaju za poslije.');
}

function onPost(s, dir, text) {
  const post = extractJson(text);
  const { id, idea } = s.current;
  const problems = validatePost(post, postCtx(s, dir, idea.format, id));
  delete post.approval;
  writeJson(join(dir, 'posts', `${id}.json`), post);
  if (problems.length) {
    askLlm(s, 'post', postPrompt(s, readAnalysis(dir), idea, id, made(s), `Fix these problems:\n${problemsText(problems)}`, post),
      `Objava ima ${count(problems.length, 'problem', 'problema', 'problema')}:\n${problemsText(problems)}\n\nEvo prompta koji traži ispravak. Ako se ne slažeš s provjerom, možeš nastaviti, ali QA će to pokazati kao pad.`,
      [{ label: 'Nastavi s ovom verzijom', action: 'accept_anyway' }, { label: 'Natrag na ideje', action: 'back' }]);
    return;
  }
  reviewPost(s, post);
}

// Shows the prompt that asks for the finished post of the chosen idea (s.current).
function startPost(s, dir) {
  const { idea, id } = s.current;
  askLlm(s, 'post', postPrompt(s, readAnalysis(dir), idea, id, made(s)),
    `Radimo ${FORMAT_LABEL[idea.format]}: „${idea.title}”. Ovaj prompt traži gotove slajdove s tekstom, opis i hashtagove.`,
    [{ label: 'Natrag na ideje', action: 'back' }]);
}

// The AI answer for the post (from Claude or pasted), or "continue anyway" after failed checks.
async function onPostStep(s, dir, action, value) {
  if (action === 'accept_anyway') {
    user(s, 'Nastavi s ovom verzijom');
    s.current.override = true;
    reviewPost(s, readJson(join(dir, 'posts', `${s.current.id}.json`)));
    return;
  }
  onPost(s, dir, await llmAnswer(s, action, value, dir));
}

// The user approves the post (its hash is recorded) or asks for changes.
async function onReview(s, dir, action, value) {
  const post = readJson(join(dir, 'posts', `${s.current.id}.json`));
  if (action === 'approve') {
    post.approval = { by: 'user in chat', date: today() };
    post.approval.sha256 = contentHash(post);
    writeJson(join(dir, 'posts', `${post.id}.json`), post);
    user(s, 'Odobravam');
    s.posts.push({ id: post.id, format: post.format, title: post.title, status: 'approved' });
    s.used_ideas.push(s.current.idea.id);
    await startBackgrounds(s, dir, post);
    return;
  }
  const feedback = String(value).trim();
  user(s, feedback);
  askLlm(s, 'post', postPrompt(s, readAnalysis(dir), s.current.idea, s.current.id, made(s), feedback, post), 'Dobro, evo prompta za izmjenu.',
    [{ label: 'Natrag na ideje', action: 'back' }]);
}

function reviewPost(s, post) {
  s.step = 'post_review';
  bot(s, 'Evo objave. Pogledaj tekstove i odobri je ili napiši što da promijenim. Pozadine se generiraju tek nakon odobrenja.', { type: 'post', post });
}

export function backgroundPrompt(bg, analysis) {
  return `${bg.prompt}

Photorealistic image for an Instagram post, vertical 4:5 (1080×1350 px).
No text, letters, numbers, logos, labels, packaging or products anywhere in the image.
Keep the lower third and the right side calm and uncluttered: a text panel and a product photo are added there later.
Colours that go well with ${analysis.palette.accent} and ${analysis.palette.background}. Natural light, no people's faces.`;
}

async function startBackgrounds(s, dir, post) {
  const analysis = readAnalysis(dir);
  const covers = post.slides.filter((x) => x.kind === 'cover').map((x) => ({ post: post.id, ...x.background }));
  s.step = 'backgrounds';
  if (!covers.length) {
    user(s, '(ova objava nema pozadina za generiranje)');
    await renderAndCheck(s, dir, post);
    return;
  }
  bot(s, `Trebam ${count(covers.length, 'pozadinu', 'pozadine', 'pozadina')}. Kopiraj prompt u besplatni ChatGPT ili Gemini, spremi sliku i pošalji je ovdje. Pozadinu možeš i preskočiti, tada stavljam prijelaz u bojama brenda.`, {
    type: 'backgrounds', items: covers.map((c) => ({ id: c.id, post: c.post, prompt: backgroundPrompt(c, analysis) })),
  });
}

async function renderAndCheck(s, dir, post) {
  const analysis = readAnalysis(dir);
  const rendered = await renderPost(dir, s, analysis, post);
  const qa = runQa(dir, s, analysis, post, rendered);
  const entry = s.posts.find((p) => p.id === post.id);
  if (entry) entry.status = 'done';
  bot(s, `Objava je gotova: projects/${s.slug}/output/${post.id}/.${rendered.notes.length ? '\n' + rendered.notes.join('\n') : ''}`, { type: 'gallery', posts: [rendered.post] });
  bot(s, `Automatska provjera: ${qa.passed}/${qa.total}. Prije objave pregledaj slike i tekst.`, { type: 'qa', report: qa });
  s.current = null;
  ideasWidget(s, 'Želiš li još jednu objavu? Izaberi jednu od preostalih ideja, traži nove ili upiši svoju želju.');
}

// Saves uploaded files (sent from the browser as base64) and records them in the state.
const IMG = new Set(['.png', '.jpg', '.jpeg', '.webp']);

export function saveUpload(state, target, files) {
  const dir = projectDir(state.slug);
  const saved = [];
  for (const f of files) {
    const ext = extname(f.name || '').toLowerCase();
    if (!IMG.has(ext)) throw new Error(`${f.name}: dopušteni su PNG, JPG i WEBP.`);
    const data = Buffer.from(String(f.data).replace(/^data:[^,]+,/, ''), 'base64');
    if (data.length > 15 * 1024 * 1024) throw new Error(`${f.name}: najviše 15 MB.`);
    let name;
    if (target === 'logo') name = `logo${ext}`;
    else if (target.startsWith('bg:')) name = `${slugify(target.slice(3)).replace(/-/g, '_')}${ext}`;
    else {
      const base = slugify(f.name.slice(0, -ext.length)).replace(/-/g, '_');
      name = `${base}${ext}`;
      for (let i = 2; state.photos.products.some((p) => p.file === name); i++) name = `${base}_${i}${ext}`;
    }
    const sub = target.startsWith('bg:') ? 'backgrounds' : 'photos';
    const path = join(dir, sub, name);
    mkdirSync(join(dir, sub), { recursive: true });
    writeFileSync(path, data);
    saved.push({ file: name, path });
  }
  if (target === 'logo') state.photos.logo = saved[0];
  else if (target === 'products') state.photos.products.push(...saved);
  else if (target.startsWith('bg:')) {
    state.backgrounds[target.slice(3)] = { origin: 'uploaded', file: saved[0].file, tool: files[0].tool || 'not recorded', date: today() };
  }
  return saved;
}

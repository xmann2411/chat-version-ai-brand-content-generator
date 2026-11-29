// Prompts for the AI steps: brand analysis, post ideas, and one finished post at a time (slides + text + caption).
// The same prompt is sent to the Claude API or shown in the chat to copy into a free chat (ChatGPT, Gemini, Claude.ai),
// so both ways produce the same JSON and go through the same checks.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJson } from './util.js';

export const LIMITS = { headline: 40, cover_text: 90, slide_text: 220, caption: 2200, hashtags: 8, paint_headline: 26, paint_text: 90, paint_note: 18 };

// What each post format is made of. The checks in validate.js enforce the same rules.
export const FORMATS = {
  hero: { slides: [1, 1], text: '1 slide, kind "cover": a background image + headline + short text + product photo. One strong image.' },
  carousel: { slides: [3, 6], text: '3-6 slides: first "cover", then "text" slides (title + up to 220 characters, optional product photo), last "cta" (call to action with the logo).' },
  paint: { slides: [1, 3], text: '1-3 slides, all kind "paint": a playful MS Paint style picture drawn by code (product photo + pixel-font headline + short text + a red arrow drawn "with the mouse" from a short note to the product), no background image. It is a joke, like a meme.' },
};

// What makes the Paint post funny instead of an ad in a Paint frame.
const PAINT_RULES = `PAINT RULES (this post is a joke, like a meme, not an ad)
- One idea per slide, in a meme pattern people know: "Kad…", "Ja: … / Također ja: …", "Nitko: … / Ja: …", "Očekivanje / Stvarnost", or a funny confession.
- headline: at most ${LIMITS.paint_headline} characters. text: one short sentence, at most ${LIMITS.paint_text} characters, or "".
- "note": an optional little handwritten label (at most 18 characters, e.g. "ja u 23:47", "ovo uzmi", "moj ponos") — the code draws a red arrow from it to the product photo, so it should make the joke land.
- No sales tone, no lists of facts, no "naša korisnička podrška…". Facts only if they are the joke (e.g. "9.000 proizvoda").
- If an offer is allowed, the joke can be about it, worded exactly as the brief says.`;

const ANSWER_RULE = 'Answer with ONE ```json code block and nothing else: no text before or after it. Use double quotes, no comments, no trailing commas.';

// Free chats tend to answer a long prompt with prose, so the format is stated first as well as last.
const ANSWER_FIRST = 'IMPORTANT: your whole answer must be ONE ```json code block in the shape given at the end of this message. A program reads it. Do not write explanations, headings or anything outside the code block.';

// Sent in the same chat when the answer came back as prose: the chat rewrites its own answer as JSON.
export function reformatPrompt(prompt) {
  const at = prompt.lastIndexOf('Shape:');
  const shape = at === -1 ? '' : prompt.slice(at + 'Shape:'.length).trim();
  return `Your previous answer was not in the format I need. A program reads it, so write the same content again as ONE \`\`\`json code block in exactly this shape, with nothing before or after it. Keep following all the RULES from my first message (for example, quotes copied word for word from the sources, and only claims the sources support).

Shape:
${shape}`;
}

const PRIORITY = /(o-nama|onama|about|prica|story|povijest|\/o-[a-z-]+|nagrad|recept|faq|pitanja)/i;

// Menus, footers and filter lists repeat across pages. Lines that appear on a quarter of the pages (at least 3) are
// left out of the prompt; the stored page text keeps them, so quotes are still checked against the full page.
function boilerplate(texts) {
  if (texts.length < 4) return new Set();
  const count = new Map();
  for (const t of texts) for (const line of new Set(t.split('\n').map((l) => l.trim()).filter(Boolean))) count.set(line, (count.get(line) || 0) + 1);
  const min = Math.max(3, Math.ceil(texts.length / 4));
  return new Set([...count].filter(([, n]) => n >= min).map(([l]) => l));
}

// Pages taken in turn from each folder (story, recipes, each product range…), in crawl order, so six versions
// of one product do not push out everything else.
function interleave(pages) {
  const groups = new Map();
  for (const p of pages) {
    // pages in the site root ("/bestselleri", "/vitamin-b-complex.html") are each their own group: flat shop URLs
    // would otherwise put the whole shop in one folder
    const folderKey = new URL(p.url).pathname.replace(/[^/]+\/?$/, '');
    const key = folderKey === '/' ? new URL(p.url).pathname : folderKey;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  const lists = [...groups.values()].sort((a, b) => Number(PRIORITY.test(b[0].url)) - Number(PRIORITY.test(a[0].url)));
  const out = [];
  for (let i = 0; out.length < pages.length; i++) for (const l of lists) if (l[i]) out.push(l[i]);
  return out;
}

// The crawled page texts that fit in the prompt. Reports how many were included.
export function sourceBundle(crawlDir, budget = 45000, perPage = 5000) {
  const index = readJson(join(crawlDir, 'pages.json'), { pages: [] });
  const ordered = interleave(index.pages);
  const raw = new Map(ordered.map((p) => {
    const file = join(crawlDir, 'txt', `${p.id}.txt`);
    return [p.id, existsSync(file) ? readFileSync(file, 'utf8') : null];
  }));
  const common = boilerplate([...raw.values()].filter(Boolean));
  const parts = [];
  const included = [];
  let used = 0;
  for (const p of ordered) {
    if (raw.get(p.id) == null) continue;
    let text = raw.get(p.id).split('\n').filter((l) => !common.has(l.trim())).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const cut = text.length > perPage;
    if (cut) text = text.slice(0, perPage);
    if (used + text.length > budget) continue;
    parts.push(`=== PAGE ${p.url}${cut ? ' (first part)' : ''}\n${text}`);
    included.push({ url: p.url, cut });
    used += text.length;
  }
  return { text: parts.join('\n\n'), included, total: index.pages.length };
}

function briefBlock(state) {
  const b = state.brief;
  return [
    `Brand: ${state.brand}`,
    `Sources confirmed by the user: ${state.sources.map((s) => `${s.kind} ${s.url}`).join('; ') || 'none'}`,
    `Products or topics to feature: ${b.products || 'not given'}`,
    `Goal of the posts: ${b.goal || 'not given'}`,
    `Allowed offer or discount: ${b.offer || 'none'}`,
    `Things to avoid: ${b.avoid || 'nothing given'}`,
    `Photos uploaded by the user (file names): ${state.photos.products.map((p) => p.file).join(', ') || 'none'}; logo: ${state.photos.logo?.file || 'none'}`,
  ].join('\n');
}

export function analysisPrompt(state, crawlDir) {
  const bundle = state.sources.some((s) => s.kind === 'website') ? sourceBundle(crawlDir) : { text: '', included: [], total: 0 };
  const style = readJson(join(crawlDir, 'style.json'), null);
  const ig = state.brief.instagram_text ? `\n\nINSTAGRAM (captions pasted by the user):\n${state.brief.instagram_text}` : '';
  const prompt = `${ANSWER_FIRST}

You are a brand strategist preparing Instagram posts for a Croatian brand. Analyse the brand from the sources below.
This step is only the analysis: do not suggest posts yet.

BRIEF
${briefBlock(state)}

${style ? `COLOURS AND FONTS FOUND IN THE WEBSITE CSS (most frequent first)\ncolours: ${style.colours.map((c) => c.value).join(', ')}\nfonts: ${style.fonts.map((f) => f.value).join(', ') || 'none found'}\n` : ''}
SOURCES${bundle.text ? `\n${bundle.text}` : '\n(no website text)'}${ig}

RULES
- Every fact you list must come from the sources above or from the brief. For website facts, "excerpt" must be copied
  word for word from the page text above (in Croatian, 3-25 words), and "url" must be that page's URL. A script checks this.
  For Instagram facts, copy the excerpt word for word from the pasted captions.
- Facts from the brief get source "brief". If something is only your guess, give it status "assumption".
- Do not invent prices, awards, certificates, health effects or ingredients.
- palette: 4 colours that fit the brand, as #rrggbb. "text" must be readable on "background" and "accent_text" on "accent"
  (WCAG contrast at least 4.5). Prefer colours from the CSS list.
- fonts: Google Fonts families that support Croatian letters (č ć š ž đ). Prefer the website fonts if they are on Google Fonts.
- forbidden_claims: Croatian words or phrases the posts must not use for this brand (e.g. health claims, "najbolji").

${ANSWER_RULE} Shape:
{
  "summary": "4-6 sentences in Croatian: who the brand is, its story, products, how it talks",
  "tone": ["3-5 Croatian adjectives"],
  "audience": "Croatian, one sentence",
  "palette": {"background": "#rrggbb", "text": "#rrggbb", "accent": "#rrggbb", "accent_text": "#rrggbb"},
  "fonts": {"headline": "Google Fonts family", "body": "Google Fonts family"},
  "brand_hashtag": "#brand",
  "products": [{"name": "product name", "photo": "one of the uploaded file names, or null"}],
  "facts": [{"id": "f1", "claim": "Croatian, short", "excerpt": "verbatim Croatian text from the source", "source": "website|instagram|brief", "url": "page URL or null", "status": "verified|assumption"}],
  "forbidden_claims": ["..."],
  "risks": ["Croatian, short"]
}`;
  return { prompt, note: bundle.total ? `U promptu je ${bundle.included.length} od ${bundle.total} preuzetih stranica${bundle.included.some((p) => p.cut) ? ' (duže stranice skraćene)' : ''}.` : '' };
}

export function analysisFixPrompt(original, problems) {
  return `${original}

YOUR PREVIOUS ANSWER HAD THESE PROBLEMS. Answer again with the full JSON and fix them:
${problems}`;
}

function factList(analysis, withExcerpt = false) {
  return analysis.facts.filter((f) => f.verification?.found)
    .map((f) => `${f.id}: ${f.claim}${withExcerpt && f.excerpt ? ` — source text: "${f.excerpt}"` : ''}`).join('\n') || '(none)';
}

function madeBlock(made) {
  return made.length ? made.map((p) => `- ${p.id} (${p.format}): ${p.title}`).join('\n') : '(none yet)';
}

const HOW_MADE = `HOW THE POSTS ARE MADE (1080x1350, 4:5)
- An image model draws ONLY backgrounds (scenes, textures, food, places). It never draws text, logos, packaging or products.
- Code puts the logo, the real product photo and all text on top, in the brand colours and fonts.
- Formats:
${Object.entries(FORMATS).map(([k, v]) => `  ${k}: ${v.text}`).join('\n')}`;

// Three ideas to choose from, one per format (unless the user asked for something specific).
export function ideasPrompt(state, analysis, made, wish = null) {
  return `${ANSWER_FIRST}

You are planning Instagram posts for the Croatian brand ${state.brand}. Suggest the next post ideas.

BRIEF
${briefBlock(state)}

BRAND ANALYSIS
${analysis.summary}
Tone: ${analysis.tone.join(', ')}. Audience: ${analysis.audience}.
Products: ${analysis.products.map((p) => `${p.name} (photo: ${p.photo || 'none'})`).join('; ')}

FACTS YOU MAY USE (checked against the sources; use their ids)
${factList(analysis)}

${HOW_MADE}

POSTS ALREADY MADE (do not repeat their idea)
${madeBlock(made)}

RULES
- ${wish ? `The user asked for: "${wish}". Give 3 ideas that follow this wish (any formats).` : 'Give 3 ideas: one "hero", one "carousel" and one "paint".'}
- Each idea has a clear goal and a reason that fits this brand. Only claims the facts above support.
- Offer: ${state.brief.offer ? `"${state.brief.offer}" may be used${wish ? '' : '; the paint idea can be a funny post about it'}.` : 'none allowed, no discounts or prices.'}
- Prefer products that have an uploaded photo (${state.photos.products.map((p) => p.file).join(', ') || 'none uploaded'}): a post about a product needs its photo.
- "product" is the uploaded photo file name that shows the product of the idea, or null.
- "about_product": the name of the product the idea is about, or null. If the idea is about a product without an uploaded photo,
  set "product": null and fill "about_product": the app then asks the user for that photo.
- The paint idea is a joke (a meme pattern like "Kad…" or "Ja: … / Također ja: …"), not an ad.

${ANSWER_RULE} Shape:
{"ideas": [{"id": "i1", "format": "hero|carousel|paint", "title": "short working title in Croatian", "goal": "saves|purchase|shares|awareness",
  "concept": "Croatian, 1-2 sentences: what the post shows and says", "why": "Croatian, why it works for this brand",
  "fact_ids": ["f1"], "product": "photo file name or null", "about_product": "product name or null"}]}`;
}

// One finished post: slides with text, background prompts, caption, hashtags and alt text.
export function postPrompt(state, analysis, idea, postId, made, feedback = null, previous = null) {
  const f = FORMATS[idea.format];
  const forbidden = analysis.forbidden_claims?.length ? analysis.forbidden_claims.join(', ') : '(none)';
  return `${ANSWER_FIRST}

Make one finished Instagram post for the Croatian brand ${state.brand} from the idea the user chose.

CHOSEN IDEA
${JSON.stringify(idea, null, 1)}

FORMAT "${idea.format}": ${f.text}
${idea.format === 'paint' ? `\n${PAINT_RULES}\n` : ''}${idea.product ? `\nUse the product photo "${idea.product}" on the slide(s) that show the product.\n` : ''}
BRAND
${analysis.summary}
Tone: ${analysis.tone.join(', ')}. Audience: ${analysis.audience}.
Uploaded product photos: ${state.photos.products.map((p) => p.file).join(', ') || 'none'}

FACTS (the only claims you may make; list the ids you use)
${factList(analysis, true)}

${HOW_MADE}

OTHER POSTS ALREADY MADE (do not repeat their headlines)
${madeBlock(made)}

RULES
- All text in natural Croatian (standard language, correct č ć š ž đ). No AI clichés, no exclamation-mark spam.
- headline: at most ${LIMITS.headline} characters (${LIMITS.paint_headline} on a paint slide). text: at most ${LIMITS.cover_text} characters on a cover or cta, ${LIMITS.slide_text} on a text slide, ${LIMITS.paint_text} on a paint slide.
- Superlatives (words starting with "naj": najbolji, najprodavaniji…) only if a source quote above says the same.
- Only "cover" slides have a background: {"id": "${postId}_s1" (s2, s3… by slide number), "prompt": English description of the empty scene,
  light and mood, and where the calm free space is}. Every other slide has "background": null.
- caption: at most ${LIMITS.caption} characters, ends with a soft call to action. hashtags: 3-${LIMITS.hashtags}, must include ${analysis.brand_hashtag}.
- Never use: ${forbidden}.
- Offer: ${state.brief.offer ? `only "${state.brief.offer}", word it exactly that way` : 'no offer, no discount, no prices'}.
- alt_text: one Croatian sentence per slide describing the image for screen readers.
${previous ? `\nPREVIOUS VERSION\n${JSON.stringify(previous, null, 1)}\n\nCHANGE THIS (keep everything else)\n${feedback}\n` : ''}
${ANSWER_RULE} Shape:
{"id": "${postId}", "format": "${idea.format}", "title": "${idea.title}", "goal": "${idea.goal}", "fact_ids": ["f1"],
 "slides": [{"kind": "cover|text|cta|paint", "product": "photo file name or null", "background": {"id": "${postId}_s1", "prompt": "..."},
             "headline": "", "text": ""${idea.format === 'paint' ? ', "note": "short label or null"' : ''}}],
 "caption": "", "hashtags": ["${analysis.brand_hashtag}"], "alt_text": ["one per slide"]}`;
}

// Renders the slides to PNG with the installed Chrome or Edge (playwright-core), and runs the automatic checks.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { TEMPLATES, W, H } from './templates.js';
import { approvalProblem, validatePost } from './validate.js';
import { contrast, writeJson, writeText } from './util.js';

const FALLBACK = { headline: 'Lora', body: 'Open Sans' };

// Asks Google Fonts for the family. "latin-ext" in the CSS means the font has č ć š ž đ.
export async function checkFont(family) {
  try {
    const url = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family).replace(/%20/g, '+')}`;
    const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130 Safari/537.36' }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return { family, found: false, latinExt: false };
    const css = await res.text();
    return { family, found: true, latinExt: /latin-ext/.test(css) || !/\/\* latin \*\//.test(css) };
  } catch {
    return { family, found: false, latinExt: false, offline: true };
  }
}

export async function resolveFonts(fonts) {
  const out = {};
  const notes = [];
  for (const role of ['headline', 'body']) {
    const c = await checkFont(fonts[role]);
    if (c.found && c.latinExt) out[role] = fonts[role];
    else {
      out[role] = FALLBACK[role];
      notes.push(c.offline ? `Google Fonts nije dostupan, ${role} ostaje ${FALLBACK[role]}.`
        : !c.found ? `Font "${fonts[role]}" nije na Google Fontsu; za ${role} koristim ${FALLBACK[role]}.`
          : `Font "${fonts[role]}" nema hrvatska slova (latin-ext); za ${role} koristim ${FALLBACK[role]}.`);
    }
  }
  return { fonts: out, notes };
}

async function launch() {
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel });
    } catch {
      // try the next browser
    }
  }
  throw new Error('Chrome ili Edge nije pronađen. Instaliraj jedan od njih.');
}

export function findBackground(dir, id) {
  for (const ext of ['png', 'jpg', 'jpeg', 'webp']) {
    const f = join(dir, 'backgrounds', `${id}.${ext}`);
    if (existsSync(f)) return f;
  }
  return null;
}

// Runs inside the browser after a slide is drawn. Templates mark elements with data-qa="text|photo|logo".
// Text is measured by its actual lines (not its box), images by the visible picture inside object-fit: contain.
// Returns problems: text over a photo, the logo or other text, text outside the slide or cut off by its frame.
function measureLayout() {
  const box = (r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom });
  const textRect = (el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const rs = [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0);
    if (!rs.length) return null;
    return { left: Math.min(...rs.map((r) => r.left)), top: Math.min(...rs.map((r) => r.top)), right: Math.max(...rs.map((r) => r.right)), bottom: Math.max(...rs.map((r) => r.bottom)) };
  };
  const imageRect = (el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (el.tagName !== 'IMG' || cs.objectFit !== 'contain' || !el.naturalWidth) return box(r);
    const s = Math.min(r.width / el.naturalWidth, r.height / el.naturalHeight);
    const w = el.naturalWidth * s;
    const h = el.naturalHeight * s;
    const [px, py] = cs.objectPosition.split(' ').map((v) => parseFloat(v) / 100);
    const left = r.left + (r.width - w) * px;
    const top = r.top + (r.height - h) * py;
    return { left, top, right: left + w, bottom: top + h };
  };
  const items = [...document.querySelectorAll('[data-qa]')].map((el) => ({
    el, kind: el.dataset.qa, label: (el.textContent || '').trim().slice(0, 28), r: el.dataset.qa === 'text' ? textRect(el) : imageRect(el),
  })).filter((i) => i.r);
  const hit = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4;
  const what = (o) => (o.kind === 'text' ? `text "${o.label}"` : o.kind === 'photo' ? 'the product photo' : 'the logo');
  const problems = [];
  const texts = items.filter((i) => i.kind === 'text');
  texts.forEach((t, ti) => {
    if (t.r.left < 0 || t.r.top < 0 || t.r.right > innerWidth || t.r.bottom > innerHeight) problems.push(`text "${t.label}" goes outside the slide`);
    for (let p = t.el.parentElement; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).overflow === 'hidden') {
        const pr = p.getBoundingClientRect();
        if (t.r.bottom > pr.bottom + 2 || t.r.right > pr.right + 2) problems.push(`text "${t.label}" is cut off at the edge of its frame`);
        break;
      }
    }
    for (const o of items) {
      if (o === t || (o.kind === 'text' && texts.indexOf(o) < ti)) continue;
      if (hit(t.r, o.r)) problems.push(`text "${t.label}" overlaps ${what(o)}`);
    }
  });
  return problems;
}

// Runs inside the browser: product photos from webshops usually sit on plain white. The white that touches the
// edges is made transparent (flood fill from the border), so the product stands on the background like a cut-out.
// Returns a PNG data URL, or null when the photo already has transparency or a real (non-white) background.
async function cutoutWhite(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.round(img.naturalWidth * scale);
  const h = Math.round(img.naturalHeight * scale);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h);
  const px = d.data;
  const corners = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => (y * w + x) * 4);
  const white = (i) => px[i] >= 238 && px[i + 1] >= 238 && px[i + 2] >= 238;
  if (corners.some((i) => px[i + 3] < 250) || !corners.every(white)) return null;
  const seen = new Uint8Array(w * h);
  const stack = [];
  for (let x = 0; x < w; x++) stack.push(x, 0, x, h - 1);
  for (let y = 0; y < h; y++) stack.push(0, y, w - 1, y);
  let cleared = 0;
  while (stack.length) {
    const y = stack.pop();
    const x = stack.pop();
    if (x < 0 || y < 0 || x >= w || y >= h) continue;
    const k = y * w + x;
    if (seen[k]) continue;
    seen[k] = 1;
    if (!white(k * 4)) continue;
    px[k * 4 + 3] = 0;
    cleared++;
    stack.push(x + 1, y, x - 1, y, x, y + 1, x, y - 1);
  }
  if (cleared > w * h * 0.97) return null; // nothing left: not a product on white
  // soften the edge: light pixels next to the cleared area become half transparent
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      if (px[i + 3] === 0 || px[i] < 215 || px[i + 1] < 215 || px[i + 2] < 215) continue;
      if (px[i - 1] === 0 || px[i + 7] === 0 || px[i - w * 4 + 3] === 0 || px[i + w * 4 + 3] === 0) px[i + 3] = 140;
    }
  }
  g.putImageData(d, 0, 0);
  return c.toDataURL('image/png');
}

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };

// Renders one post: each slide's HTML is saved in build/<post>/ and screenshotted to output/<post>/slideN.png.
export async function renderPost(dir, state, analysis, post) {
  const { fonts, notes } = await resolveFonts(analysis.fonts);
  const photo = (name) => (name ? state.photos.products.find((p) => p.file === name)?.path ?? null : null);
  const ctx = { palette: analysis.palette, fonts, logo: state.photos.logo?.path ?? null };
  const browser = await launch();
  const files = [];
  const layout = [];
  try {
    const tab = await (await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1 })).newPage();
    // cut-outs of product photos on white, for the slides where the photo stands on a background (not Paint)
    const cutouts = {};
    for (const name of new Set(post.slides.filter((s) => s.product && s.kind !== 'paint').map((s) => s.product))) {
      const src = photo(name);
      const ext = String(src || '').split('.').pop().toLowerCase();
      if (!src || !MIME[ext]) continue;
      const png = await tab.evaluate(cutoutWhite, `data:${MIME[ext]};base64,${readFileSync(src).toString('base64')}`);
      if (!png) continue;
      const out = join(dir, 'photos', 'cutout', `${name.replace(/\.[^.]+$/, '')}.png`);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, Buffer.from(png.split(',')[1], 'base64'));
      cutouts[name] = out;
      notes.push(`Fotka ${name} imala je bijelu pozadinu, pa sam je automatski izrezala. Provjeri rubove proizvoda.`);
    }
    for (const [j, s] of post.slides.entries()) {
      const html = TEMPLATES[s.kind](ctx, {
        headline: s.headline, text: s.text, note: s.note, product: (s.kind !== 'paint' && cutouts[s.product]) || photo(s.product),
        background: s.background ? findBackground(dir, s.background.id) : null,
        index: j + 1, total: post.slides.length,
      });
      const htmlFile = join(dir, 'build', post.id, `slide${j + 1}.html`);
      writeText(htmlFile, html);
      await tab.goto(pathToFileURL(htmlFile).href, { waitUntil: 'networkidle' });
      await tab.evaluate(() => document.fonts.ready);
      const png = join(dir, 'output', post.id, `slide${j + 1}.png`);
      await tab.screenshot({ path: png, clip: { x: 0, y: 0, width: W, height: H } });
      files.push(`output/${post.id}/slide${j + 1}.png`);
      layout.push({ slide: j + 1, problems: await tab.evaluate(measureLayout) });
    }
  } finally {
    await browser.close();
  }
  writeText(join(dir, 'output', post.id, 'caption.txt'), `${post.caption}\n\n${post.hashtags.join(' ')}\n`);
  writeText(join(dir, 'output', post.id, 'alt_text.txt'), post.alt_text.map((a, i) => `slide${i + 1}: ${a}`).join('\n') + '\n');
  return { post: { id: post.id, title: post.title, format: post.format, files, caption: post.caption, hashtags: post.hashtags }, fonts, notes, layout };
}

function pngSize(file) {
  const b = readFileSync(file);
  return b.toString('ascii', 12, 16) === 'IHDR' ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null;
}

// Automatic checks on one finished post. Every check must look at something, or it fails (a check of nothing is not a pass).
export function runQa(dir, state, analysis, post, rendered) {
  const checks = [];
  const add = (name, problems, looked) => checks.push({ name, ok: looked > 0 && problems.length === 0, problems: looked > 0 ? problems : ['nothing was checked'], looked });

  const pngs = post.slides.map((_, j) => join(dir, 'output', post.id, `slide${j + 1}.png`));
  add('Every slide is rendered as a 1080×1350 PNG',
    pngs.flatMap((f) => { const s = existsSync(f) ? pngSize(f) : null; return s && s.w === W && s.h === H ? [] : [`${f.split(/[\\/]/).slice(-1)[0]}: ${s ? `${s.w}×${s.h}` : 'missing'}`]; }), pngs.length);

  add('Text does not overlap photos, the logo or other text, and is not cut off (measured in the browser)',
    (rendered.layout || []).flatMap((l) => l.problems.map((p) => `slide ${l.slide}: ${p}`)), (rendered.layout || []).length);

  const saved = ['caption.txt', 'alt_text.txt'].filter((f) => !existsSync(join(dir, 'output', post.id, f)));
  add('Caption and alt text saved next to the post', saved.map((f) => `${f} missing`), 2);

  add('Copy rules (format, length, hashtags, forbidden claims, offer, fact ids)', validatePost(post, {
    analysis, photoFiles: state.photos.products.map((p) => p.file), offer: state.brief.offer, format: post.format, id: post.id,
  }), post.slides.length);

  const used = post.fact_ids || [];
  if (used.length) {
    add('Every fact used is verified (quote re-found in the source, or from the brief)', used.flatMap((id) => {
      const f = analysis.facts.find((x) => x.id === id);
      return !f ? [`${id}: unknown fact`] : f.verification?.found ? [] : [`${id}: not verified against the source`];
    }), used.length);
  } else {
    checks.push({ name: 'Every fact used is verified (quote re-found in the source, or from the brief)', ok: true, na: true, problems: [], looked: 0, note: 'this post states no facts' });
  }

  const ap = approvalProblem(post);
  add('Approval matches the post (SHA-256)', ap ? [ap] : [], 1);

  const pal = analysis.palette;
  const pairs = [['text', 'background', pal.text, pal.background], ['accent_text', 'accent', pal.accent_text, pal.accent]];
  add('Text colours meet WCAG contrast 4.5:1', pairs.flatMap(([a, b, x, y]) => { const c = contrast(x, y); return c >= 4.5 ? [] : [`${a} on ${b}: ${c.toFixed(2)}`]; }), pairs.length);

  const covers = post.slides.filter((s) => s.kind === 'cover');
  if (covers.length) {
    add('Each cover background is an uploaded AI image (or a recorded skip)',
      covers.flatMap((s) => (state.backgrounds[s.background.id] ? [] : [`${s.background.id}: no image and no recorded skip`])), covers.length);
  } else {
    checks.push({ name: 'Each cover background is an uploaded AI image (or a recorded skip)', ok: true, na: true, problems: [], looked: 0, note: 'no cover in this post' });
  }

  const withPhoto = post.slides.filter((s) => s.product);
  if (withPhoto.length) {
    add('Product photos come from the user uploads',
      withPhoto.flatMap((s) => (state.photos.products.some((p) => p.file === s.product) ? [] : [`${s.product}: not uploaded`])), withPhoto.length);
  } else {
    checks.push({ name: 'Product photos come from the user uploads', ok: true, na: true, problems: [], looked: 0, note: 'no slide uses a product photo' });
  }

  // resolveFonts() already swapped any font without latin-ext for a fallback; this fails only if it could not check.
  add('Fonts have Croatian letters (Google Fonts latin-ext)', rendered.notes.filter((n) => /nije dostupan/.test(n)), 2);

  const report = { post: post.id, date: new Date().toISOString(), passed: checks.filter((c) => c.ok).length, total: checks.length, checks, font_notes: rendered.notes };
  writeJson(join(dir, 'output', post.id, 'qa_report.json'), report);
  return report;
}

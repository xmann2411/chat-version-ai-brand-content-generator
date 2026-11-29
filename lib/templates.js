// Generic slide templates (1080x1350). They take the brand palette and fonts from the analysis,
// so the same four templates work for any brand: cover, text, cta and paint.
// The image model only supplies the cover background; the logo, product photo and all text are placed here.
import { pathToFileURL } from 'node:url';
import { contrast, esc } from './util.js';

export const W = 1080;
export const H = 1350;

const fileUrl = (f) => (f ? pathToFileURL(f).href : null);

// Escapes text and keeps words with a hyphen together ("B-Complex" must not break into "B-" / "Complex").
const keep = (s = '') => esc(s).replace(/(\S*\p{L}-\p{L}\S*)/gu, '<span style="white-space:nowrap">$1</span>');

function fontLink(fonts) {
  const fam = [fonts.headline, fonts.body].filter((v, i, a) => a.indexOf(v) === i)
    .map((f) => `family=${encodeURIComponent(f).replace(/%20/g, '+')}:wght@400;700`);
  return `https://fonts.googleapis.com/css2?${[...fam, 'family=VT323'].join('&')}&display=block`;
}

function page({ palette, fonts }, body, css = '') {
  return `<!doctype html><html lang="hr"><head><meta charset="utf-8">
<link rel="stylesheet" href="${fontLink(fonts)}">
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  :root{--bg:${palette.background};--text:${palette.text};--accent:${palette.accent};--accent-text:${palette.accent_text}}
  html,body{width:${W}px;height:${H}px;overflow:hidden}
  body{position:relative;background:var(--bg);color:var(--text);font-family:'${fonts.body}',sans-serif;-webkit-font-smoothing:antialiased}
  .headline{font-family:'${fonts.headline}',serif;font-weight:700;line-height:1.05;letter-spacing:-.01em;text-wrap:balance}
  .body{font-size:40px;line-height:1.35;text-wrap:pretty}
  .product{position:absolute;object-fit:contain;filter:drop-shadow(0 26px 26px rgba(0,0,0,.35))}
  .logo-card{position:absolute;background:var(--bg);border-radius:20px;padding:16px 22px;display:flex;align-items:center}
  .logo-card img{display:block;max-height:100%;max-width:100%;object-fit:contain}
  .counter{position:absolute;top:56px;right:64px;font-size:26px;font-weight:700;letter-spacing:.1em;opacity:.75}
  ${css}
</style></head><body>${body}</body></html>`;
}

const logoCard = (logo, css) => (logo ? `<div class="logo-card" style="${css}"><img data-qa="logo" src="${fileUrl(logo)}" alt=""></div>` : '');

export function coverSlide(ctx, { headline, text, product, background, index, total }) {
  const bg = background
    ? `<img src="${fileUrl(background)}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover" alt="">`
    : `<div style="position:absolute;inset:0;background:radial-gradient(120% 90% at 30% 15%,${ctx.palette.background} 0%,${ctx.palette.accent} 100%)"></div>`;
  return page(ctx, `${bg}
    ${logoCard(ctx.logo, 'top:56px;left:56px;height:120px;max-width:360px')}
    ${total > 1 ? `<div class="counter" style="color:var(--text);background:var(--bg);padding:8px 16px;border-radius:12px;opacity:.9">${index}/${total}</div>` : ''}
    <!-- the product stands on top of the text panel: both sit in one column at the bottom, so a taller panel
         (more text) pushes the photo up instead of covering it -->
    <div style="position:absolute;left:48px;right:48px;bottom:48px;top:200px;display:flex;flex-direction:column;justify-content:flex-end">
      ${product ? `<div style="flex:1 1 auto;min-height:0;max-height:620px;display:flex;justify-content:flex-end;align-items:flex-end;padding-right:24px">
        <img data-qa="photo" src="${fileUrl(product)}" style="display:block;max-width:540px;max-height:100%;width:auto;height:100%;object-fit:contain;object-position:bottom right;filter:drop-shadow(0 26px 26px rgba(0,0,0,.35))" alt=""></div>` : ''}
      <div style="position:relative;flex:none;background:var(--bg);border-radius:28px;padding:44px 52px">
        <div class="headline" data-qa="text" style="font-size:${(headline || '').length > 22 ? 70 : 84}px;color:var(--text)">${keep(headline)}</div>
        ${text ? `<div class="body" data-qa="text" style="margin-top:18px;font-size:38px">${keep(text)}</div>` : ''}
        <div style="position:absolute;left:52px;top:0;width:120px;height:10px;background:var(--accent);border-radius:0 0 6px 6px"></div>
      </div>
    </div>`);
}

export function textSlide(ctx, { headline, text, product, index, total }) {
  return page(ctx, `
    <div style="position:absolute;left:72px;top:80px;width:140px;height:12px;background:var(--accent);border-radius:6px"></div>
    ${total > 1 ? `<div class="counter">${index}/${total}</div>` : ''}
    <div style="position:absolute;left:72px;right:72px;top:150px;bottom:${product ? 600 : 200}px;display:flex;flex-direction:column;justify-content:${product ? 'flex-start' : 'center'}">
      <div class="headline" data-qa="text" style="font-size:${(headline || '').length > 26 ? 84 : 100}px">${keep(headline)}</div>
      ${text ? `<div class="body" data-qa="text" style="margin-top:40px;font-size:${(text || '').length > 160 ? 44 : 50}px">${keep(text)}</div>` : ''}
    </div>
    ${product ? `<img class="product" data-qa="photo" src="${fileUrl(product)}" style="right:60px;bottom:60px;width:470px;height:520px;object-position:bottom right" alt="">` : ''}
    ${logoCard(ctx.logo, 'left:56px;bottom:56px;height:96px;max-width:300px;padding:0;background:transparent')}`);
}

export function ctaSlide(ctx, { headline, text, index, total }) {
  return page(ctx, `
    <div style="position:absolute;inset:0;background:var(--accent)"></div>
    ${total > 1 ? `<div class="counter" style="color:var(--accent-text)">${index}/${total}</div>` : ''}
    <div style="position:absolute;left:80px;right:80px;top:300px;color:var(--accent-text);text-align:center">
      <div class="headline" data-qa="text" style="font-size:88px">${keep(headline)}</div>
      ${text ? `<div class="body" data-qa="text" style="margin-top:36px">${keep(text)}</div>` : ''}
    </div>
    ${logoCard(ctx.logo, 'left:50%;transform:translateX(-50%);bottom:150px;height:170px;max-width:520px;padding:22px 34px')}`);
}

// A seeded pseudo-random generator, so the hand-drawn wobble is the same on every render.
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

// A line "drawn with the mouse": the path between two points with a little wobble.
function wobblyPath(r, x1, y1, x2, y2, bend = 60) {
  const pts = [];
  const n = 9;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const curve = Math.sin(t * Math.PI) * bend;
    pts.push([x1 + (x2 - x1) * t + (r() - 0.5) * 8, y1 + (y2 - y1) * t - curve + (r() - 0.5) * 8]);
  }
  return `M${pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' L')}`;
}

function wobblyEllipse(r, cx, cy, rx, ry) {
  const pts = [];
  for (let i = 0; i <= 26; i++) {
    const a = (i / 24) * Math.PI * 2 - 0.4; // a bit more than a full turn, like a quick circle with the mouse
    const k = 1 + (r() - 0.5) * 0.08;
    pts.push([cx + Math.cos(a) * rx * k, cy + Math.sin(a) * ry * k]);
  }
  return `M${pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' L')}`;
}

// The canvas (white area) of the Paint window, in slide pixels.
const CANVAS = { x: 159, y: 145, w: 890, h: 1002 };

// MS Paint slide: a short joke (headline + one sentence), the product photo pasted in a selection box,
// and things "drawn with the mouse": a red arrow from a little note to the product, and a circle around the note.
export function paintSlide(ctx, { headline, text, note, product, index, total, seed = 7 }) {
  const { palette } = ctx;
  // Headline on the white canvas: the first brand colour that is readable on white, otherwise black.
  const ink = [palette.accent, palette.background, palette.text, palette.accent_text].find((c) => contrast(c, '#ffffff') >= 4.5) || '#000000';
  const red = '#e3101a';
  const r = rng(seed + index * 31);
  const h = String(headline || '');
  const t = String(text || '');
  const hSize = h.length <= 14 ? 132 : h.length <= 24 ? 112 : 92;
  const tSize = t.length <= 50 ? 60 : t.length <= 90 ? 52 : 44;
  // product box in canvas coordinates; the text column stays left of it
  const box = { w: 400, h: 470, right: 34, bottom: 44 };
  const boxX = CANVAS.w - box.right - box.w;
  const boxY = CANVAS.h - box.bottom - box.h;
  const textW = product ? boxX - 40 - 36 : CANVAS.w - 80;
  // note + arrow sit low on the left, above the logo
  const noteY = CANVAS.h - 300;
  const arrow = product && note ? wobblyPath(r, 230, noteY + 10, boxX - 18, boxY + box.h * 0.42, 70) : '';
  const head = product && note ? (() => {
    const ex = boxX - 18;
    const ey = boxY + box.h * 0.42;
    return `M${ex - 44},${ey - 26} L${ex},${ey} L${ex - 40},${ey + 30}`;
  })() : '';
  const circle = note ? wobblyEllipse(r, 40 + Math.min(360, String(note).length * 20 + 40) / 2, noteY + 28, Math.min(360, String(note).length * 20 + 40) / 2 + 24, 52) : '';

  const swatches = ['#000000', '#808080', '#800000', '#808000', '#008000', '#008080', '#000080', '#800080',
    '#ffffff', '#c0c0c0', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff',
    palette.accent, palette.background, palette.text, palette.accent_text];
  const bevel = 'border:3px solid;border-color:#fff #404040 #404040 #fff';
  const tools = ['✎', '▭', '◯', '╱', 'A', '⬚', '✂', '◍', '⌫', '⊕', '≋', '▤'];
  return page(ctx, `
    <div style="position:absolute;inset:0;background:#c0c0c0;font-family:'VT323',monospace;color:#000">
      <div style="height:64px;background:linear-gradient(90deg,#000080,#1084d0);color:#fff;display:flex;align-items:center;padding:0 20px;font-size:40px;justify-content:space-between">
        <span>bez naslova - Paint</span><span style="letter-spacing:12px">_ □ ✕</span></div>
      <div style="height:52px;display:flex;gap:34px;align-items:center;padding:0 22px;font-size:34px">
        <span><u>D</u>atoteka</span><span><u>U</u>ređivanje</span><span><u>P</u>rikaz</span><span><u>S</u>lika</span><span><u>B</u>oje</span><span>P<u>o</u>moć</span></div>
      <div style="position:absolute;left:14px;top:132px;width:116px;display:grid;grid-template-columns:1fr 1fr;gap:6px">
        ${tools.map((s, i) => `<div style="height:52px;${bevel};background:${i === 0 ? '#a0a0a0' : '#c0c0c0'};display:flex;align-items:center;justify-content:center;font-size:34px">${s}</div>`).join('')}
      </div>
      <div style="position:absolute;left:146px;top:132px;right:18px;bottom:190px;background:#808080;${bevel.replace('#fff #404040 #404040 #fff', '#404040 #fff #fff #404040')}">
        <div style="position:absolute;left:10px;top:10px;right:10px;bottom:10px;background:#fff;overflow:hidden">
          <div style="position:absolute;left:40px;top:34px;width:${CANVAS.w - 80}px;display:flex;flex-direction:column">
            <div data-qa="text" style="font-size:${hSize}px;line-height:.9;color:${ink};text-transform:uppercase">${keep(h)}</div>
            ${t ? `<div data-qa="text" style="margin-top:28px;max-width:${textW}px;font-size:${tSize}px;line-height:1.05;color:#000">${keep(t)}</div>` : ''}
          </div>
          ${product ? `<div data-qa="photo" style="position:absolute;left:${boxX}px;top:${boxY}px;width:${box.w}px;height:${box.h}px;border:3px dashed #000;padding:12px"><img src="${fileUrl(product)}" style="width:100%;height:100%;object-fit:contain" alt=""></div>` : ''}
          <svg width="${CANVAS.w}" height="${CANVAS.h}" style="position:absolute;left:0;top:0;overflow:visible">
            ${circle ? `<path d="${circle}" fill="none" stroke="${red}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
            ${arrow ? `<path d="${arrow}" fill="none" stroke="${red}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
                       <path d="${head}" fill="none" stroke="${red}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>` : ''}
          </svg>
          ${note ? `<div data-qa="text" style="position:absolute;left:40px;top:${noteY}px;max-width:360px;font-size:48px;line-height:1;color:${red};white-space:nowrap">${esc(note)}</div>` : ''}
          ${ctx.logo ? `<img data-qa="logo" src="${fileUrl(ctx.logo)}" style="position:absolute;left:40px;bottom:40px;max-height:90px;max-width:300px;object-fit:contain" alt="">` : ''}
        </div>
      </div>
      <div style="position:absolute;left:146px;bottom:84px;display:grid;grid-template-columns:repeat(10,44px);gap:4px">
        ${swatches.map((c) => `<div style="width:44px;height:44px;background:${c};border:2px solid #404040"></div>`).join('')}
      </div>
      <div style="position:absolute;left:24px;bottom:96px;width:96px;height:72px">
        <div style="position:absolute;left:0;top:0;width:56px;height:46px;background:${red};border:2px solid #000"></div>
        <div style="position:absolute;right:0;bottom:0;width:56px;height:46px;background:#ffffff;border:2px solid #000"></div></div>
      <div style="position:absolute;left:0;right:0;bottom:0;height:52px;border-top:3px solid #808080;display:flex;align-items:center;justify-content:space-between;padding:0 22px;font-size:32px">
        <span>Za pomoć kliknite Pomoć.</span><span>${total > 1 ? `${index}/${total}` : ''}</span></div>
    </div>`);
}

export const TEMPLATES = { cover: coverSlide, text: textSlide, cta: ctaSlide, paint: paintSlide };

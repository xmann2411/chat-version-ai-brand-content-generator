// Step 2: suggest where the brand can be found, and crawl the website.
// The suggestions are guesses from the brand name; each website guess is checked by actually requesting it.
import { join } from 'node:path';
import { sha256, writeJson, writeText } from './util.js';

const UA = 'Mozilla/5.0 (compatible; brand-content-chat/0.1; local demo)';

async function get(url, ms = 8000) {
  const res = await fetch(url, { headers: { 'user-agent': UA, accept: 'text/html,text/css,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(ms) });
  return res;
}

export async function suggestSources(brandName, slug) {
  const compact = slug.replace(/-/g, '');
  const hosts = [...new Set([compact, slug])].flatMap((s) => [`https://www.${s}.hr`, `https://www.${s}.com`]);
  const checks = await Promise.all(hosts.map(async (url) => {
    try {
      const res = await get(url, 6000);
      const ok = res.ok && (res.headers.get('content-type') || '').includes('html');
      return ok ? { kind: 'website', url: res.url.replace(/\/$/, '') + '/', note: 'stranica odgovara' } : null;
    } catch {
      return null;
    }
  }));
  const websites = checks.filter(Boolean).filter((v, i, a) => a.findIndex((x) => x.url === v.url) === i);
  const instagram = [...new Set([compact, slug.replace(/-/g, '_')])].map((h) => ({
    kind: 'instagram', url: `https://www.instagram.com/${h}/`, note: 'pretpostavka: Instagram se ne može provjeriti bez prijave',
  }));
  return [...websites, ...instagram];
}

// ---- crawler -----------------------------------------------------------------------------------

const SKIP = /\/(cart|kosarica|checkout|login|prijava|registracija|account|racun|customer|wishlist|sales|wp-admin|wp-login|cdn-cgi)\b|zapork|lozink|password|kolacic|cookie|privatnost|privacy|uvjeti|terms|podaci-o-tvrtki|\.(jpg|jpeg|png|gif|webp|svg|pdf|zip|mp4|css|js|ico|xml)(\?|$)/i;
// Links whose URL or link text points to the brand story, awards, recipes or FAQ are read first.
const STORY = /(o-nama|onama|about|prica|priča|story|povijest|\/o-[a-z-]+|nagrad|recept|faq|pitanja|blog)/i;
const MAX_PER_FOLDER = 5; // so 40 product pages do not crowd out the story page

const plain = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').toLowerCase();
const FOREIGN = /^\/(en|de|it|fr|es|sl|hu)(\/|$)/i; // the posts are Croatian, so other language versions only repeat the same pages

// General words of a brief say nothing about which page to read ("proizvodi" is in half of a webshop's URLs).
const GENERIC = new Set(['proiz', 'najpo', 'popul', 'najpr', 'webu', 'weba', 'websh', 'objav', 'brend', 'brand', 'nova', 'novi', 'nove', 'novih', 'svih', 'sve', 'koji', 'koje', 'kolek', 'ponud', 'artik', 'stvar', 'tema', 'teme', 'naseg', 'nasih']);

// Word stems from the brief ("pekmez od smokve" -> "pekme", "smokv"): pages about the chosen products are read early.
export const stems = (text) => [...new Set(plain(text).split(/[^a-z]+/).filter((w) => w.length >= 4).map((w) => w.slice(0, 5)))]
  .filter((s) => !GENERIC.has(s));

// Bestseller pages show what is popular; when the brief asks for popular products they come first.
const BESTSELLERS = /(bestsel|najprodavan|top-proizvod|popularn)/i;
const WANTS_POPULAR = /(popular|najprodavan|bestsel|najtrazen)/i;
// Single product pages (Magento ".html", Shopify "/products/", "/proizvod/"): facts about one product live there.
const PRODUCT = /(\.html$|\/products?\/|\/proizvod\/)/i;
// Webshop filter pages ("/veganski-proizvodi/cokolada-173284"), blog tags and "page 2, 3…" repeat the same lists.
const LISTING = /(-\d{4,}(_|\/?$)|\/tag\/|\/author\/|\/page\/\d+|\/kategorija\/|\/category\/)/i;

function score(url, text, keys, wantsPopular) {
  const path = new URL(url).pathname;
  const depth = path.split('/').filter(Boolean).length;
  const hay = plain(decodeURIComponent(path) + ' ' + text);
  return (STORY.test(url) || STORY.test(text) ? 10 : 0)
    + (keys.some((k) => hay.includes(k)) ? 12 : 0)
    + (BESTSELLERS.test(path) || BESTSELLERS.test(plain(text)) ? (wantsPopular ? 20 : 6) : 0)
    + (PRODUCT.test(path) ? 4 : 0)
    - (LISTING.test(path) ? 25 : 0)
    - (FOREIGN.test(path) ? 30 : 0)
    - depth;
}

const folder = (url) => new URL(url).pathname.replace(/[^/]+\/?$/, '');

export function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\b[^>]*>/gi, '\n')
    .replace(/<h([1-6])\b[^>]*>/gi, (_, n) => '\n' + '#'.repeat(Number(n)) + ' ')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

const hostKey = (h) => h.replace(/^www\./, '');

// seeds: other pages of the same site that the user added (e.g. product pages); they are read first.
export async function crawl(startUrl, dir, { maxPages = 25, keywords = '', seeds = [], onProgress = () => {} } = {}) {
  const keys = stems(keywords);
  const wantsPopular = WANTS_POPULAR.test(plain(keywords));
  const start = new URL(startUrl);
  const extra = seeds.map((u) => new URL(u)).filter((u) => hostKey(u.hostname) === hostKey(start.hostname) && u.href !== start.href);
  const queue = [{ url: start.href, score: 100 }, ...extra.map((u) => ({ url: u.href, score: 99 }))];
  const seen = new Set(queue.map((q) => q.url));
  const perFolder = {};
  const pages = [];
  const css = [];
  const cssSeen = new Set();
  while (queue.length && pages.length < maxPages) {
    queue.sort((a, b) => b.score - a.score);
    const { url, score: s } = queue.shift();
    const f = folder(url);
    if (s < 99 && (perFolder[f] || 0) >= MAX_PER_FOLDER) continue; // pages the user added are always read
    perFolder[f] = (perFolder[f] || 0) + 1;
    let html;
    try {
      const res = await get(url);
      if (!res.ok || !(res.headers.get('content-type') || '').includes('html')) continue;
      html = await res.text();
    } catch {
      continue;
    }
    const text = htmlToText(html);
    const title = (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '').trim();
    const id = String(pages.length + 1).padStart(3, '0');
    writeText(join(dir, 'txt', `${id}.txt`), text);
    pages.push({ id, url, title, chars: text.length, sha256: sha256(text) });
    onProgress(pages.length, url);

    // inline <style> and same-site stylesheets: used for colours and fonts
    for (const m of html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)) css.push(m[1]);
    for (const m of html.matchAll(/<link[^>]+rel=["']?stylesheet["']?[^>]*>/gi)) {
      const href = /href=["']([^"']+)["']/i.exec(m[0])?.[1];
      if (!href) continue;
      const u = new URL(href, url);
      if (cssSeen.has(u.href) || cssSeen.size >= 6) continue;
      cssSeen.add(u.href);
      try {
        const r = await get(u.href);
        if (r.ok) css.push(await r.text());
      } catch {
        // a stylesheet that does not load is skipped
      }
    }
    for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
      let u;
      try {
        u = new URL(m[1], url);
      } catch {
        continue;
      }
      u.hash = '';
      u.search = '';
      if (!/^https?:$/.test(u.protocol) || hostKey(u.hostname) !== hostKey(start.hostname) || SKIP.test(u.pathname)) continue;
      const linkText = m[2].replace(/<[^>]+>/g, ' ');
      const known = queue.find((q) => q.url === u.href);
      if (known) known.score = Math.max(known.score, score(u.href, linkText, keys, wantsPopular));
      else if (!seen.has(u.href)) {
        seen.add(u.href);
        queue.push({ url: u.href, score: score(u.href, linkText, keys, wantsPopular) });
      }
    }
  }
  const style = extractStyle(css.join('\n'));
  writeJson(join(dir, 'pages.json'), { start: start.href, crawled_at: new Date().toISOString(), pages });
  writeJson(join(dir, 'style.json'), style);
  return { pages, style };
}

// Most frequent colours and font families in the CSS: hints for the analysis, not final decisions.
export function extractStyle(cssText) {
  const colours = {};
  for (const m of cssText.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})\b/gi)) {
    let h = m[1].toLowerCase();
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    colours['#' + h] = (colours['#' + h] || 0) + 1;
  }
  const fonts = {};
  for (const m of cssText.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
    const first = m[1].split(',')[0].replace(/["']/g, '').trim();
    if (first && !/^(inherit|initial|var\(|sans-serif|serif|monospace|-apple-system|system-ui|fontawesome|font awesome)/i.test(first)) {
      fonts[first] = (fonts[first] || 0) + 1;
    }
  }
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map(([value, count]) => ({ value, count }));
  return { colours: top(colours, 12), fonts: top(fonts, 6) };
}

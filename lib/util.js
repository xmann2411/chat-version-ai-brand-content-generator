// Small shared helpers: paths, JSON files, hashing, text normalisation and colour contrast.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('../', import.meta.url));
export const PROJECTS = join(ROOT, 'projects');

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

export function slugify(name) {
  return String(name)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    .slice(0, 40) || 'brand';
}

export function readJson(file, fallback = null) {
  if (!existsSync(file)) return fallback;
  return JSON.parse(readFileSync(file, 'utf8'));
}

export function writeJson(file, data) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

export function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text, 'utf8');
}

// Resolves a path inside a base folder and refuses anything that escapes it (../, absolute paths).
export function safeJoin(base, rel) {
  const full = resolve(base, rel);
  if (full !== resolve(base) && !full.startsWith(resolve(base) + sep)) throw new Error('path outside project');
  return full;
}

export const esc = (s = '') =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Lower case, one space, straight quotes and dashes: so a quote is found even if line breaks or quote marks differ.
export function normalise(text) {
  return String(text)
    .replace(/[„“”«»″]/g, '"').replace(/[‘’‚′]/g, "'").replace(/[–—]/g, '-').replace(/ /g, ' ')
    .replace(/\s+/g, ' ').trim().toLowerCase();
}

export const contains = (haystack, needle) => normalise(haystack).includes(normalise(needle));

// True when the pasted text is the prompt itself (copied back by mistake) rather than the chat's answer.
// The prompt contains an example of the answer shape, so without this check it would be read as a (bad) answer.
export function isPromptEcho(pasted, prompt) {
  if (!pasted || !prompt) return false;
  const squash = (t) => String(t).replace(/\s+/g, ' ').trim();
  const p = squash(prompt);
  const a = squash(pasted);
  return a.includes(p.slice(0, 160)) || (a.length > 400 && p.includes(a.slice(0, 400)));
}

// Takes a model answer (from the API or pasted from a chat) and returns the JSON object in it.
// Accepts a ```json fenced block, or the first { ... } span in the text.
export function extractJson(text) {
  const s = String(text ?? '').trim();
  const fenced = [...s.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) => m[1].trim());
  const candidates = [...fenced];
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start !== -1 && end > start) candidates.push(s.slice(start, end + 1));
  for (const c of candidates) {
    try {
      const v = JSON.parse(c);
      if (v && typeof v === 'object' && !Array.isArray(v)) return v;
    } catch {
      // try the next candidate
    }
  }
  // shown in the chat, so in Croatian
  const err = new Error('u zalijepljenom tekstu nema JSON bloka.');
  err.code = 'NO_JSON';
  throw err;
}

// WCAG 2.x relative luminance and contrast ratio for #rrggbb colours.
export function luminance(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) throw new Error(`not a #rrggbb colour: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

export const isHex = (v) => /^#[0-9a-f]{6}$/i.test(String(v ?? ''));

// Browser side of the chat: draws the messages and widgets, and sends each answer to the server.
const chat = document.getElementById('chat');
let info = { api: false, projects: [] };
let state = null;
let busy = false;

const store = {
  get: () => { try { return localStorage.getItem('project'); } catch { return null; } },
  set: (v) => { try { v ? localStorage.setItem('project', v) : localStorage.removeItem('project'); } catch { /* private mode */ } },
};

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

async function api(path, payload) {
  const res = await fetch(path, payload ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) } : {});
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

async function run(label, fn) {
  if (busy) return;
  busy = true;
  render(label);
  try {
    state = await fn();
    if (state?.slug) store.set(state.slug);
  } catch (err) {
    alert(err.message);
  } finally {
    busy = false;
    await refreshInfo();
    render();
  }
}

const act = (action, value, label = 'Radim…') => run(label, () => api('/api/act', { project: state.slug, action, value }));

const readFile = (f) => new Promise((ok, fail) => {
  const r = new FileReader();
  r.onload = () => ok({ name: f.name, data: r.result });
  r.onerror = fail;
  r.readAsDataURL(f);
});

async function upload(target, fileList, advance, extra = {}) {
  const files = await Promise.all([...fileList].map(readFile));
  files.forEach((f) => Object.assign(f, extra));
  return run('Spremam slike…', () => api('/api/upload', { project: state.slug, target, files, advance }));
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const t = h('textarea', {}, text);
    document.body.append(t);
    t.select();
    document.execCommand('copy');
    t.remove();
  }
  if (!btn) return;
  const old = btn.textContent;
  btn.textContent = 'Kopirano ✓';
  setTimeout(() => { btn.textContent = old; }, 1600);
}

// A link to a free chat that copies the prompt first, so it can be pasted with Ctrl+V in whichever chat opens.
function chatLink(name, url, prompt, note) {
  return h('a', {
    href: url, target: '_blank', rel: 'noopener',
    onclick: () => {
      copyText(prompt, null);
      if (note) note.textContent = `Prompt je kopiran ✓ U ${name} ga zalijepi s Ctrl+V i pošalji.`;
    },
  }, `Otvori ${name} ↗`);
}

const fileUrl = (p) => `/files/${encodeURIComponent(state.slug)}/${p}?t=${Date.now()}`;

const FREE = [
  ['ChatGPT', 'https://chatgpt.com/'],
  ['Gemini', 'https://gemini.google.com/app'],
  ['Claude.ai', 'https://claude.ai/new'],
];

// ---- widgets ------------------------------------------------------------------------------------

const W = {
  text(ui, live) {
    if (!live) return null;
    const input = ui.multiline ? h('textarea', { placeholder: ui.placeholder || '' }) : h('input', { type: 'text', placeholder: ui.placeholder || '' });
    const sendIt = () => input.value.trim() && act('text', input.value);
    if (!ui.multiline) input.addEventListener('keydown', (e) => e.key === 'Enter' && sendIt());
    setTimeout(() => input.focus(), 0);
    return [input, h('div', { class: 'row' }, h('button', { class: 'primary', onclick: sendIt }, 'Pošalji'),
      (ui.options || []).map((o) => h('button', { onclick: () => act('choose', o.value) }, o.label)))];
  },

  buttons(ui, live) {
    if (!live) return null;
    return h('div', { class: 'row' }, ui.options.map((o) => h('button', { class: 'primary', onclick: () => act(o.action || 'choose', o.value) }, o.label)));
  },

  sources(ui, live) {
    const items = ui.items.map((it) => ({ ...it }));
    const list = h('div', { class: 'widget' });
    const draw = () => {
      list.replaceChildren(...items.map((it) => h('label', { class: 'row' },
        h('input', { type: 'checkbox', checked: it.checked, disabled: !live, onchange: (e) => { it.checked = e.target.checked; } }),
        h('span', { style: 'flex:1' }, h('b', {}, it.kind === 'instagram' ? 'Instagram ' : 'Web '), it.url, h('div', { class: 'hint' }, it.note || '')))));
    };
    draw();
    if (!live) return list;
    const add = h('input', { type: 'text', placeholder: 'Dodaj adresu, npr. https://www.brend.hr ili stranicu proizvoda' });
    const addIt = () => {
      let u = add.value.trim();
      if (!u) return;
      if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
      items.push({ kind: /instagram\.com/i.test(u) ? 'instagram' : 'website', url: u, note: 'dodala korisnica', checked: true });
      add.value = '';
      draw();
    };
    add.addEventListener('keydown', (e) => e.key === 'Enter' && addIt());
    return [list, h('div', { class: 'row' }, add, h('button', { onclick: addIt }, 'Dodaj')),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => act('sources', items.filter((i) => i.checked).map(({ kind, url }) => ({ kind, url })), 'Spremam izvore…') }, 'Potvrdi izvore'))];
  },

  upload(ui, live) {
    if (!live) return null;
    const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: ui.multiple });
    const thumbs = h('div', { class: 'thumbs' });
    input.addEventListener('change', () => thumbs.replaceChildren(...[...input.files].map((f) => h('img', { src: URL.createObjectURL(f), alt: f.name }))));
    return [input, thumbs, h('div', { class: 'row' },
      h('button', { class: 'primary', onclick: () => input.files.length && upload(ui.target, input.files, true) }, 'Pošalji'),
      ui.skip ? h('button', { onclick: () => act('skip', null) }, ui.skip) : null)];
  },

  llm(ui, live) {
    const pre = h('pre', { class: 'prompt' }, ui.prompt);
    const top = h('div', { class: 'row' },
      h('button', { onclick: (e) => copyText(ui.prompt, e.target) }, 'Kopiraj prompt'),
      h('button', { onclick: (e) => { pre.classList.toggle('open'); e.target.textContent = pre.classList.contains('open') ? 'Skrati' : 'Prikaži cijeli'; } }, 'Prikaži cijeli'),
      h('span', { class: 'hint' }, `${ui.prompt.length.toLocaleString('hr')} znakova`));
    if (!live) return [top, pre];
    const answer = h('textarea', { placeholder: 'Ovdje zalijepi cijeli odgovor iz chata (tekst s ```json blokom)…' });
    const copied = h('span', { class: 'ok' });
    const reformat = ui.reformat ? h('div', { class: 'reformat' },
      h('b', {}, 'Kratki prompt za isti razgovor u chatu'),
      h('div', { class: 'hint' }, 'Ne otvaraj novi chat. Pošalji ovo u razgovor u kojem je chat već odgovorio, pa zalijepi njegov novi odgovor u polje „Odgovor iz chata”.'),
      h('pre', { class: 'prompt' }, ui.reformat),
      h('div', { class: 'row' }, h('button', { class: 'primary', onclick: (e) => copyText(ui.reformat, e.target) }, 'Kopiraj kratki prompt'))) : null;
    return [
      reformat,
      reformat ? h('div', { class: 'hint' }, 'Ako želiš krenuti ispočetka u novom chatu, ispod je cijeli prompt.') : null,
      ui.api
        ? h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => act('api', null, `Claude (${ui.model}) radi, to može potrajati minutu ili dvije…`) }, `Pošalji Claudeu (${ui.model})`),
          h('span', { class: 'hint' }, 'ili kopiraj prompt u besplatni chat:'))
        : null,
      h('ol', { class: 'steps' },
        h('li', {}, 'Klikni na jedan od chatova ispod. Prompt se sam kopira, pa ga u chatu samo zalijepi (Ctrl+V) i pošalji.',
          ui.step === 'analysis' ? ' Uz prompt možeš priložiti i fotke proizvoda, da pročita etikete.' : ''),
        h('li', {}, 'Chat odgovara tekstom koji sadrži blok koji počinje s ```json. Kopiraj cijeli odgovor (ikona za kopiranje ispod odgovora).'),
        h('li', {}, 'Zalijepi ga u polje ispod i klikni „Pošalji odgovor”.')),
      h('div', { class: 'hint' }, 'Ovaj korak vraća tekst, ne sliku. Slike (pozadine) dolaze kasnije, u koraku Pozadine, gdje ih učitaš gumbom „Pošalji sliku”.'),
      h('div', { class: 'row' }, FREE.map(([n, u]) => chatLink(n, u, ui.prompt, copied)), copied),
      top, pre,
      h('div', { class: 'answer-label' }, 'Odgovor iz chata', h('span', { class: 'hint' }, ' – ovdje ide ono što chat vrati, ne prompt')),
      answer,
      h('div', { class: 'row' },
        h('button', { class: ui.api ? '' : 'primary', onclick: () => answer.value.trim() && act('paste', answer.value, 'Provjeravam odgovor…') }, 'Pošalji odgovor'),
        (ui.extra || []).map((x) => h('button', { onclick: () => act(x.action, null) }, x.label))),
    ];
  },

  analysis(ui) {
    return [
      h('div', {}, ui.summary),
      h('div', {}, ui.tone.map((t) => h('span', { class: 'chip' }, t)), h('span', { class: 'chip' }, ui.hashtag)),
      h('div', {}, Object.entries(ui.palette).map(([k, v]) => h('span', { class: 'swatch' }, h('i', { style: `background:${v}` }), `${k} ${v}`))),
      h('div', { class: 'hint' }, `Fontovi: ${ui.fonts.headline} (naslovi), ${ui.fonts.body} (tekst)`),
      h('details', {}, h('summary', {}, `Činjenice (${ui.facts.length})`),
        h('ul', { class: 'facts' }, ui.facts.map((f) => h('li', {}, h('span', { class: f.ok ? 'ok' : 'bad' }, f.ok ? '✓ ' : '✗ '), `${f.id} [${f.source}] ${f.claim}`)))),
      ui.note ? h('div', { class: 'hint' }, ui.note) : null,
    ];
  },

  ideas(ui, live) {
    const FMT = { hero: 'hero · 1 slika', carousel: 'karusel', paint: 'Paint' };
    const GOAL = { saves: 'spremanja', purchase: 'kupnja', shares: 'dijeljenja', awareness: 'prepoznatljivost' };
    const cards = ui.ideas.length ? h('div', { class: 'cards' }, ui.ideas.map((i) => h('div', { class: 'card' },
      h('div', {}, h('span', { class: 'chip' }, FMT[i.format] || i.format), h('span', { class: 'chip' }, GOAL[i.goal] || i.goal || ''),
        i.product ? h('span', { class: 'chip' }, `fotka: ${i.product}`)
          : i.about_product ? h('span', { class: 'chip warn' }, `nema fotke: ${i.about_product}`) : null),
      h('h4', {}, i.title), h('div', {}, i.concept), h('div', { class: 'hint' }, i.why),
      live ? h('div', { class: 'row', style: 'margin-top:8px' }, h('button', { class: 'primary', onclick: () => act('pick', i.id) }, 'Napravi ovu')) : null)))
      : null; // the message above already says that all ideas are used
    if (!live) return cards;
    const wish = h('input', { type: 'text', placeholder: 'Ili upiši svoju želju, npr. „objava za Božić” ili „recept s palačinkama”' });
    const more = () => act('more', wish.value.trim() || null);
    wish.addEventListener('keydown', (e) => e.key === 'Enter' && more());
    // product photos can be added at any time, e.g. when the analysis found a bestseller you had no photo of
    const photos = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', multiple: true });
    const addPhotos = h('details', {}, h('summary', {}, 'Dodaj fotke proizvoda'),
      h('div', { class: 'row', style: 'margin-top:8px' }, photos,
        h('button', { onclick: () => photos.files.length && upload('products', photos.files, true) }, 'Pošalji fotke')));
    return [cards, h('div', { class: 'row' }, wish),
      h('div', { class: 'row' }, h('button', { onclick: more }, 'Nove ideje'),
        ui.made ? h('button', { onclick: () => act('finish', null) }, 'To je sve za sad') : null),
      addPhotos];
  },

  post(ui, live) {
    const p = ui.post;
    const KIND = { cover: 'naslovnica', text: 'tekst', cta: 'poziv na akciju', paint: 'Paint' };
    const view = h('div', { class: 'card' },
      h('h4', {}, `${p.title} · ${p.slides.length} ${p.slides.length === 1 ? 'slika' : p.slides.length < 5 ? 'slike' : 'slika'}`),
      h('ol', {}, p.slides.map((s) => h('li', {}, h('b', {}, `${KIND[s.kind] || s.kind}: `), s.headline || '',
        s.text ? h('div', {}, s.text) : null,
        h('div', { class: 'hint' }, [s.product ? `fotka: ${s.product}` : null, s.background ? `pozadina: ${s.background.prompt}` : null].filter(Boolean).join(' · '))))),
      h('div', { class: 'caption', style: 'margin-top:8px' }, `${p.caption}\n\n${(p.hashtags || []).join(' ')}`));
    if (!live) return view;
    const change = h('textarea', { placeholder: 'Što promijeniti? Npr. „Kraći naslov na prvom slajdu”' });
    return [view, h('div', { class: 'row' }, h('button', { class: 'primary', onclick: () => act('approve', null, 'Zaključavam objavu…') }, 'Odobri'),
      h('button', { onclick: () => act('back', null) }, 'Odustani od ove objave')),
      change, h('div', { class: 'row' }, h('button', { onclick: () => change.value.trim() && act('change', change.value) }, 'Traži izmjene'))];
  },

  backgrounds(ui, live) {
    const log = state.backgrounds || {};
    const items = ui.items.map((it) => {
      const done = log[it.id];
      const input = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' });
      const tool = h('select', {}, ['ChatGPT', 'Gemini', 'drugo'].map((t) => h('option', {}, t)));
      const bgNote = h('span', { class: 'ok' });
      return h('div', { class: `bg-item${done ? ' done' : ''}` },
        h('div', { class: 'row' }, h('b', {}, `${it.post} · ${it.id}`), done ? h('span', { class: 'ok' }, done.origin === 'skipped' ? '✓ preskočeno (boje brenda)' : `✓ ${done.tool}`) : null),
        done?.origin === 'uploaded' ? h('div', { class: 'thumbs' }, h('img', { src: fileUrl(`backgrounds/${done.file}`), alt: it.id })) : null,
        h('pre', { class: 'prompt' }, it.prompt),
        live ? h('div', { class: 'row' }, h('button', { onclick: (e) => copyText(it.prompt, e.target) }, 'Kopiraj prompt'),
          chatLink('ChatGPT', 'https://chatgpt.com/', it.prompt, bgNote), chatLink('Gemini', 'https://gemini.google.com/app', it.prompt, bgNote), bgNote) : null,
        live ? h('div', { class: 'hint' }, 'Za slike ChatGPT traži prijavu, a Gemini Google račun. Spremi sliku na računalo pa je učitaj ovdje.') : null,
        live ? h('div', { class: 'row' }, input, h('span', { class: 'hint' }, 'alat:'), h('span', { style: 'width:120px' }, tool),
          h('button', { class: 'primary', onclick: () => input.files.length && upload(`bg:${it.id}`, input.files, false, { tool: tool.value }) }, 'Pošalji sliku'),
          h('button', { onclick: () => act('skip', it.id, 'Spremam…') }, 'Preskoči')) : null);
    });
    const all = ui.items.every((it) => log[it.id]);
    return [...items, live ? h('div', { class: 'row' }, h('button', { class: 'primary', disabled: !all, onclick: () => act('render', null, 'Slažem objavu i pokrećem provjeru…') }, 'Napravi objavu'),
      all ? null : h('span', { class: 'hint' }, 'Pošalji ili preskoči svaku pozadinu.')) : null];
  },

  gallery(ui) {
    const dlg = document.querySelector('dialog') || document.body.appendChild(h('dialog', { onclick: (e) => e.currentTarget.close() }, h('img', { alt: '' })));
    return ui.posts.map((p) => h('div', { class: 'post' }, h('b', {}, `${p.id}${p.title ? ' · ' + p.title : ''}`),
      h('div', { class: 'strip' }, p.files.map((f) => h('img', { src: fileUrl(f), alt: f, onclick: (e) => { dlg.querySelector('img').src = e.target.src; dlg.showModal(); } }))),
      h('div', { class: 'caption' }, `${p.caption}\n\n${p.hashtags.join(' ')}`),
      h('div', { class: 'row' }, h('button', { onclick: (e) => copyText(`${p.caption}\n\n${p.hashtags.join(' ')}`, e.target) }, 'Kopiraj opis'))));
  },

  qa(ui) {
    const r = ui.report;
    return h('ul', { class: 'checks' }, r.checks.map((c) => h('li', {}, h('span', { class: c.ok ? 'ok' : 'bad' }, c.ok ? '✓ ' : '✗ '), c.name, c.na ? h('span', { class: 'hint' }, ` (${c.note})`) : null,
      c.problems.map((p) => h('small', {}, p)))));
  },
};

// ---- page ---------------------------------------------------------------------------------------

function startScreen() {
  const input = h('input', { type: 'text', placeholder: 'Ime brenda, npr. Dida Boža' });
  const go = () => input.value.trim() && run('Tražim web stranicu i Instagram…', () => api('/api/start', { brand: input.value.trim() }));
  input.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  setTimeout(() => input.focus(), 0);
  return h('div', { class: 'start' }, h('h1', {}, 'Instagram objave za tvoj brend'),
    h('div', { class: 'hint' }, 'Upiši ime brenda. Pitat ću te za izvore, ciljeve i fotke, analizirati brend i predložiti ideje. Zatim radimo objavu po objavu, koliko god ih želiš.'),
    input, h('button', { class: 'primary', onclick: go }, 'Kreni'));
}

function render(typing = null) {
  document.getElementById('mode').textContent = info.api
    ? `Claude API je uključen (${info.model}). Svaki AI korak može ići preko API-ja ili kopiraj-zalijepi.`
    : 'Bez API ključa: prompte kopiraš u besplatni ChatGPT, Gemini ili Claude.ai i zalijepiš odgovor.';
  document.getElementById('projects').replaceChildren(...info.projects.map((p) =>
    h('li', { class: state?.slug === p.slug ? 'on' : '', onclick: () => open(p.slug) }, p.brand, h('small', {}, p.step))));
  if (!state) {
    chat.replaceChildren(typing ? h('div', { class: 'msg bot typing' }, typing) : startScreen());
    return;
  }
  const lastUi = state.messages.map((m) => Boolean(m.ui)).lastIndexOf(true);
  const nodes = state.messages.map((m, i) => {
    const live = !busy && i === lastUi && i === state.messages.length - 1;
    const widget = m.ui && W[m.ui.type] ? W[m.ui.type](m.ui, live || (m.ui.type === 'backgrounds' && !busy && state.step === 'backgrounds' && i === lastUi)) : null;
    return h('div', { class: `msg ${m.from}` }, m.text, widget ? h('div', { class: 'widget' }, widget) : null);
  });
  if (typing) nodes.push(h('div', { class: 'msg bot typing' }, typing));
  chat.replaceChildren(...nodes);
  window.scrollTo({ top: document.body.scrollHeight });
}

async function refreshInfo() {
  try { info = await api('/api/info'); } catch { /* server restarting */ }
}

async function open(slug) {
  try {
    state = await api(`/api/state?project=${encodeURIComponent(slug)}`);
    store.set(slug);
  } catch {
    state = null;
    store.set(null);
  }
  render();
}

document.getElementById('new').addEventListener('click', () => { state = null; store.set(null); render(); });

await refreshInfo();
const saved = store.get();
if (saved) await open(saved);
else render();

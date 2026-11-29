// Local web server for the chat. Start: npm start, then open http://localhost:3210
// No framework: node:http serves the page in public/, a small JSON API and the project images.
import { createServer } from 'node:http';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import { apiAvailable, MODEL } from './lib/llm.js';
import { createProject, handle, loadState, projectDir, saveUpload } from './lib/flow.js';
import { PROJECTS, ROOT, safeJoin, writeJson } from './lib/util.js';

const PORT = Number(process.env.PORT) || 3210;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };

const send = (res, code, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};

async function body(req, limit = 60 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new Error('request too large');
    chunks.push(c);
  }
  return chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {};
}

// The browser gets the state without local file paths.
function publicState(state) {
  const strip = (p) => (p ? { file: p.file } : null);
  return { ...state, photos: { logo: strip(state.photos.logo), products: state.photos.products.map(strip) } };
}

function listProjects() {
  if (!existsSync(PROJECTS)) return [];
  return readdirSync(PROJECTS).filter((d) => existsSync(join(PROJECTS, d, 'state.json'))).map((d) => {
    const s = loadState(d);
    return { slug: s.slug, brand: s.brand, step: s.step, updated: statSync(join(PROJECTS, d, 'state.json')).mtime };
  }).sort((a, b) => b.updated - a.updated);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  try {
    if (req.method === 'GET' && url.pathname === '/api/info') return send(res, 200, { api: apiAvailable(), model: MODEL, projects: listProjects() });
    if (req.method === 'GET' && url.pathname === '/api/state') {
      const s = loadState(url.searchParams.get('project') || '');
      return s ? send(res, 200, publicState(s)) : send(res, 404, { error: 'no such project' });
    }
    if (req.method === 'POST' && url.pathname === '/api/start') {
      const { brand } = await body(req);
      if (!brand || !String(brand).trim()) return send(res, 400, { error: 'brand name required' });
      return send(res, 200, publicState(await createProject(String(brand).slice(0, 80))));
    }
    if (req.method === 'POST' && url.pathname === '/api/act') {
      const { project, action, value } = await body(req);
      const s = loadState(project || '');
      if (!s) return send(res, 404, { error: 'no such project' });
      return send(res, 200, publicState(await handle(s, action, value)));
    }
    if (req.method === 'POST' && url.pathname === '/api/upload') {
      const { project, target, files, advance } = await body(req);
      const s = loadState(project || '');
      if (!s) return send(res, 404, { error: 'no such project' });
      const saved = saveUpload(s, String(target), Array.isArray(files) ? files : []);
      writeJson(join(projectDir(s.slug), 'state.json'), s);
      const next = advance ? await handle(s, 'uploaded', saved.map((f) => f.file)) : s;
      return send(res, 200, publicState(next));
    }
    // project images: /files/<slug>/<path inside the project>
    if (req.method === 'GET' && url.pathname.startsWith('/files/')) {
      const [, , slug, ...rest] = url.pathname.split('/').map(decodeURIComponent);
      const f = safeJoin(projectDir(slug), rest.join('/'));
      if (!existsSync(f) || !TYPES[extname(f).toLowerCase()] || /state\.json$/.test(f)) return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, readFileSync(f), TYPES[extname(f).toLowerCase()]);
    }
    if (req.method === 'GET') {
      const rel = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
      const f = safeJoin(join(ROOT, 'public'), rel);
      if (existsSync(f) && statSync(f).isFile()) return send(res, 200, readFileSync(f), TYPES[extname(f)] || 'application/octet-stream');
    }
    send(res, 404, { error: 'not found' });
  } catch (err) {
    send(res, 500, { error: err.message });
  }
});

// Only on this computer: the server can read and write project files, so it is not exposed to the network.
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Chat: http://localhost:${PORT}`);
  console.log(apiAvailable() ? `Claude API: on (${MODEL})` : 'Claude API: off (no ANTHROPIC_API_KEY) - prompts are copied into a free chat');
});

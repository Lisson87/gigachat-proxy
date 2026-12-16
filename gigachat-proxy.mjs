// MCode <-> GigaChat (cloud.ru) schema-fix proxy
// Зачем: GigaChat-4 компилирует "pattern" из JSON Schema инструментов через xgrammar,
// который не поддерживает lookahead ((?= / (?!) / lookbehind) -> HTTP 422
// "INVALID_PARAMS: Invalid response format or function schema ... Lookahead is not supported yet".
// Прокси вырезает такие pattern и пересылает запрос в cloud.ru.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';

const PORT = Number(process.env.GIGACHAT_PROXY_PORT || 8799);
const UPSTREAM = process.env.GIGACHAT_UPSTREAM || 'https://foundation-models.api.cloud.ru';
const LOG_DIR = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\//, '')), 'proxy-logs');
fs.mkdirSync(LOG_DIR, { recursive: true });

const BAD_REGEX = /\(\?([=!]|<[=!])|\\\d/;
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade',
  'proxy-authenticate', 'proxy-authorization', 'host', 'content-length',
  'accept-encoding', 'expect', 'http2-settings',
]);

function sanitize(node) {
  if (Array.isArray(node)) { node.forEach(sanitize); return; }
  if (!node || typeof node !== 'object') return;
  for (const key of Object.keys(node)) {
    const val = node[key];
    if (key === 'pattern' && typeof val === 'string' && BAD_REGEX.test(val)) {
      delete node[key];
      console.log('sanitized unsupported regex:', val);
      continue;
    }
    if (val && typeof val === 'object') sanitize(val);
  }
}

function pickHeaders(incoming) {
  const out = {};
  for (const [k, v] of Object.entries(incoming)) {
    const key = k.toLowerCase();
    if (HOP_BY_HOP.has(key)) continue;
    if (key === 'authorization' || key === 'content-type' || key === 'accept' || key === 'user-agent' || key.startsWith('x-')) {
      out[key] = v;
    }
  }
  return out;
}

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    let raw = Buffer.concat(chunks);
    const isJson = (req.headers['content-type'] || '').includes('application/json');
    if (isJson && raw.length) {
      try {
        const body = JSON.parse(raw.toString('utf8'));
        if (Array.isArray(body.tools)) {
          for (const t of body.tools) sanitize(t.function && t.function.parameters);
          raw = Buffer.from(JSON.stringify(body), 'utf8');
        }
      } catch (e) {
        console.log('pass-through (unparsable json):', String(e));
      }
    }

    const headers = pickHeaders(req.headers);
    try {
      const upstream = await fetch(UPSTREAM + req.url, { method: req.method, headers, body: raw });
      const ct = upstream.headers.get('content-type');
      res.writeHead(upstream.status, { 'content-type': ct || 'application/json' });
      if (upstream.body) {
        Readable.fromWeb(upstream.body).pipe(res);
      } else {
        res.end();
      }
    } catch (e) {
      console.log('UPSTREAM_FAIL', e.message, '| cause:', e.cause && (e.cause.message || e.cause.code));
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'gigachat-proxy: ' + (e.cause && (e.cause.message || e.cause.code) || e.message) } }));
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('gigachat-proxy listening on http://127.0.0.1:' + PORT + ' -> ' + UPSTREAM);
});

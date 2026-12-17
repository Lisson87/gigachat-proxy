// MCode <-> GigaChat (cloud.ru) schema-fix proxy - crash-hardened
// Зачем: GigaChat-4 компилирует "pattern" из JSON Schema инструментов через xgrammar,
// который не поддерживает lookahead ((?= / (?!) / lookbehind) -> HTTP 422
// Прокси вырезает такие pattern и пересылает запрос в cloud.ru.
//
// Отличие от исходной версии репозитория (https://github.com/Lisson87/gigachat-proxy):
//   1) обработчики ошибок на потоках ответа - при обрыве upstream (BodyTimeoutError)
//      процесс больше НЕ падает, а корректно закрывает текущий ответ;
//   2) process.on('uncaughtException'/'unhandledRejection') - прокси не завершается;
//   3) watchdog простоя потока (GIGACHAT_IDLE_TIMEOUT, по умолчанию 600 s);
//   4) корректный расчёт LOG_DIR через fileURLToPath.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.GIGACHAT_PROXY_PORT || 8799);
const UPSTREAM = process.env.GIGACHAT_UPSTREAM || 'https://foundation-models.api.cloud.ru';
const IDLE_TIMEOUT = Number(process.env.GIGACHAT_IDLE_TIMEOUT || 600000);
const LOG_DIR = path.resolve(__dirname, 'proxy-logs');
fs.mkdirSync(LOG_DIR, { recursive: true });

const BAD_REGEX = /\(\?([=!]|<[=!])|\\\d/;
const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'transfer-encoding', 'te', 'trailer', 'upgrade',
  'proxy-authenticate', 'proxy-authorization', 'host', 'content-length',
  'accept-encoding', 'expect', 'http2-settings',
]);

function log(...args) {
  const line = new Date().toISOString() + ' ' + args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
  console.log(line);
  try { fs.appendFileSync(path.join(LOG_DIR, 'proxy.log'), line + '\n'); } catch (e) {}
}

function sanitize(node) {
  if (Array.isArray(node)) { node.forEach(sanitize); return; }
  if (!node || typeof node !== 'object') return;
  for (const key of Object.keys(node)) {
    const val = node[key];
    if (key === 'pattern' && typeof val === 'string' && BAD_REGEX.test(val)) {
      delete node[key];
      log('sanitized unsupported regex:', val);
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

// Прокси не должен падать ни при какой ошибке: клиент получит 502, но сервис останется живым.
process.on('uncaughtException', (e) => {
  console.error('UNCAUGHT_EXCEPTION (ignored):', (e && e.stack) || e);
});
process.on('unhandledRejection', (e) => {
  console.error('UNHANDLED_REJECTION (ignored):', (e && e.stack) || e);
});

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('error', (e) => log('REQ_ERROR', e.message));
  res.on('error', (e) => log('RES_ERROR', e.message));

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
        log('pass-through (unparsable json):', String(e));
      }
    }

    const headers = pickHeaders(req.headers);
    const started = Date.now();
    try {
      const upstream = await fetch(UPSTREAM + req.url, {
        method: req.method,
        headers,
        body: raw,
      });
      const ct = upstream.headers.get('content-type');
      res.writeHead(upstream.status, { 'content-type': ct || 'application/json' });

      if (!upstream.body) { res.end(); log('UPSTREAM', upstream.status, req.method, req.url, Date.now() - started, 'ms', 'no-body'); return; }

      const stream = Readable.fromWeb(upstream.body);
      let idleTimer = null;
      const clearIdle = () => { if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; } };
      const resetIdle = () => {
        clearIdle();
        idleTimer = setTimeout(() => {
          log('IDLE_TIMEOUT -> destroying upstream stream');
          try { stream.destroy(new Error('upstream idle timeout')); } catch (e) {}
        }, IDLE_TIMEOUT);
      };

      stream.on('error', (e) => {
        const cause = e && e.cause ? (e.cause.code || e.cause.message) : '';
        log('STREAM_ERROR', e && e.message, cause || '');
        clearIdle();
        try { res.end(); } catch (e) {}
      });
      stream.on('close', () => clearIdle());
      stream.on('end', () => clearIdle());
      stream.on('data', () => resetIdle());

      stream.pipe(res);
      resetIdle();
    } catch (e) {
      const cause = e && e.cause ? (e.cause.code || e.cause.message) : '';
      log('UPSTREAM_FAIL', e && e.message, '| cause:', cause || '');
      try {
        if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'gigachat-proxy: ' + (cause || (e && e.message)) } }));
      } catch (e) {}
    }
  });
});

server.on('error', (e) => {
  log('SERVER_ERROR', e && e.message);
  process.exitCode = 1;
});

server.listen(PORT, '127.0.0.1', () => {
  log('gigachat-proxy listening on http://127.0.0.1:' + PORT + ' -> ' + UPSTREAM);
});

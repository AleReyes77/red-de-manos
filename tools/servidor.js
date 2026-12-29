/** Servidor local para el laboratorio y la app, con su propio relevo: npm start */

import { createReadStream, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { atenderRele } from './rele-ws.js';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
// El mismo puerto que Go Live, para que los dos vean los mismos mensajes guardados.
const PUERTO = Number(process.env.PORT) || 5530;
const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.json': 'application/json',
};

const servidor = createServer((q, r) => {
  const no = (n) => {
    r.writeHead(n);
    r.end();
  };
  let ruta;
  try {
    ruta = decodeURIComponent(new URL(q.url ?? '/', 'http://x').pathname);
  } catch {
    return no(400);
  }
  const f = normalize(join(RAIZ, ruta === '/' ? 'index.html' : ruta));
  // Solo archivos del proyecto, y nada oculto (.git, .vscode).
  if (
    !f.startsWith(RAIZ) ||
    f
      .slice(RAIZ.length)
      .split(sep)
      .some((x) => x.startsWith('.'))
  )
    return no(404);
  let info;
  try {
    info = statSync(f);
  } catch {
    return no(404);
  }
  if (!info.isFile()) return no(404);
  const cabeza = {
    'content-type': TIPOS[extname(f)] ?? 'application/octet-stream',
    'cache-control': 'no-cache',
    'accept-ranges': 'bytes',
    'x-content-type-options': 'nosniff',
    // Ninguna otra web puede mostrar el laboratorio dentro de un marco ni usar sus archivos.
    'x-frame-options': 'DENY',
    'cross-origin-resource-policy': 'same-origin',
    // Así la página sabe que puede pedirle el relevo; Go Live no lo trae.
    'x-relevo': 'si',
  };
  // El reproductor de video pide el archivo por partes.
  const m = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? '');
  if (m) {
    const a = Number(m[1]),
      b = Math.min(m[2] ? Number(m[2]) : info.size - 1, info.size - 1);
    if (a > b) {
      r.writeHead(416, { 'content-range': `bytes */${info.size}` });
      return r.end();
    }
    r.writeHead(206, {
      ...cabeza,
      'content-range': `bytes ${a}-${b}/${info.size}`,
      'content-length': b - a + 1,
    });
    return createReadStream(f, { start: a, end: b }).pipe(r);
  }
  r.writeHead(200, { ...cabeza, 'content-length': info.size });
  return createReadStream(f).pipe(r);
});

atenderRele(servidor);

const url = `http://127.0.0.1:${PUERTO}/`;
servidor.on('error', (e) => {
  if (/** @type {any} */ (e).code !== 'EADDRINUSE') throw e;
  console.log(
    `El puerto ${PUERTO} ya está en uso; seguramente el laboratorio ya está abierto: ${url}`,
  );
});
servidor.listen(PUERTO, '127.0.0.1', () => console.log(`Laboratorio en ${url}`));

/**
 * Pone el relevo detrás de WebSocket en un servidor HTTP de Node, sin
 * librerías: solo lo que hace falta de RFC 6455 para tramas binarias cortas.
 */

import { createHash } from 'node:crypto';
import { MAX_TRAMA, Rele } from '../src/core/rele.js';

const SAL = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const OP = { sigue: 0, texto: 1, binario: 2, cierra: 8, ping: 9, pong: 10 };

/** @param {number} op @param {Uint8Array} datos */
function trama(op, datos) {
  const n = datos.length,
    cabeza = n < 126 ? Buffer.from([0x80 | op, n]) : Buffer.from([0x80 | op, 126, n >> 8, n & 255]);
  return Buffer.concat([cabeza, datos]);
}

/**
 * @param {import('node:http').Server} servidor
 * @param {{ruta?: string, maximo?: number, porIp?: number}} [o] `porIp` 0 quita ese límite; hace falta detrás de un proxy, donde todos llegan con la misma dirección
 */
export function atenderRele(servidor, { ruta = '/rele', maximo = 5000, porIp = 40 } = {}) {
  const rele = new Rele();
  /** @type {Map<string, number>} */
  const cuenta = new Map();
  const reloj = setInterval(() => rele.tic(), 10_000);
  reloj.unref();
  servidor.on('close', () => clearInterval(reloj));

  servidor.on('upgrade', (q, zocalo, primero) => {
    const no = (/** @type {string} */ motivo) =>
      zocalo.end(`HTTP/1.1 ${motivo}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    zocalo.on('error', () => zocalo.destroy());
    const llave = q.headers['sec-websocket-key'],
      ip = q.socket.remoteAddress ?? '',
      suyas = cuenta.get(ip) ?? 0;
    if ((q.url ?? '').split('?')[0] !== ruta) return no('404 Not Found');
    if (
      q.headers.upgrade?.toLowerCase() !== 'websocket' ||
      q.headers['sec-websocket-version'] !== '13' ||
      !llave
    )
      return no('400 Bad Request');
    if (rele.conexiones >= maximo || (porIp && suyas >= porIp))
      return no('503 Service Unavailable');
    cuenta.set(ip, suyas + 1);
    zocalo.on('close', () => {
      const n = (cuenta.get(ip) ?? 1) - 1;
      if (n) cuenta.set(ip, n);
      else cuenta.delete(ip);
    });
    zocalo.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${createHash('sha1')
          .update(llave + SAL)
          .digest('base64')}\r\n\r\n`,
    );
    /** @type {import('node:net').Socket} */ (zocalo).setNoDelay?.(true);
    atender(rele, zocalo, primero);
  });
  return rele;
}

/** @param {Rele} rele @param {import('node:stream').Duplex} zocalo @param {Buffer} primero */
function atender(rele, zocalo, primero) {
  let resto = Buffer.alloc(0),
    fin = false;
  /** Partes de una trama que llegó dividida. @type {Buffer[] | null} */
  let partes = null;
  const cerrar = (codigo = 1000) => {
    if (fin) return;
    fin = true;
    zocalo.end(trama(OP.cierra, Buffer.from([codigo >> 8, codigo & 255])));
    // Si el otro lado no contesta, no se queda la conexión a medias.
    setTimeout(() => zocalo.destroy(), 2000).unref();
  };
  const visita = rele.entrar({
    enviar: (b) => {
      if (!fin) zocalo.write(trama(OP.binario, b));
    },
    cerrar: () => cerrar(),
    get pendiente() {
      return zocalo.writableLength;
    },
  });
  zocalo.on('close', () => {
    fin = true;
    visita.salir();
  });

  /** Lee una trama completa si ya llegó. @returns {boolean} */
  const una = () => {
    if (resto.length < 2) return false;
    const [a, b] = resto,
      op = a & 15,
      ultima = !!(a & 0x80);
    let largo = b & 127,
      i = 2;
    if (largo === 126) {
      if (resto.length < 4) return false;
      largo = resto.readUInt16BE(2);
      i = 4;
    }
    // Un teléfono siempre enmascara y nunca envía tramas largas ni extensiones.
    if (!(b & 0x80) || a & 0x70 || largo > MAX_TRAMA) {
      cerrar(largo > MAX_TRAMA ? 1009 : 1002);
      return false;
    }
    if (resto.length < i + 4 + largo) return false;
    const mascara = resto.subarray(i, i + 4),
      datos = Buffer.from(resto.subarray(i + 4, i + 4 + largo));
    for (let k = 0; k < largo; k++) datos[k] ^= mascara[k & 3];
    resto = resto.subarray(i + 4 + largo);
    if (op === OP.ping) zocalo.write(trama(OP.pong, datos));
    else if (op === OP.cierra) cerrar();
    else if (op === OP.binario && ultima && !partes) recibir(datos);
    else if ((op === OP.binario && !partes) || (op === OP.sigue && partes)) {
      partes = [...(partes ?? []), datos];
      if (partes.reduce((s, x) => s + x.length, 0) > MAX_TRAMA) cerrar(1009);
      else if (ultima) {
        const todo = Buffer.concat(partes);
        partes = null;
        recibir(todo);
      }
    } else if (op !== OP.pong) cerrar(op === OP.texto ? 1003 : 1002);
    return !fin;
  };
  let pausa = false;
  const recibir = (/** @type {Buffer} */ d) => {
    const ms = visita.recibir(new Uint8Array(d));
    if (ms <= 0 || pausa) return;
    // Va demasiado rápido: se deja de leer un momento en vez de desconectarlo.
    pausa = true;
    zocalo.pause();
    setTimeout(() => {
      pausa = false;
      leer(Buffer.alloc(0));
      if (!pausa) zocalo.resume();
    }, ms).unref();
  };
  const leer = (/** @type {Buffer} */ x) => {
    if (fin) return;
    resto = resto.length ? Buffer.concat([resto, x]) : x;
    while (!pausa && una());
  };
  zocalo.on('data', leer);
  zocalo.on('end', () => zocalo.end());
  if (primero.length) leer(primero);
}

/** Lectura y escritura de tramas binarias con límites comprobados. */

export class TramaInvalida extends Error {
  constructor(motivo = 'Trama no válida') {
    super(motivo);
    this.name = 'TramaInvalida';
  }
}

export class Escritura {
  /** @type {number[]} */
  #b = [];
  u8(v) {
    this.#b.push(v & 255);
    return this;
  }
  u16(v) {
    return this.u8(v >> 8).u8(v);
  }
  u24(v) {
    return this.u8(v >> 16).u16(v);
  }
  u32(v) {
    return this.u16(Math.floor(v / 65536)).u16(v % 65536);
  }
  /** @param {Uint8Array} x */
  crudo(x) {
    for (const v of x) this.#b.push(v);
    return this;
  }
  /** @param {string} x identificador en hexadecimal */
  hex(x) {
    return this.crudo(deHex(x));
  }
  /** @param {Uint8Array} x con su largo delante (hasta 65 535) */
  bloque(x) {
    return this.u16(x.length).crudo(x);
  }
  fin() {
    return Uint8Array.from(this.#b);
  }
}

export class Lectura {
  #b;
  #i = 0;
  /** @param {Uint8Array} b */
  constructor(b) {
    this.#b = b;
  }
  get quedan() {
    return this.#b.length - this.#i;
  }
  /** @returns {Uint8Array} */
  crudo(n) {
    if (n < 0 || n > this.quedan) throw new TramaInvalida('Trama incompleta');
    const r = this.#b.slice(this.#i, this.#i + n);
    this.#i += n;
    return r;
  }
  u8() {
    return this.crudo(1)[0];
  }
  u16() {
    return this.u8() * 256 + this.u8();
  }
  u24() {
    return this.u8() * 65536 + this.u16();
  }
  u32() {
    return this.u16() * 65536 + this.u16();
  }
  hex(n) {
    return aHex(this.crudo(n));
  }
  bloque(max = 65535) {
    const n = this.u16();
    if (n > max) throw new TramaInvalida('Bloque demasiado grande');
    return this.crudo(n);
  }
  resto() {
    return this.crudo(this.quedan);
  }
}

/** @param {Uint8Array} b */
export const aHex = (b) => Array.from(b, (v) => v.toString(16).padStart(2, '0')).join('');
/** @param {string} h */
export const deHex = (h) => Uint8Array.from(h.match(/../g) ?? [], (v) => parseInt(v, 16));

/** @param {...Uint8Array} p @returns {Uint8Array<ArrayBuffer>} */
export function unir(...p) {
  const r = new Uint8Array(p.reduce((s, x) => s + x.length, 0));
  let i = 0;
  for (const x of p) {
    r.set(x, i);
    i += x.length;
  }
  return r;
}

/** @param {Uint8Array} a @param {Uint8Array} b */
export const iguales = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

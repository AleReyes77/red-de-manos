/**
 * Relevo: junta a dos teléfonos que presentan la misma ficha y pasa bytes de
 * uno a otro. No guarda nada, no sabe quiénes son y no puede leer lo que pasa:
 * llega cifrado. Este archivo no abre conexiones; eso lo hace quien lo use.
 */

import { Escritura, Lectura, aHex } from './bytes.js';

/** Tipo de cada trama entre un teléfono y el relevo. */
export const TRAMA = /** @type {const} */ ({
  pulso: 0,
  /** ficha + lado: quedo esperando a quien traiga la misma ficha */
  espera: 1,
  /** ficha: ya no espero, o corto */
  deja: 2,
  /** canal + bytes, en los dos sentidos */
  dato: 3,
  /** versión: el relevo se presenta */
  hola: 16,
  /** ficha + canal: llegó la otra persona */
  abre: 17,
  /** canal: la otra persona se fue; la ficha sigue esperando */
  cierra: 18,
});
export const VERSION_RELE = 1;
export const LARGO_FICHA = 16;
export const MAX_TRAMA = 4096;

const MAX_FICHAS = 64;
/** Bytes por segundo que puede enviar un teléfono, y cuánto de golpe. */
const RITMO = 64 * 1024;
const RAFAGA = 512 * 1024;
/** Lo que puede acumular sin leer quien recibe antes de que se le desconecte. */
const MAX_ATRASO = 1024 * 1024;
const MUDO_MS = 75_000;

/**
 * Conexión con un teléfono.
 * @typedef {object} Cable
 * @property {(b: Uint8Array) => void} enviar
 * @property {() => void} cerrar
 * @property {number} pendiente bytes que aún no salen
 */

/**
 * @typedef {object} Puesto alguien que espera con una ficha
 * @property {Visita} v
 * @property {string} clave
 * @property {Uint8Array} ficha
 * @property {number} lado
 * @property {number} canal 0 si todavía espera
 * @property {Puesto | null} par
 */

/**
 * @typedef {object} Visita
 * @property {Cable} cable
 * @property {Map<string, Puesto>} puestos
 * @property {Map<number, Puesto>} canales
 * @property {number} sig
 * @property {number} credito
 * @property {number} t
 * @property {number} oido
 */

export class Rele {
  /** @type {Set<Visita>} */
  #visitas = new Set();
  /** Los dos lados de cada ficha. @type {Map<string, (Puesto | undefined)[]>} */
  #mesas = new Map();
  #ahora;

  /** @param {{ahora?: () => number}} [o] */
  constructor({ ahora = () => performance.now() } = {}) {
    this.#ahora = ahora;
  }

  get conexiones() {
    return this.#visitas.size;
  }

  /**
   * Recibe una conexión nueva.
   * @param {Cable} cable
   * @returns {{recibir: (b: Uint8Array) => number, salir: () => void}} `recibir` devuelve cuántos ms conviene esperar antes de leer más
   */
  entrar(cable) {
    const t = this.#ahora();
    /** @type {Visita} */
    const v = {
      cable,
      puestos: new Map(),
      canales: new Map(),
      sig: 1,
      credito: RAFAGA,
      t,
      oido: t,
    };
    this.#visitas.add(v);
    cable.enviar(Uint8Array.of(TRAMA.hola, VERSION_RELE));
    return { recibir: (b) => this.#recibir(v, b), salir: () => this.#salir(v) };
  }

  #echar(v) {
    this.#salir(v);
    v.cable.cerrar();
  }

  #salir(v) {
    if (!this.#visitas.delete(v)) return;
    for (const p of [...v.puestos.values()]) this.#quitar(p);
  }

  /** @param {Visita} v @param {Uint8Array} b */
  #recibir(v, b) {
    if (!this.#visitas.has(v)) return 0;
    const t = this.#ahora();
    v.oido = t;
    v.credito = Math.min(RAFAGA, v.credito + ((t - v.t) / 1000) * RITMO) - b.length;
    v.t = t;
    try {
      if (b.length > MAX_TRAMA) throw new Error('Trama demasiado grande');
      const l = new Lectura(b),
        tipo = l.u8();
      if (tipo === TRAMA.pulso) this.#decir(v, Uint8Array.of(TRAMA.pulso));
      else if (tipo === TRAMA.espera) this.#esperar(v, l.crudo(LARGO_FICHA), l.u8() & 1);
      else if (tipo === TRAMA.deja) {
        const p = v.puestos.get(aHex(l.crudo(LARGO_FICHA)));
        if (p) this.#quitar(p);
      } else if (tipo === TRAMA.dato) {
        // Un canal desconocido no es una falta: pudo cerrarse mientras venía la trama.
        const par = v.canales.get(l.u16())?.par;
        if (par) {
          const x = b.slice();
          x[1] = par.canal >> 8;
          x[2] = par.canal & 255;
          this.#decir(par.v, x);
        }
      } else throw new Error('Trama desconocida');
    } catch {
      this.#echar(v);
      return 0;
    }
    return v.credito < 0 ? (-v.credito / RITMO) * 1000 : 0;
  }

  /** @param {Visita} v @param {Uint8Array} b */
  #decir(v, b) {
    if (!this.#visitas.has(v)) return;
    if (v.cable.pendiente > MAX_ATRASO) this.#echar(v);
    else v.cable.enviar(b);
  }

  #esperar(v, ficha, lado) {
    const clave = aHex(ficha),
      mesa = this.#mesas.get(clave) ?? [];
    const mio = v.puestos.get(clave);
    if (mio) {
      if (mio.lado !== lado) throw new Error('Una persona no puede ser los dos lados');
      return;
    }
    if (v.puestos.size >= MAX_FICHAS) throw new Error('Demasiadas fichas');
    // El mismo teléfono que vuelve tras perder la conexión: vale la nueva.
    const viejo = mesa[lado];
    if (viejo) this.#quitar(viejo);
    /** @type {Puesto} */
    const p = { v, clave, ficha, lado, canal: 0, par: null };
    v.puestos.set(clave, p);
    mesa[lado] = p;
    this.#mesas.set(clave, mesa);
    const otro = mesa[1 - lado];
    if (!otro) return;
    p.par = otro;
    otro.par = p;
    for (const x of [p, otro]) {
      do {
        x.canal = x.v.sig;
        x.v.sig = (x.v.sig % 65535) + 1;
      } while (x.v.canales.has(x.canal));
      x.v.canales.set(x.canal, x);
    }
    // Avisar a uno puede desconectarlo; entonces el otro ya no tiene pareja.
    for (const x of [p, otro])
      if (x.par) this.#decir(x.v, new Escritura().u8(TRAMA.abre).crudo(ficha).u16(x.canal).fin());
  }

  /** @param {Puesto} p */
  #quitar(p) {
    const { v, clave, par } = p;
    v.puestos.delete(clave);
    v.canales.delete(p.canal);
    const mesa = this.#mesas.get(clave);
    if (mesa?.[p.lado] === p) {
      mesa[p.lado] = undefined;
      if (!mesa[1 - p.lado]) this.#mesas.delete(clave);
    }
    if (!par) return;
    const n = par.canal;
    p.par = par.par = null;
    par.v.canales.delete(n);
    par.canal = 0;
    this.#decir(par.v, new Escritura().u8(TRAMA.cierra).u16(n).fin());
  }

  /** Desconecta a quien dejó de dar señales. Basta con llamarlo cada diez segundos. */
  tic() {
    const t = this.#ahora();
    for (const v of [...this.#visitas]) if (t - v.oido > MUDO_MS) this.#echar(v);
  }
}

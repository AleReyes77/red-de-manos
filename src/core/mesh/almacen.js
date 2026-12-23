/**
 * Lo que un teléfono guarda para sí y para otros. Decide qué conservar cuando
 * falta espacio y cuándo un mensaje dejó de tener sentido.
 */

import { TIPO } from './mensaje.js';

/**
 * @typedef {object} Registro
 * @property {import('./mensaje.js').Sobre} s
 * @property {number} edad segundos que ya tenía al llegar aquí
 * @property {number} llego instante de llegada (reloj propio, ms)
 * @property {number} saltos
 * @property {boolean} mio enviado por mí o dirigido a mí
 * @property {Capa} base
 * @property {Capa} detalle
 */

/** @typedef {{datos: Uint8Array, tengo: number, lista: boolean}} Capa tengo = bytes seguidos desde el inicio */

/**
 * Lugar donde sobrevive el almacén si el teléfono se apaga.
 * @typedef {object} Disco
 * @property {(id: string, r: object) => void} guardar
 * @property {(id: string) => void} borrar
 */

/** Cuánto acepta guardar de una misma persona, para que nadie llene la red. */
const CUPO = { [TIPO.emergencia]: 12, [TIPO.privado]: 60, [TIPO.acuse]: 80, [TIPO.presencia]: 1 };

export class Almacen {
  /** @type {Map<string, Registro>} */
  #m = new Map();
  /** Mensajes que ya terminaron su viaje. @type {Map<string, number>} */
  #cerrados = new Map();
  #ahora;
  #disco;

  /** @param {{ahora: () => number, maximo?: number, disco?: Disco | null}} o */
  constructor({ ahora, maximo = 24 * 1024 * 1024, disco = null }) {
    this.#ahora = ahora;
    this.maximo = maximo;
    this.#disco = disco;
  }

  get cuantos() {
    return this.#m.size;
  }
  get bytes() {
    let s = 0;
    for (const r of this.#m.values()) s += peso(r);
    return s;
  }
  /** @param {string} id */
  leer(id) {
    return this.#m.get(id);
  }
  todos() {
    return [...this.#m.values()];
  }
  /** @param {string} id */
  cerrado(id) {
    return this.#cerrados.has(id);
  }

  /** Edad total en segundos. No usa la hora del reloj: puede estar mal. @param {Registro} r */
  edad(r) {
    return r.edad + Math.max(0, this.#ahora() - r.llego) / 1000;
  }

  /**
   * Abre lugar para un mensaje nuevo.
   * @param {import('./mensaje.js').Sobre} s
   * @param {{edad: number, saltos: number, mio: boolean, base?: Uint8Array, detalle?: Uint8Array | null}} o
   * @returns {Registro | null} null si no se acepta
   */
  abrir(s, { edad, saltos, mio, base, detalle }) {
    if (this.#m.has(s.id) || this.#cerrados.has(s.id) || edad >= s.vida) return null;
    const suyos = this.todos().filter((r) => r.s.de === s.de && r.s.tipo === s.tipo && !r.mio);
    if (!mio && s.tipo !== TIPO.presencia && suyos.length >= CUPO[s.tipo]) {
      // Lleno: se va el más viejo de esa misma persona, nunca el de otra.
      this.cerrar(suyos.reduce((a, b) => (this.edad(a) > this.edad(b) ? a : b)).s.id);
    }
    /** @param {number} largo @param {Uint8Array | null | undefined} d @returns {Capa} */
    const capa = (largo, d) => ({
      datos: d ?? new Uint8Array(largo),
      tengo: d ? d.length : 0,
      lista: !!d || largo === 0,
    });
    const r = {
      s,
      edad,
      llego: this.#ahora(),
      saltos,
      mio,
      base: capa(s.largoBase, base),
      detalle: capa(s.largoDetalle, detalle),
    };
    this.#m.set(s.id, r);
    this.#recortar(s.id);
    this.anotar(r);
    return this.#m.has(s.id) ? r : null;
  }

  /** Guarda el avance en disco. @param {Registro} r */
  anotar(r) {
    this.#disco?.guardar(r.s.id, {
      cabecera: r.s.cabecera,
      firma: r.s.firma,
      edad: this.edad(r),
      pared: Date.now(),
      saltos: r.saltos,
      mio: r.mio,
      base: r.base.datos.slice(0, r.base.tengo),
      detalle: r.detalle.datos.slice(0, r.detalle.tengo),
      baseLista: r.base.lista,
      detalleLista: r.detalle.lista,
    });
  }

  /** Vuelve a poner un registro guardado antes de apagar. */
  restaurar(s, d) {
    // Si el reloj retrocedió o saltó de forma absurda, se ignora ese lapso.
    const lapso = (Date.now() - d.pared) / 1000,
      edad = d.edad + (lapso > 0 && lapso < 7 * 86400 ? lapso : 0);
    if (edad >= s.vida || this.#m.has(s.id)) return null;
    const capa = (largo, x, lista) => {
      const b = new Uint8Array(largo);
      b.set(x.subarray(0, largo));
      return { datos: b, tengo: Math.min(largo, x.length), lista };
    };
    const r = {
      s,
      edad,
      llego: this.#ahora(),
      saltos: d.saltos,
      mio: d.mio,
      base: capa(s.largoBase, d.base, d.baseLista),
      detalle: capa(s.largoDetalle, d.detalle, d.detalleLista),
    };
    this.#m.set(s.id, r);
    return r;
  }

  /** Borra un mensaje y recuerda que no hay que volver a aceptarlo. @param {string} id */
  cerrar(id) {
    this.#cerrados.set(id, this.#ahora());
    if (this.#cerrados.size > 5000)
      this.#cerrados.delete(/** @type {string} */ (this.#cerrados.keys().next().value));
    if (this.#m.delete(id)) this.#disco?.borrar(id);
  }

  /** Quita lo vencido. @returns {string[]} */
  limpiar() {
    const v = this.todos()
      .filter((r) => this.edad(r) >= r.s.vida)
      .map((r) => r.s.id);
    v.forEach((id) => this.cerrar(id));
    return v;
  }

  #recortar(nuevo) {
    if (this.bytes <= this.maximo) return;
    // Primero se va lo ajeno menos urgente y más viejo; lo propio, nunca.
    const valor = (r) => (r.s.tipo === TIPO.emergencia ? 2 : 1) - this.edad(r) / r.s.vida;
    const fila = this.todos()
      .filter((r) => !r.mio)
      .sort((a, b) => valor(a) - valor(b));
    for (const r of fila) {
      if (this.bytes <= this.maximo) return;
      this.cerrar(r.s.id);
      if (r.s.id === nuevo) return;
    }
  }
}

/** @param {Registro} r */
const peso = (r) => r.s.cabecera.length + r.s.firma.length + r.s.largoBase + r.s.largoDetalle;

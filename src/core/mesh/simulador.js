/**
 * Malla simulada: el mismo código de los teléfonos con un aire virtual. Sirve
 * para las pruebas y para el mapa del laboratorio.
 */

import { crearIdentidad } from '../crypto.js';
import { Nodo } from './nodo.js';

/**
 * @typedef {object} Telefono
 * @property {string} id
 * @property {number} x metros
 * @property {number} y metros
 * @property {boolean} encendido
 * @property {Nodo} nodo
 */

/** @typedef {{a: Telefono, b: Telefono, desde: number, cerrar: () => void, activo: boolean, bytes: number}} Union */

export class Simulador {
  /** @type {Telefono[]} */
  telefonos = [];
  /** @type {Union[]} */
  uniones = [];
  /** @type {{t: number, n: number, f: () => void}[]} */
  #agenda = [];
  #n = 0;
  #ultimaRevision = -Infinity;
  #ultimoTic = -Infinity;
  /** @type {Map<string, number>} */
  #cerca = new Map();
  ahora = 0;

  /** @param {{alcance?: number, velocidad?: number, latencia?: number, descubrir?: number}} [o] metros, bytes/s, ms, ms */
  constructor({ alcance = 30, velocidad = 20_000, latencia = 30, descubrir = 800 } = {}) {
    this.alcance = alcance;
    this.velocidad = velocidad;
    this.latencia = latencia;
    this.descubrir = descubrir;
  }

  /** @param {number} x @param {number} y @param {Partial<import('./mensaje.js').Perfil> & {identidad?: any, disco?: any, desfase?: number}} [o] */
  async agregar(
    x,
    y,
    { dibujo = 0, color = 0, nombre = '', identidad, disco = null, desfase = 0 } = {},
  ) {
    identidad ??= await crearIdentidad();
    const nodo = new Nodo({
      identidad,
      perfil: { dibujo, color, nombre },
      ahora: () => this.ahora + desfase,
      disco,
    });
    /** @type {Telefono} */
    const t = { id: identidad.id, x, y, encendido: true, nodo };
    this.telefonos.push(t);
    return t;
  }

  /** @param {Telefono} t @param {boolean} si */
  encender(t, si) {
    t.encendido = si;
    if (!si) t.nodo.apagar();
  }

  /** @param {Telefono} a @param {Telefono} b */
  alcanzan(a, b) {
    return a.encendido && b.encendido && Math.hypot(a.x - b.x, a.y - b.y) <= this.alcance;
  }

  #en(ms, f) {
    this.#agenda.push({ t: this.ahora + ms, n: this.#n++, f });
  }

  #revisar() {
    for (const u of [...this.uniones]) if (!this.alcanzan(u.a, u.b)) u.cerrar();
    for (let i = 0; i < this.telefonos.length; i++)
      for (let j = i + 1; j < this.telefonos.length; j++) {
        const a = this.telefonos[i],
          b = this.telefonos[j],
          k = `${a.id}${b.id}`;
        if (!this.alcanzan(a, b) || this.uniones.some((u) => u.a === a && u.b === b)) {
          this.#cerca.delete(k);
          continue;
        }
        const desde = this.#cerca.get(k) ?? this.ahora;
        this.#cerca.set(k, desde);
        if (this.ahora - desde >= this.descubrir) {
          this.#cerca.delete(k);
          this.#unir(a, b);
        }
      }
  }

  #unir(a, b) {
    /** @type {Union} */
    const u = { a, b, desde: this.ahora, activo: true, bytes: 0, cerrar: () => {} };
    const lado = (iniciado) => {
      /** @type {import('./nodo.js').Enlace & {otro: any}} */
      const e = {
        iniciado,
        pendiente: 0,
        alRecibir: null,
        alVaciar: null,
        alCerrar: null,
        otro: null,
        enviar: () => {},
        cerrar: () => u.cerrar(),
      };
      let libre = 0;
      e.enviar = (trama) => {
        if (!u.activo) return;
        const ini = Math.max(this.ahora, libre),
          dura = (trama.length / this.velocidad) * 1000;
        libre = ini + dura;
        e.pendiente += trama.length;
        u.bytes += trama.length;
        this.#en(libre - this.ahora, () => {
          e.pendiente -= trama.length;
          if (u.activo) e.alVaciar?.();
        });
        this.#en(libre - this.ahora + this.latencia, () => {
          if (u.activo) e.otro.alRecibir?.(trama);
        });
      };
      return e;
    };
    const ea = lado(true),
      eb = lado(false);
    ea.otro = eb;
    eb.otro = ea;
    u.cerrar = () => {
      if (!u.activo) return;
      u.activo = false;
      this.uniones.splice(this.uniones.indexOf(u), 1);
      ea.alCerrar?.();
      eb.alCerrar?.();
    };
    this.uniones.push(u);
    a.nodo.conectar(ea);
    b.nodo.conectar(eb);
  }

  async #quietos() {
    for (let i = 0; i < 2; i++) await Promise.all(this.telefonos.map((t) => t.nodo.quieto()));
  }

  /** Avanza el tiempo virtual. @param {number} ms @param {number} [paso] */
  async avanzar(ms, paso = 25) {
    const fin = this.ahora + ms;
    while (this.ahora < fin) {
      this.ahora = Math.min(fin, this.ahora + paso);
      if (this.ahora - this.#ultimaRevision >= 200) {
        this.#ultimaRevision = this.ahora;
        this.#revisar();
      }
      if (this.ahora - this.#ultimoTic >= 250) {
        this.#ultimoTic = this.ahora;
        for (const t of this.telefonos) if (t.encendido) t.nodo.tic();
      }
      const listos = this.#agenda
        .filter((e) => e.t <= this.ahora)
        .sort((a, b) => a.t - b.t || a.n - b.n);
      if (listos.length) {
        this.#agenda = this.#agenda.filter((e) => e.t > this.ahora);
        for (const e of listos) e.f();
      }
      await this.#quietos();
    }
  }

  /** Avanza hasta que se cumpla algo. @returns {Promise<number>} ms que tardó, o -1 @param {() => any} cond */
  async hasta(cond, maximo = 60_000) {
    const t0 = this.ahora;
    while (this.ahora - t0 < maximo) {
      if (cond()) return this.ahora - t0;
      await this.avanzar(50);
    }
    return cond() ? this.ahora - t0 : -1;
  }
}

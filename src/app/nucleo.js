/** Une la malla, el guardado y los enlaces. La interfaz solo habla con esto. */

import { crearIdentidad } from '../core/crypto.js';
import { Nodo } from '../core/mesh/nodo.js';
import { abrirRed, ahora, avisarVecinos } from './enlaces.js';
import { Guardado } from './guardado.js';

/**
 * @typedef {object} Mensaje
 * @property {string} id
 * @property {string} de
 * @property {string | null} para null en una emergencia
 * @property {boolean} mio
 * @property {boolean} emergencia
 * @property {Uint8Array} base
 * @property {Uint8Array | null} detalle
 * @property {number} fecha hora aproximada en que se envió
 * @property {boolean} visto
 * @property {Record<string, number>} estados quién lo recibió (1) o lo vio (2)
 */

const MAXIMO = 300;

export class Nucleo extends EventTarget {
  /** @type {Map<string, Mensaje>} */
  mensajes = new Map();
  estado = { bluetooth: true, permisos: true };
  // Los dos se asignan en abrir(), antes de que nadie más reciba el objeto.
  nodo = /** @type {Nodo} */ (/** @type {unknown} */ (null));
  #g = /** @type {Guardado} */ (/** @type {unknown} */ (null));
  nuevo = false;

  /** @param {string} nombre base de datos; permite dos teléfonos en una laptop */
  static async abrir(nombre) {
    const n = new Nucleo(),
      g = (n.#g = await Guardado.abrir(nombre));
    let identidad = await g.leer('yo', 'identidad'),
      perfil = await g.leer('yo', 'perfil');
    if (!identidad) {
      identidad = await crearIdentidad();
      await g.poner('yo', 'identidad', identidad);
    }
    if (!perfil) {
      n.nuevo = true;
      // Un dibujo y un color al azar bastan para empezar, sin escribir nada.
      const [a, b] = crypto.getRandomValues(new Uint8Array(2));
      perfil = { dibujo: a % 64, color: b % 8, nombre: '' };
      await g.poner('yo', 'perfil', perfil);
    }
    const avisa = (e) => console.warn('No se pudo guardar:', e);
    n.nodo = new Nodo({
      identidad,
      perfil,
      ahora,
      serie: (await g.leer('yo', 'serie')) ?? 0,
      disco: {
        guardar: (id, r) => void g.poner('malla', id, r).catch(avisa),
        borrar: (id) => void g.quitar('malla', id).catch(avisa),
      },
    });
    for (const m of await g.todos('mensajes')) n.mensajes.set(m.id, m);
    await n.nodo.restaurar(await g.todos('malla'));
    n.#oir();
    abrirRed(
      identidad.id,
      (e) => n.nodo.conectar(e),
      (e) => {
        n.estado = e;
        n.#avisar('red');
      },
      () => n.nodo.tic(),
    );
    void navigator.storage?.persist?.();
    return n;
  }

  #avisar(tipo, detail) {
    this.dispatchEvent(new CustomEvent(tipo, { detail }));
  }

  #oir() {
    const { nodo } = this;
    nodo.on('mensaje', (m) => {
      if (this.mensajes.has(m.id)) return;
      /** @type {Mensaje} */
      const x = {
        id: m.id,
        de: m.de,
        para: m.emergencia ? null : nodo.yo.id,
        mio: false,
        emergencia: m.emergencia,
        base: m.base,
        detalle: m.detalle,
        fecha: Date.now() - m.edad * 1000,
        visto: false,
        estados: {},
      };
      this.#poner(x);
      this.#avisar('mensaje', x);
    });
    nodo.on('detalle', ({ id, detalle }) => {
      const m = this.mensajes.get(id);
      if (m && !m.detalle) {
        m.detalle = detalle;
        this.#poner(m);
      }
    });
    nodo.on('estado', ({ id, quien, estado }) => {
      const m = this.mensajes.get(id);
      if (m?.mio) {
        m.estados[quien] = Math.max(m.estados[quien] ?? 0, estado);
        this.#poner(m);
      }
    });
    nodo.on('serie', (s) => void this.#g.poner('yo', 'serie', s));
    nodo.on('persona', () => this.#avisar('red'));
    nodo.on('vecinos', (ids) => {
      avisarVecinos(ids);
      this.#avisar('red');
    });
    nodo.on('llamada', (c) => this.#avisar('llamada', c));
    nodo.on('llamada-estado', (c) => this.#avisar('llamada-estado', c));
    nodo.on('medio', (c) => this.#avisar('medio', c));
  }

  /** @param {Mensaje} m */
  #poner(m) {
    this.mensajes.set(m.id, m);
    void this.#g
      .poner('mensajes', m.id, m)
      .catch((e) => console.warn('No se pudo guardar el mensaje:', e));
    if (this.mensajes.size > MAXIMO) {
      const viejo = this.lista()
        .filter((x) => x.visto || x.mio)
        .at(-1);
      if (viejo) this.borrar(viejo.id);
    }
    this.#avisar('mensajes');
  }

  /** @param {string | null | undefined} id */
  perfilDe(id) {
    return id ? this.nodo.personas.get(id)?.perfil : undefined;
  }

  /** Emergencias sin ver primero; después, lo más reciente. */
  lista() {
    const urgente = (m) => (m.emergencia && !m.mio && !m.visto ? 1 : 0);
    return [...this.mensajes.values()].sort((a, b) => urgente(b) - urgente(a) || b.fecha - a.fecha);
  }

  /** @param {string | null} para @param {{base: Uint8Array, detalle: Uint8Array | null}} m */
  async enviar(para, m) {
    const id = await this.nodo.enviarSena({ para, ...m });
    this.#poner({
      id,
      de: this.nodo.yo.id,
      para,
      mio: true,
      emergencia: !para,
      ...m,
      fecha: Date.now(),
      visto: true,
      estados: {},
    });
    return id;
  }

  /** @param {Mensaje} m */
  ver(m) {
    if (m.mio || m.visto) return;
    m.visto = true;
    this.#poner(m);
    this.nodo.marcarVisto(m.id, m.de);
  }

  /** @param {string} id */
  borrar(id) {
    this.mensajes.delete(id);
    void this.#g.quitar('mensajes', id);
    this.#avisar('mensajes');
  }

  /** @param {import('../core/mesh/mensaje.js').Perfil} p */
  async cambiarPerfil(p) {
    this.nuevo = false;
    await this.nodo.cambiarPerfil(p);
    await this.#g.poner('yo', 'perfil', p);
    this.#avisar('red');
  }
}

/**
 * Un teléfono dentro de la malla. Da igual si el enlace es Bluetooth, internet,
 * una pestaña del navegador o la simulación: solo recibe y entrega bytes. Entre
 * dos caminos a la misma persona prefiere el que no depende de internet.
 */

import { Escritura, Lectura, TramaInvalida, deHex, unir } from '../bytes.js';
import { LARGO_FIRMA, LARGO_PUBLICA, abrir, idDe, sellar } from '../crypto.js';
import { Almacen } from './almacen.js';
import { Llamadas } from './llamadas.js';
import {
  ACUSE,
  LARGO_CABECERA,
  TIPO,
  TODOS,
  capaValida,
  crearSobre,
  escribirAcuse,
  escribirPerfil,
  leerAcuse,
  leerCabecera,
  leerPerfil,
  sobreValido,
} from './mensaje.js';

/** @typedef {import('./almacen.js').Registro} Registro */
/** @typedef {import('./mensaje.js').Perfil} Perfil */

/**
 * Canal directo con otro teléfono. Entrega tramas completas y en orden.
 * @typedef {object} Enlace
 * @property {boolean} iniciado si este teléfono abrió la conexión
 * @property {number} pendiente bytes aceptados que todavía no salen
 * @property {(trama: Uint8Array) => void} enviar
 * @property {() => void} cerrar
 * @property {((trama: Uint8Array) => void) | null} alRecibir
 * @property {(() => void) | null} alVaciar
 * @property {(() => void) | null} alCerrar
 * @property {'cerca' | 'internet'} [medio] por defecto, cerca
 * @property {number} [ventana] bytes que puede haber en camino
 * @property {(id: string) => void} [alIdentificar] se supo quién está del otro lado
 */

/**
 * @typedef {object} Persona
 * @property {string} id
 * @property {Uint8Array} publica
 * @property {Perfil} perfil
 * @property {number} serie
 * @property {number} vista último momento en que se supo de ella (reloj propio)
 */

const T = /** @type {const} */ ({
  hola: 1,
  tengo: 2,
  quiero: 3,
  sobre: 4,
  dato: 5,
  pulso: 6,
  ruta: 7,
});
const NADA = 0xffffff;

/** Lo que se envía de una vez: poco, para que una llamada no espere detrás de un mensaje. */
const TROZO = 480;
/** Bytes que puede haber esperando en el enlace. */
const VENTANA = 2400;
const SIN_DATOS_MS = 15_000;
/** Cada cuánto se da señal de vida y cuándo se da por perdido al vecino. Por internet se
 * habla menos: el relevo avisa si el otro se va, y cada envío gasta batería. */
const LATIDO = /** @type {const} */ ({
  cerca: { pulso: 5_000, mudo: 20_000 },
  internet: { pulso: 25_000, mudo: 70_000 },
});
const PRESENCIA_MS = 2 * 3600_000;
const FALTAS_MAX = 12;

/** Orden de salida: lo de menor número va primero. */
const COLA = /** @type {const} */ ({
  control: 0,
  vivo: 1,
  emergenciaBase: 2,
  emergenciaDetalle: 3,
  base: 4,
  detalle: 5,
});

/**
 * @typedef {object} Vecino
 * @property {Enlace} enlace
 * @property {string | null} id
 * @property {Map<string, number>} tiene capas completas que anunció
 * @property {any[][]} colas
 * @property {Promise<void>} cadena
 * @property {number} oido
 * @property {number} dijo
 * @property {number} ultimoDato
 * @property {number} faltas
 * @property {boolean} cerrado
 */

/** @param {Vecino} v */
const medio = (v) => v.enlace.medio ?? 'cerca';

export class Nodo {
  /** @type {Set<Vecino>} */
  #vecinos = new Set();
  /** @type {Map<string, Persona>} */
  personas = new Map();
  /** Descargas en curso: de quién se recibe cada mensaje y qué capas faltan. @type {Map<string, {v: Vecino, t: number, capas: number}>} */
  #pedidos = new Map();
  /** @type {Map<string, Map<string, number>>} */
  #acuses = new Map();
  /** @type {Map<string, {id: string, estado: number}[]>} */
  #porAcusar = new Map();
  #oyentes = /** @type {Map<string, Set<(d: any) => void>>} */ (new Map());
  #presencia = { id: '', t: -Infinity };
  #serie;
  #trabajo = Promise.resolve();
  #ahora;
  trafico = { enviados: 0, recibidos: 0, relevados: 0 };

  /**
   * @param {{identidad: import('../crypto.js').Identidad, perfil: Perfil, ahora?: () => number, disco?: import('./almacen.js').Disco | null, serie?: number, maximo?: number}} o
   */
  constructor({
    identidad,
    perfil,
    ahora = () => performance.now(),
    disco = null,
    serie = 0,
    maximo,
  }) {
    this.yo = identidad;
    this.perfil = perfil;
    this.#ahora = ahora;
    this.#serie = serie;
    this.almacen = new Almacen({ ahora, disco, maximo });
    this.llamadas = new Llamadas({
      yo: identidad,
      ahora,
      persona: (id) => this.personas.get(id),
      enviar: (id, carga, vivo) => this.#enviarRuta(id, carga, vivo),
      vecinos: () => this.vecinos,
      avisar: (e, d) => this.#avisar(e, d),
    });
  }

  /* ---------- eventos ---------- */

  /**
   * Eventos: persona, mensaje, detalle, estado, vecinos, relevo, llamada,
   * llamada-estado, medio.
   * @param {string} e @param {(d: any) => void} f @returns {() => void} para dejar de oír
   */
  on(e, f) {
    let s = this.#oyentes.get(e);
    if (!s) this.#oyentes.set(e, (s = new Set()));
    s.add(f);
    return () => s.delete(f);
  }

  #avisar(e, d) {
    for (const f of this.#oyentes.get(e) ?? []) {
      try {
        f(d);
      } catch (x) {
        console.error(`Error al atender «${e}»:`, x);
      }
    }
  }

  /* ---------- enlaces ---------- */

  /** Identificadores de los teléfonos conectados ahora mismo. */
  get vecinos() {
    return [...new Set([...this.#vecinos].map((v) => v.id).filter((x) => x !== null))];
  }

  /** Con quién hay enlace directo sin internet. */
  get cercanos() {
    return this.vecinos.filter((id) => this.medioDe(id) === 'cerca');
  }

  /** Cómo se llega ahora a esa persona. @param {string} id @returns {'cerca' | 'internet' | null} */
  medioDe(id) {
    const v = [...this.#vecinos].find((w) => w.id === id);
    return v ? medio(v) : null;
  }

  /**
   * Personas sin enlace: primero a quienes se les debe un mensaje, después las preferidas.
   * @param {number} max @param {Set<string>} [preferidas]
   */
  lejanas(max, preferidas = new Set()) {
    const con = new Set(this.vecinos),
      debe = new Set(
        this.almacen
          .todos()
          .filter((r) => r.s.de === this.yo.id)
          .map((r) => r.s.para),
      ),
      orden = (id) => (debe.has(id) ? 2 : 0) + (preferidas.has(id) ? 1 : 0);
    return [...this.personas.values()]
      .filter((p) => !con.has(p.id) && p.id !== this.yo.id)
      .sort((a, b) => orden(b.id) - orden(a.id) || b.vista - a.vista)
      .slice(0, max);
  }

  /** @param {Enlace} enlace */
  conectar(enlace) {
    const t = this.#ahora();
    /** @type {Vecino} */
    const v = {
      enlace,
      id: null,
      tiene: new Map(),
      colas: [[], [], [], [], [], []],
      cadena: Promise.resolve(),
      oido: t,
      dijo: t,
      ultimoDato: t,
      faltas: 0,
      cerrado: false,
    };
    this.#vecinos.add(v);
    enlace.alRecibir = (trama) => {
      v.oido = this.#ahora();
      this.trafico.recibidos += trama.length;
      v.cadena = v.cadena
        .then(() => (v.cerrado ? undefined : this.#procesar(v, trama)))
        .catch((e) => this.#falta(v, e));
    };
    enlace.alVaciar = () => this.#bombear(v);
    enlace.alCerrar = () => this.#perdido(v);
    this.#poner(
      v,
      COLA.control,
      new Escritura()
        .u8(T.hola)
        .u8(1)
        .crudo(this.yo.publica)
        .bloque(escribirPerfil(this.perfil, this.#serie))
        .fin(),
    );
  }

  /** Un vecino que manda basura se tolera un poco y después se desconecta. */
  #falta(v, e) {
    if (!(e instanceof TramaInvalida)) console.warn('Malla:', e);
    if (++v.faltas > FALTAS_MAX) v.enlace.cerrar();
  }

  #perdido(v) {
    if (v.cerrado) return;
    v.cerrado = true;
    this.#vecinos.delete(v);
    for (const [id, p] of this.#pedidos)
      if (p.v === v) {
        this.#pedidos.delete(id);
        const r = this.almacen.leer(id);
        if (r) this.almacen.anotar(r);
      }
    for (const w of this.#vecinos) this.#pedirFaltantes(w);
    this.#avisar('vecinos', this.vecinos);
  }

  #poner(v, cola, x) {
    v.colas[cola].push(x);
    this.#bombear(v);
  }

  #bombear(v) {
    while (!v.cerrado && v.enlace.pendiente < (v.enlace.ventana ?? VENTANA)) {
      const cola = v.colas.find((c) => c.length);
      if (!cola) return;
      const x = cola[0];
      let trama;
      if (x instanceof Uint8Array) {
        cola.shift();
        trama = x;
      } else {
        const r = this.almacen.leer(x.id),
          capa = r && (x.capa === 1 ? r.base : r.detalle);
        if (!capa || !capa.lista || x.desde >= capa.datos.length) {
          cola.shift();
          continue;
        }
        const fin = Math.min(capa.datos.length, x.desde + TROZO);
        trama = new Escritura()
          .u8(T.dato)
          .hex(x.id)
          .u8(x.capa)
          .u24(x.desde)
          .crudo(capa.datos.subarray(x.desde, fin))
          .fin();
        x.desde = fin;
        if (fin === capa.datos.length) cola.shift();
        if (r.s.de !== this.yo.id) this.trafico.relevados += trama.length;
      }
      v.dijo = this.#ahora();
      this.trafico.enviados += trama.length;
      v.enlace.enviar(trama);
    }
  }

  /* ---------- recepción ---------- */

  /** @param {Vecino} v @param {Uint8Array} trama */
  async #procesar(v, trama) {
    const l = new Lectura(trama),
      t = l.u8();
    if (t === T.pulso) return;
    if (t === T.hola) return this.#hola(v, l);
    if (!v.id) throw new TramaInvalida('Falta el saludo');
    if (t === T.tengo) {
      for (let n = l.u8(); n > 0; n--) {
        const id = l.hex(8);
        v.tiene.set(id, (v.tiene.get(id) ?? 0) | l.u8());
      }
      // Un vecino no puede hacer crecer esta lista sin fin.
      while (v.tiene.size > 4000)
        v.tiene.delete(/** @type {string} */ (v.tiene.keys().next().value));
      this.#pedirFaltantes(v);
    } else if (t === T.quiero) this.#servir(v, l);
    else if (t === T.sobre) await this.#recibirSobre(v, l);
    else if (t === T.dato) await this.#recibirDato(v, l);
    else if (t === T.ruta) await this.llamadas.recibir(v.id, l.resto());
    else throw new TramaInvalida('Tipo de trama desconocido');
  }

  async #hola(v, l) {
    if (l.u8() !== 1) {
      v.enlace.cerrar();
      return;
    }
    const publica = l.crudo(LARGO_PUBLICA),
      { serie, perfil } = leerPerfil(l.bloque(80)),
      id = await idDe(publica);
    if (id === this.yo.id) {
      v.enlace.cerrar();
      return;
    }
    v.enlace.alIdentificar?.(id);
    if (v.cerrado) return;
    // Si los dos se conectaron a la vez, ambos conservan el mismo enlace; y si
    // uno de los caminos es por internet, se quedan con el otro.
    const otro = [...this.#vecinos].find((w) => w !== v && w.id === id);
    if (otro) {
      const bueno = (w) =>
        medio(v) === medio(otro) ? w.enlace.iniciado === this.yo.id < id : medio(w) === 'cerca';
      if (bueno(otro)) {
        v.enlace.cerrar();
        this.#perdido(v);
        return;
      }
      otro.enlace.cerrar();
      this.#perdido(otro);
    }
    v.id = id;
    this.#conocer(id, publica, perfil, serie);
    const xs = this.almacen
      .todos()
      .filter((r) => this.#anunciable(r))
      .sort((a, b) => a.s.tipo - b.s.tipo);
    for (let i = 0; i < xs.length; i += 40) this.#tengo(v, xs.slice(i, i + 40));
    this.#avisar('vecinos', this.vecinos);
  }

  #conocer(id, publica, perfil, serie) {
    const p = this.personas.get(id);
    if (p && p.serie > serie) {
      p.vista = this.#ahora();
      return;
    }
    const n = { id, publica, perfil, serie, vista: this.#ahora() };
    this.personas.set(id, n);
    this.#avisar('persona', n);
  }

  /** @param {Registro} r */
  #capas(r) {
    return (r.base.lista ? 1 : 0) | (r.base.lista && r.detalle.lista ? 2 : 0);
  }

  /** Lo que es solo para mí no se vuelve a repartir. @param {Registro} r */
  #anunciable(r) {
    return r.base.lista && r.s.para !== this.yo.id;
  }

  #tengo(v, xs) {
    const e = new Escritura().u8(T.tengo).u8(xs.length);
    for (const r of xs) e.hex(r.s.id).u8(this.#capas(r));
    this.#poner(v, COLA.control, e.fin());
  }

  #anunciar(r) {
    if (!this.#anunciable(r)) return;
    const c = this.#capas(r);
    for (const v of this.#vecinos)
      if (v.id && ((v.tiene.get(r.s.id) ?? 0) & c) !== c) this.#tengo(v, [r]);
  }

  #pedirFaltantes(v) {
    if (v.cerrado || !v.id) return;
    for (const [id, capas] of v.tiene) {
      if (this.almacen.cerrado(id)) {
        v.tiene.delete(id);
        continue;
      }
      if (this.#pedidos.has(id)) continue;
      const r = this.almacen.leer(id);
      const b = capas & 1 && !r?.base.lista,
        d = capas & 2 && !r?.detalle.lista;
      if (!b && !d) continue;
      this.#pedidos.set(id, { v, t: this.#ahora(), capas: (b ? 1 : 0) | (d ? 2 : 0) });
      this.#poner(
        v,
        COLA.control,
        new Escritura()
          .u8(T.quiero)
          .hex(id)
          .u8(r ? 0 : 1)
          .u24(b ? (r?.base.tengo ?? 0) : NADA)
          .u24(d ? (r?.detalle.tengo ?? 0) : NADA)
          .fin(),
      );
    }
  }

  #servir(v, l) {
    const id = l.hex(8),
      conSobre = l.u8(),
      base = l.u24(),
      detalle = l.u24(),
      r = this.almacen.leer(id);
    if (!r || !r.base.lista) return;
    if (conSobre)
      this.#poner(
        v,
        COLA.control,
        new Escritura()
          .u8(T.sobre)
          .u32(Math.floor(this.almacen.edad(r)))
          .u8(r.saltos)
          .crudo(r.s.cabecera)
          .crudo(r.s.firma)
          .fin(),
      );
    const e = r.s.tipo === TIPO.emergencia,
      corto = r.s.tipo === TIPO.acuse || r.s.tipo === TIPO.presencia;
    for (const [desde, capa, cola] of [
      [base, 1, corto || e ? COLA.emergenciaBase : COLA.base],
      [detalle, 2, e ? COLA.emergenciaDetalle : COLA.detalle],
    ]) {
      if (desde === NADA) continue;
      const q = v.colas[cola],
        ya = q.find((x) => x.id === id && x.capa === capa);
      if (ya) ya.desde = desde;
      else q.push({ id, capa, desde });
    }
    this.#bombear(v);
  }

  async #recibirSobre(v, l) {
    const edad = l.u32(),
      saltos = l.u8(),
      s = await leerCabecera(l.crudo(LARGO_CABECERA), l.crudo(LARGO_FIRMA));
    v.ultimoDato = this.#ahora();
    // Solo se acepta lo que se pidió, a quien se le pidió, y con firma válida.
    if (this.#pedidos.get(s.id)?.v !== v) return;
    if (s.de === this.yo.id || !(await sobreValido(s))) {
      this.#pedidos.delete(s.id);
      this.almacen.cerrar(s.id);
      if (s.de !== this.yo.id) throw new TramaInvalida('Firma no válida');
      return;
    }
    const entregado = s.tipo === TIPO.privado && this.#acuses.get(s.id)?.has(s.para);
    const r =
      !entregado &&
      this.almacen.abrir(s, {
        edad,
        saltos: Math.min(255, saltos + 1),
        mio: s.para === this.yo.id,
      });
    if (!r) {
      this.#pedidos.delete(s.id);
      if (edad >= s.vida || entregado) this.almacen.cerrar(s.id);
    }
  }

  async #recibirDato(v, l) {
    const id = l.hex(8),
      n = l.u8(),
      desde = l.u24(),
      datos = l.resto(),
      r = this.almacen.leer(id);
    v.ultimoDato = this.#ahora();
    if (!r || (n !== 1 && n !== 2) || this.#pedidos.get(id)?.v !== v) return;
    const capa = n === 1 ? r.base : r.detalle;
    if (capa.lista || desde !== capa.tengo || desde + datos.length > capa.datos.length) return;
    capa.datos.set(datos, desde);
    capa.tengo += datos.length;
    if (capa.tengo < capa.datos.length) {
      if (capa.tengo % 2048 < datos.length) this.almacen.anotar(r);
      return;
    }
    if (!(await capaValida(r.s, n, capa.datos))) {
      capa.tengo = 0;
      v.tiene.delete(id);
      this.#pedidos.delete(id);
      for (const w of this.#vecinos) this.#pedirFaltantes(w);
      throw new TramaInvalida('Contenido alterado');
    }
    capa.lista = true;
    this.almacen.anotar(r);
    const p = this.#pedidos.get(id);
    if (p && !(p.capas &= ~n)) this.#pedidos.delete(id);
    this.#anunciar(r);
    if (n === 1) await this.#entregar(r);
    else await this.#entregarDetalle(r);
    // Si el vecino consiguió otra capa mientras tanto, se pide ahora.
    this.#pedirFaltantes(v);
  }

  /* ---------- entrega ---------- */

  /** @param {Registro} r */
  async #entregar(r) {
    const { s } = r;
    if (s.tipo === TIPO.presencia) {
      const { serie, perfil } = leerPerfil(r.base.datos),
        p = this.personas.get(s.de);
      for (const o of this.almacen.todos())
        if (o !== r && o.s.tipo === TIPO.presencia && o.s.de === s.de)
          this.almacen.cerrar(p && p.serie > serie ? s.id : o.s.id);
      this.#conocer(s.de, s.publica, perfil, serie);
    } else if (s.tipo === TIPO.acuse) this.#aplicarAcuse(r);
    else if (s.tipo === TIPO.emergencia || s.para === this.yo.id) {
      const base = await this.#abrirCapa(r, 1);
      if (!base) return;
      // Quien escribe puede no estar cerca: su clave viene en el propio mensaje.
      if (!this.personas.has(s.de))
        this.#conocer(s.de, s.publica, { dibujo: 0, color: 0, nombre: '' }, -1);
      this.#avisar('mensaje', {
        id: s.id,
        de: s.de,
        emergencia: s.tipo === TIPO.emergencia,
        base,
        detalle: r.detalle.lista && s.largoDetalle ? await this.#abrirCapa(r, 2) : null,
        edad: this.almacen.edad(r),
        saltos: r.saltos,
      });
      if (s.tipo === TIPO.privado) this.#acusar(s.de, s.id, ACUSE.llego);
    } else this.#avisar('relevo', { id: s.id, tipo: s.tipo });
  }

  async #entregarDetalle(r) {
    if (r.s.tipo !== TIPO.emergencia && r.s.para !== this.yo.id) return;
    const detalle = await this.#abrirCapa(r, 2);
    if (detalle) this.#avisar('detalle', { id: r.s.id, detalle });
  }

  /** @param {Registro} r @param {1 | 2} n @returns {Promise<Uint8Array | null>} */
  async #abrirCapa(r, n) {
    const datos = (n === 1 ? r.base : r.detalle).datos;
    if (r.s.tipo === TIPO.emergencia) return datos;
    try {
      return await (
        await abrir(this.yo, r.base.datos, atado(r.s.de, r.s.para))
      )(n - 1, datos);
    } catch {
      return null;
    }
  }

  #acusar(para, id, estado) {
    const xs = this.#porAcusar.get(para) ?? [];
    xs.push({ id, estado });
    this.#porAcusar.set(para, xs);
  }

  #aplicarAcuse(r) {
    for (const { id, estado } of leerAcuse(r.base.datos)) {
      let q = this.#acuses.get(id);
      if (!q) this.#acuses.set(id, (q = new Map()));
      if ((q.get(r.s.de) ?? 0) >= estado) continue;
      q.set(r.s.de, estado);
      if (this.#acuses.size > 5000)
        this.#acuses.delete(/** @type {string} */ (this.#acuses.keys().next().value));
      if (r.s.para === this.yo.id) this.#avisar('estado', { id, quien: r.s.de, estado });
      // Llegó a su destino: ya nadie necesita cargar esa copia.
      const m = this.almacen.leer(id);
      if (m && m.s.tipo === TIPO.privado && m.s.para === r.s.de) this.almacen.cerrar(id);
    }
  }

  /* ---------- envío ---------- */

  async #publicar(m) {
    const s = await crearSobre(this.yo, m);
    const r = this.almacen.abrir(s, {
      edad: 0,
      saltos: 0,
      mio: true,
      base: m.base,
      detalle: m.detalle ?? new Uint8Array(0),
    });
    if (r) this.#anunciar(r);
    return s.id;
  }

  /**
   * Envía una seña. Sin destinatario es una emergencia para todo el mundo.
   * @param {{para?: string | null, base: Uint8Array, detalle?: Uint8Array | null}} m
   * @returns {Promise<string>} identificador para seguir su estado
   */
  async enviarSena({ para = null, base, detalle = null }) {
    if (!para) return this.#publicar({ tipo: TIPO.emergencia, base, detalle });
    const p = this.personas.get(para);
    if (!p) throw new Error('No se conoce a esa persona');
    const [b, d] = await sellar(
      p.publica,
      detalle ? [base, detalle] : [base],
      atado(this.yo.id, para),
    );
    return this.#publicar({ tipo: TIPO.privado, para, base: b, detalle: d ?? null });
  }

  /** Avisa a quien lo envió que alguien vio el mensaje. @param {string} id @param {string} de */
  marcarVisto(id, de) {
    this.#acusar(de, id, ACUSE.visto);
  }

  /** @param {Perfil} perfil */
  async cambiarPerfil(perfil) {
    this.perfil = perfil;
    this.#presencia.t = -Infinity;
  }

  get serie() {
    return this.#serie;
  }

  #enviarRuta(id, carga, vivo) {
    const v = [...this.#vecinos].find((w) => w.id === id);
    if (!v) return false;
    const cola = v.colas[vivo ? COLA.vivo : COLA.control];
    // En vivo, lo viejo ya no sirve: mejor saltarse un paquete que atrasarse.
    if (vivo) while (cola.length >= 4) cola.shift();
    this.#poner(v, vivo ? COLA.vivo : COLA.control, unir(Uint8Array.of(T.ruta), carga));
    return true;
  }

  /* ---------- mantenimiento ---------- */

  /** Hay que llamarlo unas cuatro veces por segundo. */
  tic() {
    const t = this.#ahora();
    for (const v of [...this.#vecinos]) {
      const { pulso, mudo } = LATIDO[medio(v)];
      if (t - v.oido > mudo) {
        v.enlace.cerrar();
        this.#perdido(v);
      } else if (t - v.dijo > pulso) this.#poner(v, COLA.control, Uint8Array.of(T.pulso));
    }
    let atascado = false;
    for (const [id, p] of this.#pedidos)
      if (t - Math.max(p.t, p.v.ultimoDato) > SIN_DATOS_MS) {
        this.#pedidos.delete(id);
        atascado = true;
      }
    if (atascado) for (const v of this.#vecinos) this.#pedirFaltantes(v);
    this.almacen.limpiar();
    this.llamadas.tic();
    this.#trabajo = this.#trabajo
      .then(() => this.#pendientes(t))
      .catch((e) => console.error('Malla:', e));
  }

  async #pendientes(t) {
    for (const [para, xs] of [...this.#porAcusar]) {
      this.#porAcusar.delete(para);
      for (let i = 0; i < xs.length; i += 40)
        await this.#publicar({ tipo: TIPO.acuse, para, base: escribirAcuse(xs.slice(i, i + 40)) });
    }
    if (t - this.#presencia.t > PRESENCIA_MS) {
      this.#presencia.t = t;
      const vieja = this.#presencia.id;
      this.#serie++;
      this.#presencia.id = await this.#publicar({
        tipo: TIPO.presencia,
        base: escribirPerfil(this.perfil, this.#serie),
      });
      if (vieja) this.almacen.cerrar(vieja);
      this.#avisar('serie', this.#serie);
    }
  }

  /** Espera a que se procese todo lo recibido hasta ahora (para pruebas y simulación). */
  async quieto() {
    await this.#trabajo;
    await Promise.all([...this.#vecinos].map((v) => v.cadena));
    await this.llamadas.quieto();
  }

  /** Vuelve a cargar a alguien que ya se conocía. @param {Persona} p */
  recordar(p) {
    if (p.id !== this.yo.id && !this.personas.has(p.id)) this.personas.set(p.id, p);
  }

  /** Vuelve a cargar lo guardado antes de apagar. @param {any[]} guardados */
  async restaurar(guardados) {
    for (const d of guardados) {
      try {
        const s = await leerCabecera(d.cabecera, d.firma),
          r = this.almacen.restaurar(s, d);
        if (!r) continue;
        if (s.tipo === TIPO.presencia) {
          if (s.de === this.yo.id) {
            this.almacen.cerrar(s.id);
            continue;
          }
          if (r.base.lista) {
            const { serie, perfil } = leerPerfil(r.base.datos);
            this.#conocer(s.de, s.publica, perfil, serie);
          }
        } else if (s.tipo === TIPO.acuse && r.base.lista) this.#aplicarAcuse(r);
      } catch {
        /* un registro dañado no impide abrir los demás */
      }
    }
  }

  /** Cierra todos los enlaces. */
  apagar() {
    for (const v of [...this.#vecinos]) {
      v.enlace.cerrar();
      this.#perdido(v);
    }
  }
}

const atado = (de, para) => unir(deHex(de), deHex(para));
export { TODOS };

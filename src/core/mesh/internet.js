/**
 * Enlaces por internet para la misma malla. Dos personas que ya se conocen
 * calculan por su cuenta una ficha igual, la presentan en un relevo y hablan
 * por ahí con un cifrado que el relevo no puede abrir. Quienes nunca se han
 * visto usan un código de seis dibujos.
 */

import { Escritura, Lectura, TramaInvalida, aHex, unir } from '../bytes.js';
import { DIBUJOS, citaCon, citaDeCodigo, claveEfimera, sesionDeCita } from '../crypto.js';
import { LARGO_FICHA, TRAMA, VERSION_RELE } from '../rele.js';

/** @typedef {import('./nodo.js').Enlace} Enlace */

/**
 * Conexión con el relevo. Entrega tramas completas y en orden.
 * @typedef {object} Cable
 * @property {(b: Uint8Array) => void} enviar
 * @property {() => void} cerrar
 * @property {((b: Uint8Array) => void) | null} alRecibir
 * @property {(() => void) | null} alCerrar
 */

/**
 * @typedef {object} Cita
 * @property {string} clave la ficha en hexadecimal
 * @property {Uint8Array} ficha
 * @property {Uint8Array} base secreto del que salen las claves
 * @property {0 | 1} lado
 * @property {string | null} con a quién se espera; null en una invitación
 * @property {number} vence
 * @property {Canal | null} canal
 * @property {number[]} [codigo]
 */

/**
 * @typedef {object} Canal
 * @property {number} n número que le dio el relevo
 * @property {Cita} cita
 * @property {Enlace} enlace
 * @property {{privada: CryptoKey, publica: Uint8Array} | null} mia
 * @property {Awaited<ReturnType<typeof sesionDeCita>> | null} s
 * @property {number} enviados bytes entregados al enlace
 * @property {number} recibidos
 * @property {number} avisados bytes recibidos que ya se confirmaron
 * @property {number} nIda
 * @property {number} nVuelta
 * @property {Promise<void>} ida
 * @property {Promise<void>} vuelta
 * @property {boolean} cerrado
 */

/** @typedef {'apagado' | 'sin-servicio' | 'buscando' | 'conectado'} EstadoInternet */

const DENTRO = /** @type {const} */ ({ trama: 0, recibi: 1 });
/** Personas con las que se espera a la vez. */
const MAX_CITAS = 32;
/** Bytes en camino por enlace: más que en Bluetooth, porque la ida y vuelta tarda más. */
const VENTANA = 8192;
const CONFIRMAR_CADA = 1024;
const PULSO_MS = 20_000;
const MUDO_MS = 45_000;
const REVISAR_MS = 1000;
/** Tras cortar con alguien se espera un poco antes de volver a intentarlo. */
const PAUSA_MS = 5000;
const REINTENTO_MAX_MS = 60_000;
/** Un relevo gratuito dormido tarda un minuto en despertar: al principio se insiste más seguido. */
const REINTENTO_PRONTO_MS = 10_000;
const INTENTOS_PRONTO = 12;
export const INVITACION_MS = 10 * 60_000;
export const LARGO_CODIGO = 6;

export class Internet {
  #o;
  /** @type {Cable | null} */
  #cable = null;
  #listo = false;
  #activo = false;
  #pausado = false;
  /** Citas presentadas o por presentar. @type {Map<string, Cita>} */
  #citas = new Map();
  /** @type {Map<number, Canal>} */
  #canales = new Map();
  /** Fichas ya calculadas por persona. @type {Map<string, {ficha: Uint8Array, base: Uint8Array}>} */
  #calculadas = new Map();
  /** Cuándo se puede volver a intentar con alguien. @type {Map<string, number>} */
  #castigo = new Map();
  /** @type {Cita | null} */
  #invitacion = null;
  #oido = 0;
  #dijo = 0;
  #revisado = -Infinity;
  #reintento = -Infinity;
  #fallos = 0;
  #trabajo = Promise.resolve();
  /** @type {EstadoInternet} */
  #dicho = 'apagado';

  /**
   * @param {object} o
   * @param {import('../crypto.js').Identidad} o.yo
   * @param {(() => Cable) | null} o.abrir abre una conexión con el relevo; null si no hay relevo
   * @param {(e: Enlace) => void} o.alConectar
   * @param {(max: number) => {id: string, publica: Uint8Array}[]} o.lejanas personas sin enlace, por orden de urgencia
   * @param {() => number} o.ahora
   * @param {(e: EstadoInternet) => void} [o.alCambiar]
   * @param {(id: string) => void} [o.alUnirse] alguien entró con la invitación
   */
  constructor(o) {
    this.#o = o;
  }

  /** @returns {EstadoInternet} */
  get estado() {
    if (!this.#o.abrir) return 'sin-servicio';
    if (!this.#activo || this.#pausado) return 'apagado';
    return this.#listo ? 'conectado' : 'buscando';
  }

  #contar() {
    const e = this.estado;
    if (e === this.#dicho) return;
    this.#dicho = e;
    this.#o.alCambiar?.(e);
  }

  /** @param {boolean} si */
  encender(si) {
    this.#activo = si;
    this.#aplicar();
  }

  /** Detiene todo sin cambiar lo que la persona eligió. @param {boolean} si */
  pausar(si) {
    this.#pausado = si;
    this.#aplicar();
  }

  #aplicar() {
    if (this.estado === 'apagado') this.#soltar();
    else this.yaMismo();
    this.#contar();
  }

  /** Volvió la señal: no hay que esperar al siguiente intento. */
  yaMismo() {
    this.#reintento = -Infinity;
    this.#fallos = 0;
    this.tic();
  }

  /* ---------- conexión con el relevo ---------- */

  /** Hay que llamarlo varias veces por segundo. */
  tic() {
    const { abrir, ahora } = this.#o,
      t = ahora();
    if (!abrir || !this.#activo || this.#pausado) return;
    if (!this.#cable) {
      if (t < this.#reintento) return;
      this.#conectar(abrir, t);
      return;
    }
    if (t - this.#oido > MUDO_MS) {
      this.#caer(this.#cable);
      return;
    }
    if (!this.#listo) return;
    if (t - this.#dijo > PULSO_MS) this.#decir(Uint8Array.of(TRAMA.pulso));
    for (const c of this.#canales.values()) if (c.recibidos > c.avisados) this.#confirmar(c);
    const i = this.#invitacion;
    if (i && !i.canal && t > i.vence) this.cancelarInvitacion();
    if (t - this.#revisado >= REVISAR_MS) {
      this.#revisado = t;
      this.#trabajo = this.#trabajo
        .then(() => this.#revisar())
        .catch((e) => console.warn('Internet:', e));
    }
  }

  #conectar(abrir, t) {
    this.#oido = this.#dijo = t;
    // Se cuenta como fallo hasta que el relevo salude.
    const tope = this.#fallos < INTENTOS_PRONTO ? REINTENTO_PRONTO_MS : REINTENTO_MAX_MS,
      espera = Math.min(tope, 1000 * 2 ** this.#fallos++);
    this.#reintento = t + espera * (0.75 + Math.random() * 0.5);
    let cable;
    try {
      cable = abrir();
    } catch (e) {
      console.warn('Internet:', e);
      return;
    }
    this.#cable = cable;
    cable.alRecibir = (b) => {
      if (this.#cable !== cable) return;
      this.#oido = this.#o.ahora();
      try {
        this.#recibir(b);
      } catch {
        // Lo que contesta no es un relevo, o no habla esta versión.
        this.#caer(cable);
      }
    };
    cable.alCerrar = () => this.#caer(cable);
  }

  #caer(cable) {
    if (this.#cable !== cable) return;
    this.#cable = null;
    this.#listo = false;
    cable.cerrar();
    for (const c of [...this.#canales.values()]) this.#cerrarCanal(c);
    // Al volver se presentan de nuevo; de las invitaciones, solo la que siga abierta.
    this.#citas.clear();
    this.#contar();
  }

  #soltar() {
    // Primero se despide: hay alojamientos que tardan diez segundos en notar un cierre.
    for (const c of [...this.#citas.values()]) this.#retirar(c);
    if (this.#cable) this.#caer(this.#cable);
  }

  /** @param {Uint8Array} b */
  #decir(b) {
    this.#dijo = this.#o.ahora();
    this.#cable?.enviar(b);
  }

  /** @param {Uint8Array} b */
  #recibir(b) {
    const l = new Lectura(b),
      tipo = l.u8();
    if (tipo === TRAMA.hola) {
      if (l.u8() !== VERSION_RELE) throw new TramaInvalida('Otra versión de relevo');
      this.#listo = true;
      this.#fallos = 0;
      this.#revisado = -Infinity;
      if (this.#invitacion) this.#presentar(this.#invitacion);
      this.#contar();
    } else if (!this.#listo) throw new TramaInvalida('Falta el saludo del relevo');
    else if (tipo === TRAMA.abre) {
      const c = this.#citas.get(aHex(l.crudo(LARGO_FICHA))),
        n = l.u16();
      if (c && !c.canal) this.#abrirCanal(c, n);
    } else if (tipo === TRAMA.dato) {
      const c = this.#canales.get(l.u16());
      if (c) this.#llego(c, l.resto());
    } else if (tipo === TRAMA.cierra) {
      const c = this.#canales.get(l.u16());
      if (c) this.#cerrarCanal(c);
    }
  }

  /* ---------- citas ---------- */

  async #revisar() {
    const { yo, lejanas, ahora } = this.#o,
      xs = lejanas(MAX_CITAS),
      quiero = new Set(xs.map((p) => p.id));
    for (const c of [...this.#citas.values()])
      if (c.con && !c.canal && !quiero.has(c.con)) this.#retirar(c);
    const i = this.#invitacion;
    if (i && !i.canal && !this.#citas.has(i.clave)) this.#presentar(i);
    for (const p of xs) {
      let k = this.#calculadas.get(p.id);
      if (!k) this.#calculadas.set(p.id, (k = await citaCon(yo, p.publica)));
      const clave = aHex(k.ficha);
      if (!this.#listo || this.#citas.has(clave) || (this.#castigo.get(p.id) ?? 0) > ahora())
        continue;
      this.#presentar({
        ...k,
        clave,
        lado: yo.id < p.id ? 0 : 1,
        con: p.id,
        vence: Infinity,
        canal: null,
      });
    }
  }

  /** @param {Cita} c */
  #presentar(c) {
    this.#citas.set(c.clave, c);
    if (this.#listo) this.#decir(new Escritura().u8(TRAMA.espera).crudo(c.ficha).u8(c.lado).fin());
  }

  /** @param {Cita} c */
  #retirar(c) {
    if (this.#citas.get(c.clave) !== c) return;
    this.#citas.delete(c.clave);
    if (this.#listo) this.#decir(new Escritura().u8(TRAMA.deja).crudo(c.ficha).fin());
  }

  /**
   * Prepara un código para que alguien que está lejos se una. Vale diez minutos.
   * @returns {Promise<number[]>} seis posiciones de la lista de dibujos
   */
  async invitar() {
    const codigo = [...globalThis.crypto.getRandomValues(new Uint8Array(LARGO_CODIGO))].map(
      (v) => v % DIBUJOS.length,
    );
    await this.#citar(codigo, 0);
    return codigo;
  }

  /** Código propio que todavía sirve al menos un par de minutos. */
  get codigo() {
    const i = this.#invitacion;
    return i && i.lado === 0 && i.vence - this.#o.ahora() > 120_000 ? i.codigo : undefined;
  }

  /** Entra con el código que mostró otra persona. @param {number[]} codigo */
  aceptar(codigo) {
    return this.#citar(codigo, 1);
  }

  /** @param {number[]} codigo @param {0 | 1} lado */
  async #citar(codigo, lado) {
    this.cancelarInvitacion();
    const k = await citaDeCodigo(Uint8Array.from(codigo));
    this.cancelarInvitacion();
    this.#invitacion = {
      ...k,
      clave: aHex(k.ficha),
      lado,
      con: null,
      vence: this.#o.ahora() + INVITACION_MS,
      canal: null,
      codigo,
    };
    this.#presentar(this.#invitacion);
  }

  /** Deja de esperar. Si la persona ya entró, el enlace sigue. */
  cancelarInvitacion() {
    const i = this.#invitacion;
    this.#invitacion = null;
    if (i && !i.canal) this.#retirar(i);
  }

  /* ---------- canales ---------- */

  /** @param {Cita} cita @param {number} n */
  #abrirCanal(cita, n) {
    /** @type {Canal} */
    const c = {
      n,
      cita,
      enlace: {
        medio: 'internet',
        ventana: VENTANA,
        iniciado: cita.lado === 0,
        pendiente: 0,
        enviar: (trama) => this.#enviar(c, trama),
        cerrar: () => this.#cortar(c),
        alIdentificar: (id) => this.#identificado(c, id),
        alRecibir: null,
        alVaciar: null,
        alCerrar: null,
      },
      mia: null,
      s: null,
      enviados: 0,
      recibidos: 0,
      avisados: 0,
      nIda: 0,
      nVuelta: 0,
      ida: Promise.resolve(),
      vuelta: Promise.resolve(),
      cerrado: false,
    };
    cita.canal = c;
    this.#canales.set(n, c);
    // Cada lado aporta una clave que solo vive mientras dura el enlace.
    c.vuelta = this.#seguro(c, async () => {
      c.mia = await claveEfimera();
      this.#porCanal(c, c.mia.publica);
    });
  }

  /** Un fallo en un canal corta ese canal y nada más. @param {Canal} c @param {() => Promise<void>} f */
  async #seguro(c, f) {
    if (c.cerrado) return;
    try {
      await f();
    } catch {
      this.#cortar(c);
    }
  }

  /** @param {Canal} c @param {Uint8Array} b */
  #porCanal(c, b) {
    if (!c.cerrado) this.#decir(unir(Uint8Array.of(TRAMA.dato, c.n >> 8, c.n & 255), b));
  }

  /** @param {Canal} c @param {Uint8Array} b */
  #llego(c, b) {
    c.vuelta = c.vuelta.then(() =>
      this.#seguro(c, async () => {
        if (!c.s) {
          const mia = /** @type {NonNullable<Canal['mia']>} */ (c.mia);
          c.s = await sesionDeCita(c.cita.base, mia, b, c.cita.lado === 0);
          c.mia = null;
          if (!c.cerrado) this.#o.alConectar(c.enlace);
          return;
        }
        // El número va dentro del cifrado: repetir, cambiar de orden o alterar se nota.
        const l = new Lectura(await c.s.descifrar(c.nVuelta++, b)),
          tipo = l.u8();
        if (c.cerrado) return;
        if (tipo === DENTRO.trama) {
          const trama = l.resto();
          c.recibidos += trama.length;
          c.enlace.alRecibir?.(trama);
          if (c.recibidos - c.avisados >= CONFIRMAR_CADA) this.#confirmar(c);
        } else if (tipo === DENTRO.recibi) {
          c.enlace.pendiente = Math.max(0, c.enviados - l.u32());
          c.enlace.alVaciar?.();
        }
      }),
    );
  }

  /** @param {Canal} c @param {Uint8Array} dentro */
  #cifrado(c, dentro) {
    c.ida = c.ida.then(() =>
      this.#seguro(c, async () => {
        if (c.s) this.#porCanal(c, await c.s.cifrar(c.nIda++, dentro));
      }),
    );
  }

  /** @param {Canal} c @param {Uint8Array} trama */
  #enviar(c, trama) {
    if (c.cerrado) return;
    c.enviados += trama.length;
    c.enlace.pendiente += trama.length;
    this.#cifrado(c, unir(Uint8Array.of(DENTRO.trama), trama));
  }

  /** @param {Canal} c */
  #confirmar(c) {
    c.avisados = c.recibidos;
    this.#cifrado(c, new Escritura().u8(DENTRO.recibi).u32(c.recibidos).fin());
  }

  /** @param {Canal} c @param {string} id */
  #identificado(c, id) {
    if (c.cita.con) {
      if (c.cita.con !== id) this.#cortar(c);
      return;
    }
    if (this.#invitacion === c.cita) this.#invitacion = null;
    this.#o.alUnirse?.(id);
  }

  /** Corta desde este lado. @param {Canal} c */
  #cortar(c) {
    if (c.cerrado) return;
    const { con } = c.cita;
    if (con) this.#castigo.set(con, this.#o.ahora() + PAUSA_MS);
    this.#cerrarCanal(c);
    this.#retirar(c.cita);
  }

  /** @param {Canal} c */
  #cerrarCanal(c) {
    if (c.cerrado) return;
    c.cerrado = true;
    c.cita.canal = null;
    this.#canales.delete(c.n);
    // Un código sirve para una sola persona.
    if (!c.cita.con && this.#invitacion !== c.cita) this.#retirar(c.cita);
    c.enlace.alCerrar?.();
  }

  /** Espera a que se procese lo recibido hasta ahora (para pruebas). */
  async quieto() {
    await this.#trabajo;
    await Promise.all([...this.#canales.values()].flatMap((c) => [c.vuelta, c.ida]));
  }
}

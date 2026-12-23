/**
 * Llamadas en vivo. Quien llama inunda la red cercana con una solicitud que
 * anota por dónde pasó; ese camino sirve después para ir y volver. Si se
 * corta, se busca otro sin colgar.
 */

import { Escritura, Lectura, TramaInvalida, aHex, deHex, iguales, unir } from '../bytes.js';
import {
  LARGO_FIRMA,
  LARGO_PUBLICA,
  abrir,
  azarBytes,
  claveEfimera,
  firmar,
  idDe,
  sellar,
  sesion,
  verificar,
} from '../crypto.js';

/** Enlaces que puede cruzar una llamada. */
export const MAX_SALTOS = 3;
const REINTENTO_MS = 3000;
const TIMBRE_MS = 45_000;
const LATIDO_MS = 1000;
const MUDA_MS = 3000;
const PERDIDA_MS = 20_000;
/** Si quien llama deja de insistir, se deja de timbrar. */
const DESISTIO_MS = 8000;

const SUB = /** @type {const} */ ({ busca: 0, acepta: 1, rechaza: 2, medio: 3, rota: 4 });
const DENTRO = /** @type {const} */ ({ medio: 0, latido: 1, cuelga: 2 });

/**
 * @typedef {object} Llamada
 * @property {string} id
 * @property {string} con
 * @property {boolean} llamo
 * @property {'llamando' | 'entrante' | 'activa'} estado
 * @property {string[]} camino de quien llama a quien contesta
 * @property {number} intento
 * @property {number} inicio
 * @property {number} busco última solicitud enviada
 * @property {number} oido
 * @property {number} dijo
 * @property {number} n paquetes enviados
 * @property {number} visto último paquete recibido
 * @property {{privada: CryptoKey, publica: Uint8Array}} mia
 * @property {Uint8Array | null} suya
 * @property {Uint8Array | null} oferta solicitud sellada
 * @property {Awaited<ReturnType<typeof sesion>> | null} s
 */

export class Llamadas {
  /** @type {Llamada | null} */
  actual = null;
  #o;
  /** Solicitudes ya vistas, para no repetirlas en círculo. @type {Set<string>} */
  #vistas = new Set();
  /** Llamadas terminadas: una solicitud atrasada no debe volver a timbrar. @type {Set<string>} */
  #terminadas = new Set();
  #cola = Promise.resolve();

  /**
   * @param {{yo: import('../crypto.js').Identidad, ahora: () => number, persona: (id: string) => {publica: Uint8Array} | undefined,
   *   enviar: (id: string, carga: Uint8Array, vivo: boolean) => boolean, vecinos: () => string[], avisar: (e: string, d: any) => void}} o
   */
  constructor(o) {
    this.#o = o;
  }

  quieto() {
    return this.#cola;
  }

  /** Ejecuta en orden lo que cambia el estado de la llamada. @template T @param {() => Promise<T>} f @returns {Promise<T>} */
  #enOrden(f) {
    const p = this.#cola.then(f);
    this.#cola = p.then(
      () => {},
      () => {},
    );
    return p;
  }

  /** @param {string} con @returns {Promise<string>} */
  llamar(con) {
    return this.#enOrden(async () => {
      if (this.actual) throw new Error('Ya hay una llamada');
      const p = this.#o.persona(con);
      if (!p) throw new Error('No se conoce a esa persona');
      const id = aHex(azarBytes(8)),
        mia = await claveEfimera(),
        yo = this.#o.yo,
        t = this.#o.ahora();
      const firma = await firmar(yo, unir(marca('llama'), deHex(id), deHex(con), mia.publica));
      const [oferta] = await sellar(
        p.publica,
        [unir(yo.publica, mia.publica, firma)],
        unir(deHex(id), deHex(yo.id), deHex(con)),
      );
      this.actual = {
        id,
        con,
        llamo: true,
        estado: 'llamando',
        camino: [],
        intento: 0,
        inicio: t,
        busco: t,
        oido: t,
        dijo: t,
        n: 0,
        visto: -1,
        mia,
        suya: null,
        oferta,
        s: null,
      };
      this.#buscar(this.actual);
      this.#o.avisar('llamada-estado', { id, con, estado: 'llamando' });
      return id;
    });
  }

  /** @param {Llamada} c */
  #buscar(c) {
    c.busco = this.#o.ahora();
    c.intento = (c.intento + 1) & 255;
    this.#difundir(
      c.id,
      c.intento,
      [this.#o.yo.id],
      unir(deHex(c.con), /** @type {Uint8Array} */ (c.oferta)),
    );
  }

  #difundir(id, intento, camino, carga) {
    for (const v of this.#o.vecinos())
      if (!camino.includes(v))
        this.#o.enviar(v, trama(SUB.busca, id, intento, camino, 0, carga), false);
  }

  contestar() {
    return this.#enOrden(async () => {
      const c = this.actual;
      if (!c || c.estado !== 'entrante' || !c.suya) return;
      c.s = await sesion(c.mia.privada, c.suya, deHex(c.id), false);
      c.estado = 'activa';
      c.oido = c.dijo = this.#o.ahora();
      await this.#aceptar(c);
      this.#o.avisar('llamada-estado', { id: c.id, con: c.con, estado: 'activa' });
    });
  }

  async #aceptar(c) {
    const firma = await firmar(
      this.#o.yo,
      unir(marca('acepta'), deHex(c.id), c.suya, c.mia.publica),
    );
    this.#porCamino(c, SUB.acepta, unir(c.mia.publica, firma), false);
  }

  /** Cuelga, rechaza o cancela, según el momento. */
  colgar() {
    return this.#enOrden(async () => {
      const c = this.actual;
      if (!c) return;
      if (c.estado === 'activa') await this.#cifrado(c, DENTRO.cuelga, new Uint8Array(0));
      else if (c.estado === 'entrante') this.#porCamino(c, SUB.rechaza, new Uint8Array(0), false);
      this.#fin(c, 'colgada');
    });
  }

  /** Envía un bloque de movimiento. @param {Uint8Array} datos */
  async medio(datos) {
    const c = this.actual;
    if (c?.estado === 'activa') await this.#cifrado(c, DENTRO.medio, datos);
  }

  async #cifrado(c, clase, datos) {
    const n = c.n++;
    c.dijo = this.#o.ahora();
    const x = await c.s.cifrar(n, unir(Uint8Array.of(clase), datos));
    this.#porCamino(c, SUB.medio, new Escritura().u32(n).crudo(x).fin(), clase !== DENTRO.cuelga);
  }

  #porCamino(c, sub, carga, vivo) {
    const yo = c.camino.indexOf(this.#o.yo.id),
      sig = c.camino[c.llamo ? yo + 1 : yo - 1];
    if (sig)
      this.#o.enviar(sig, trama(sub, c.id, c.intento, c.camino, c.llamo ? 0 : 1, carga), vivo);
  }

  #fin(c, motivo) {
    if (this.actual !== c) return;
    this.actual = null;
    recordar(this.#terminadas, c.id);
    this.#o.avisar('llamada-estado', { id: c.id, con: c.con, estado: 'fin', motivo });
  }

  /** @param {string} de vecino que entregó la trama @param {Uint8Array} b */
  async recibir(de, b) {
    const l = new Lectura(b),
      sub = l.u8(),
      id = l.hex(8),
      intento = l.u8(),
      n = l.u8();
    if (!n || n > MAX_SALTOS + 1) throw new TramaInvalida('Camino no válido');
    const camino = Array.from({ length: n }, () => l.hex(8)),
      vuelta = l.u8(),
      carga = l.resto(),
      yo = this.#o.yo.id;
    if (new Set(camino).size !== n) throw new TramaInvalida('Camino en círculo');

    if (sub === SUB.busca) {
      if (camino[n - 1] !== de || camino.includes(yo)) return;
      const clave = `${id}/${intento}`;
      if (this.#vistas.has(clave)) return;
      recordar(this.#vistas, clave);
      const c = new Lectura(carga),
        para = c.hex(8),
        oferta = c.resto();
      if (para === yo)
        return this.#enOrden(() => this.#ofrecida(id, intento, [...camino, yo], oferta));
      if (n < MAX_SALTOS) this.#difundir(id, intento, [...camino, yo], carga);
      return;
    }

    const i = camino.indexOf(yo),
      fin = vuelta ? 0 : n - 1;
    if (i < 0) return;
    if (i !== fin) {
      const sig = camino[vuelta ? i - 1 : i + 1];
      if (!this.#o.enviar(sig, b, sub === SUB.medio) && sub !== SUB.rota) {
        this.#o.enviar(
          camino[vuelta ? i + 1 : i - 1],
          trama(SUB.rota, id, intento, camino, vuelta ? 0 : 1, new Uint8Array(0)),
          false,
        );
      }
      return;
    }
    return this.#enOrden(() => this.#paraMi(sub, id, camino, carga));
  }

  async #ofrecida(id, intento, camino, oferta) {
    const yo = this.#o.yo,
      de = camino[0],
      c = this.actual;
    if (c && c.id === id) {
      // La misma llamada por otro camino: se actualiza y, si hacía falta, se confirma.
      c.camino = camino;
      c.intento = intento;
      c.oido = this.#o.ahora();
      if (c.estado === 'activa') await this.#aceptar(c);
      return;
    }
    if (this.#terminadas.has(id)) return;
    let x;
    try {
      x = await (await abrir(yo, oferta, unir(deHex(id), deHex(de), deHex(yo.id))))(0, oferta);
    } catch {
      return;
    }
    const l = new Lectura(x),
      publica = l.crudo(LARGO_PUBLICA),
      suya = l.crudo(65),
      firma = l.crudo(LARGO_FIRMA);
    if (
      (await idDe(publica)) !== de ||
      !(await verificar(publica, firma, unir(marca('llama'), deHex(id), deHex(yo.id), suya)))
    )
      return;
    const t = this.#o.ahora();
    /** @type {Llamada} */
    const n = {
      id,
      con: de,
      llamo: false,
      estado: 'entrante',
      camino,
      intento,
      inicio: t,
      busco: t,
      oido: t,
      dijo: t,
      n: 0,
      visto: -1,
      mia: await claveEfimera(),
      suya,
      oferta: null,
      s: null,
    };
    if (c) {
      this.#porCamino(n, SUB.rechaza, new Uint8Array(0), false);
      recordar(this.#terminadas, id);
      return;
    }
    this.actual = n;
    this.#o.avisar('llamada', { id, con: de });
  }

  async #paraMi(sub, id, camino, carga) {
    const c = this.actual;
    if (!c || c.id !== id) return;
    if (sub === SUB.rechaza) {
      if (c.estado === 'llamando') this.#fin(c, 'rechazada');
      return;
    }
    if (sub === SUB.rota) {
      if (c.llamo && c.estado === 'activa' && this.#o.ahora() - c.busco > 500) this.#buscar(c);
      return;
    }
    if (sub === SUB.acepta) {
      if (!c.llamo) return;
      const l = new Lectura(carga),
        suya = l.crudo(65),
        firma = l.crudo(LARGO_FIRMA),
        p = this.#o.persona(c.con);
      if (camino[camino.length - 1] !== c.con || !p || (c.suya && !iguales(c.suya, suya))) return;
      if (
        !(await verificar(p.publica, firma, unir(marca('acepta'), deHex(id), c.mia.publica, suya)))
      )
        return;
      c.camino = camino;
      c.oido = this.#o.ahora();
      if (c.estado === 'llamando') {
        c.suya = suya;
        c.s = await sesion(c.mia.privada, suya, deHex(id), true);
        c.estado = 'activa';
        this.#o.avisar('llamada-estado', { id, con: c.con, estado: 'activa' });
      }
      return;
    }
    if (sub === SUB.medio && c.s) {
      const l = new Lectura(carga),
        n = l.u32();
      if (n <= c.visto) return; // repetido o atrasado
      let x;
      try {
        x = await c.s.descifrar(n, l.resto());
      } catch {
        return;
      }
      c.visto = n;
      c.oido = this.#o.ahora();
      if (x[0] === DENTRO.cuelga) this.#fin(c, 'colgada');
      else if (x[0] === DENTRO.medio) this.#o.avisar('medio', { id, datos: x.subarray(1) });
    }
  }

  tic() {
    const c = this.actual,
      t = this.#o.ahora();
    if (!c) return;
    if (c.estado === 'activa') {
      if (t - c.oido > PERDIDA_MS) return this.#fin(c, 'perdida');
      if (t - c.dijo > LATIDO_MS)
        void this.#enOrden(() => this.#cifrado(c, DENTRO.latido, new Uint8Array(0)));
      // Silencio, o el primer teléfono del camino ya no está: buscar otra ruta.
      const corte = t - c.oido > MUDA_MS || !this.#o.vecinos().includes(c.camino[1]);
      if (c.llamo && corte && t - c.busco > REINTENTO_MS) this.#buscar(c);
    } else if (t - c.inicio > TIMBRE_MS || (!c.llamo && t - c.oido > DESISTIO_MS))
      this.#fin(c, 'sin respuesta');
    else if (c.llamo && t - c.busco > REINTENTO_MS) this.#buscar(c);
  }
}

const marca = (m) => new TextEncoder().encode(`red-de-manos/1 ${m}`);

function trama(sub, id, intento, camino, vuelta, carga) {
  const e = new Escritura().u8(sub).hex(id).u8(intento).u8(camino.length);
  for (const x of camino) e.hex(x);
  return unir(e.u8(vuelta).fin(), carga);
}

/** @param {Set<string>} s @param {string} x */
function recordar(s, x) {
  s.add(x);
  if (s.size > 500) s.delete(/** @type {string} */ (s.values().next().value));
}

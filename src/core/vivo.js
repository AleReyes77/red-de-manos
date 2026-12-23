/**
 * Señas en vivo: de cuadros sueltos de la cámara a paquetes de llamada, y de
 * paquetes que llegan con saltos a un movimiento continuo.
 */

import {
  FPS,
  HAY,
  N_CANALES,
  N_CARA,
  medirReferencia,
  normalizar,
  poseEn,
  presenciaDe,
} from './skeleton.js';
import { BLOQUE_VIVO, CodificadorVivo, DecodificadorVivo } from './codec/codec.js';

/** @typedef {import('./skeleton.js').Cuadro} Cuadro */
/** @typedef {import('./skeleton.js').Grabacion} Grabacion */

const PASO_MS = 1000 / FPS;
/** Una mano que desaparece menos que esto se mantiene: es un parpadeo del detector. */
const SOSTENER_MS = 300;

export class EmisorVivo {
  /** @type {import('./skeleton.js').Referencia | null} */
  #ref = null;
  /** @type {Cuadro[]} */
  #ultimos = [];
  /** @type {{t: number, x: Float32Array, hay: number} | null} */
  #antes = null;
  #vista = { [HAY.manoI]: -Infinity, [HAY.manoD]: -Infinity, [HAY.cara]: -Infinity };
  #sig = 0;
  #n = 0;
  #datos = new Float32Array(BLOQUE_VIVO * N_CANALES);
  #hay = new Uint8Array(BLOQUE_VIVO);
  #caraZ = new Float32Array(N_CARA);
  #ojos = 0.31;
  #cod;

  /** @param {{calidad?: 0 | 1 | 2 | 3}} [o] */
  constructor(o) {
    this.#cod = new CodificadorVivo(o);
  }

  /**
   * @param {Cuadro | null} c
   * @returns {{pose: import('./skeleton.js').Pose3D | null, paquetes: Uint8Array[]}} la pose propia para el espejo y lo que hay que enviar
   */
  agregar(c) {
    if (!c) return { pose: null, paquetes: [] };
    this.#medir(c);
    const x = new Float32Array(N_CANALES);
    let hay = normalizar(c, /** @type {import('./skeleton.js').Referencia} */ (this.#ref), x, 0);
    for (const bit of [HAY.manoI, HAY.manoD, HAY.cara]) {
      if (hay & bit) this.#vista[bit] = c.t;
      else if (this.#antes && this.#antes.hay & bit && c.t - this.#vista[bit] < SOSTENER_MS) {
        for (let k = 0; k < N_CANALES; k++) if (presenciaDe(k) === bit) x[k] = this.#antes.x[k];
        hay |= bit;
      }
    }
    const paquetes = [],
      a = this.#antes;
    if (!a || c.t - a.t > 1500 || c.t < a.t) {
      this.#sig = c.t;
      this.#n = 0;
    } else
      while (this.#sig <= c.t) {
        const u = Math.min(1, Math.max(0, (this.#sig - a.t) / (c.t - a.t || 1))),
          h = u < 0.5 ? a.hay : hay,
          b = this.#n * N_CANALES;
        for (let k = 0; k < N_CANALES; k++) {
          const bit = presenciaDe(k),
            en = !bit || a.hay & hay & bit;
          this.#datos[b + k] = en ? a.x[k] + (x[k] - a.x[k]) * u : hay & bit ? x[k] : a.x[k];
        }
        this.#hay[this.#n++] = h;
        this.#sig += PASO_MS;
        if (this.#n === BLOQUE_VIVO) {
          paquetes.push(
            this.#cod.bloque({
              n: BLOQUE_VIVO,
              datos: this.#datos,
              hay: this.#hay,
              caraZ: this.#caraZ,
              ojos: this.#ojos,
            }),
          );
          this.#n = 0;
        }
      }
    this.#antes = { t: c.t, x, hay };
    return {
      pose: poseEn(
        { n: 1, datos: x, hay: Uint8Array.of(hay), caraZ: this.#caraZ, ojos: this.#ojos },
        0,
      ),
      paquetes,
    };
  }

  /** La escala se ajusta despacio, para que el avatar no salte si la persona se mueve. */
  #medir(c) {
    this.#ultimos.push(c);
    if (this.#ultimos.length > 40) this.#ultimos.shift();
    const m = medirReferencia(this.#ultimos),
      r = this.#ref,
      k = this.#ultimos.length < 8 ? 0.5 : 0.06;
    this.#ref = r
      ? {
          x: r.x + (m.x - r.x) * k,
          y: r.y + (m.y - r.y) * k,
          z: r.z + (m.z - r.z) * k,
          ancho: r.ancho + (m.ancho - r.ancho) * k,
        }
      : m;
    if (c.cara) {
      this.#ojos += (c.ojos / this.#ref.ancho - this.#ojos) * k;
      for (let i = 0; i < N_CARA; i++) this.#caraZ[i] += (c.cara[i * 3 + 2] - this.#caraZ[i]) * k;
    }
  }
}

/** Cuánto se atrasa la reproducción para absorber paquetes que llegan tarde. */
const COLCHON_MS = 500;

export class ReceptorVivo {
  #dec = new DecodificadorVivo();
  /** @type {Map<number, Grabacion>} */
  #bloques = new Map();
  #desfase = NaN;
  #ultimaPose = /** @type {import('./skeleton.js').Pose3D | null} */ (null);
  recibidos = 0;

  /** @param {Uint8Array} bytes @param {number} ahora ms */
  recibir(bytes, ahora) {
    let r;
    try {
      r = this.#dec.bloque(bytes);
    } catch {
      return;
    }
    if (!r) return;
    this.recibidos++;
    this.#bloques.set(r.sec, r.g);
    if (this.#bloques.size > 12) this.#bloques.delete(Math.min(...this.#bloques.keys()));
    const dur = BLOQUE_VIVO * PASO_MS,
      ideal = ahora + COLCHON_MS - r.sec * dur;
    // Primera vez, o la llamada se atrasó o adelantó demasiado: reubicar el reloj.
    if (Number.isNaN(this.#desfase) || Math.abs(ideal - this.#desfase) > 1500)
      this.#desfase = ideal;
    else this.#desfase += (ideal - this.#desfase) * 0.05;
  }

  /** @param {number} ahora ms @returns {import('./skeleton.js').Pose3D | null} */
  pose(ahora) {
    if (Number.isNaN(this.#desfase)) return null;
    const x = (ahora - this.#desfase) / (BLOQUE_VIVO * PASO_MS),
      sec = Math.floor(x),
      g = this.#bloques.get(sec);
    // Si falta un bloque, se mantiene la última pose en vez de ocultar a la persona.
    if (g) this.#ultimaPose = this.#puente(g, sec, (x - sec) * BLOQUE_VIVO);
    return this.#ultimaPose;
  }

  /** Une el último cuadro de un bloque con el primero del siguiente. */
  #puente(g, sec, cuadro) {
    if (cuadro <= g.n - 1) return poseEn(g, cuadro);
    const s = this.#bloques.get(sec + 1);
    if (!s) return poseEn(g, g.n - 1);
    const datos = new Float32Array(2 * N_CANALES);
    datos.set(g.datos.subarray((g.n - 1) * N_CANALES));
    datos.set(s.datos.subarray(0, N_CANALES), N_CANALES);
    return poseEn(
      { n: 2, datos, hay: Uint8Array.of(g.hay[g.n - 1], s.hay[0]), caraZ: g.caraZ, ojos: g.ojos },
      cuadro - (g.n - 1),
    );
  }
}

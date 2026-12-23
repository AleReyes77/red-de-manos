/**
 * Códec de señas: convierte una grabación del esqueleto en muy pocos bytes.
 *
 * Una pose de referencia va primero; después, por cada bloque de cuadros, solo
 * viaja la diferencia, transformada en el tiempo y redondeada con un paso
 * distinto para cada parte del cuerpo. La misma función recorre los datos al
 * escribir y al leer (`io`), para que las dos partes no puedan desalinearse.
 */

import { C, HAY, N_CANALES, N_CARA, CARA_RANGO, FPS, presenciaDe } from '../skeleton.js';
import { Codificador, Contextos, Decodificador } from './rangecoder.js';
import { directa, inversa } from './dct.js';
import { probabilidades, poseBase } from './priors.js';

/** @typedef {import('../skeleton.js').Grabacion} Grabacion */

const VERSION = 1;
export const BLOQUE = 16;
export const BLOQUE_VIVO = 8;
/** Un mensaje no puede durar más que esto (dos minutos). */
export const MAX_CUADROS = FPS * 120;

export class DatosDanados extends Error {
  constructor(motivo = 'Datos dañados') {
    super(motivo);
    this.name = 'DatosDanados';
  }
}

/* ---------- qué tan fino se guarda cada canal ---------- */

const G = {
  brazoXY: 0,
  brazoZ: 1,
  munecaXY: 2,
  munecaZ: 3,
  cabezaPos: 4,
  cabezaGiro: 5,
  manoXY: 6,
  manoZ: 7,
  ojos: 8,
  boca: 9,
  resto: 10,
};
const N_G = 11;

/** Paso de redondeo de cada grupo, en las unidades del canal (ver skeleton.js). */
const PASO = [0.07, 0.12, 0.045, 0.1, 0.05, 0.1, 0.034, 0.05, 0.06, 0.07, 0.09];

/** Grupo de cada canal. */
const GRUPO = Uint8Array.from({ length: N_CANALES }, (_, c) => {
  if (c < 12) return c % 3 === 2 ? G.brazoZ : G.brazoXY;
  if (c < C.cabeza) return c % 3 === 2 ? G.munecaZ : G.munecaXY;
  if (c < C.cabeza + 3) return G.cabezaPos;
  if (c < C.manoI) return G.cabezaGiro;
  if (c < C.cara) return c % 3 === 2 ? G.manoZ : G.manoXY;
  const p = (c - C.cara) >> 1,
    en = (k) => p >= CARA_RANGO[k][0] && p < CARA_RANGO[k][1];
  if (en('cejaD') || en('cejaI') || en('ojoD') || en('ojoI') || en('iris')) return G.ojos;
  if (en('labioFuera') || en('labioDentro')) return G.boca;
  return G.resto;
});
const PRESENCIA = Uint8Array.from({ length: N_CANALES }, (_, c) => presenciaDe(c));

/** La capa de detalle divide cada paso en tres. */
const DETALLE = 3;
/** Redondeo hacia cero: ahorra bits en temblores que no significan nada. */
const HACIA_CERO = 0.12;

const redondear = (x) => {
  const a = Math.abs(x),
    q = Math.floor(a + 0.5 - HACIA_CERO);
  return x < 0 ? -q : q;
};

/** @param {number} calidad 0 (mínimo) a 3 (fino) */
const factor = (calidad) => [1.6, 1, 0.7, 0.5][calidad];

/* ---------- contextos ---------- */

const CUBETA_K = [0, 1, 2, 3, 3, 4, 4, 4, 5, 5, 5, 5, 5, 5, 5, 5];
const X = (() => {
  let n = 0;
  const pedir = (k) => {
    const a = n;
    n += k;
    return a;
  };
  return {
    cero: pedir(N_G * 9),
    ultimo: pedir(N_G * 16),
    ultimoVivo: pedir(N_G * 8),
    sig: pedir(N_G * 6 * 3),
    mag: pedir(N_G * 3 * 12),
    signo: pedir(N_G * 3),
    hay: pedir(3 * 4),
    ref: pedir(N_G * 14),
    refCero: pedir(N_G),
    det: pedir(N_G * 6 * 2 * 3),
    get total() {
      return n;
    },
  };
})();
export const N_CONTEXTOS = X.total;

const nuevosContextos = () =>
  new Contextos(
    N_CONTEXTOS,
    probabilidades && probabilidades.length === N_CONTEXTOS ? probabilidades : null,
  );

/* ---------- la misma puerta para escribir y leer ---------- */

/**
 * @typedef {object} IO
 * @property {boolean} lee
 * @property {(c: number, b: number) => number} bit
 * @property {(v: number, n: number) => number} directos
 * @property {() => void} revisar lanza DatosDanados si ya no hay datos reales
 */

/** @param {Codificador} e @param {Contextos} x @returns {IO} */
const escritor = (e, x) => ({
  lee: false,
  bit: (c, b) => {
    e.bit(x, c, b);
    return b;
  },
  directos: (v, n) => {
    e.directos(v, n);
    return v;
  },
  revisar: () => {},
});
/** @param {Decodificador} d @param {Contextos} x @returns {IO} */
const lector = (d, x) => ({
  lee: true,
  bit: (c) => d.bit(x, c),
  directos: (_, n) => d.directos(n),
  // El codificador quita ceros finales, así que se tolera un pequeño exceso.
  revisar: () => {
    if (d.deMas > 64) throw new DatosDanados('Faltan datos');
  },
});

/** Entero ≥ 0 sin límite previo, en código Exp-Golomb. @param {IO} io */
function golomb(io, v) {
  let n = 0;
  if (!io.lee) {
    while ((v + 1) >> (n + 1)) n++;
    for (let i = 0; i < n; i++) io.directos(1, 1);
    io.directos(0, 1);
  } else while (io.directos(0, 1)) if (++n > 20) throw new DatosDanados();
  return n ? (1 << n) - 1 + io.directos(v + 1 - (1 << n), n) : 0;
}

/** Magnitud ≥ 1 con contextos y escape. @param {IO} io */
function magnitud(io, base, v) {
  let m = 1;
  while (m < 13) {
    if (!io.bit(base + m - 1, v > m ? 1 : 0)) return m;
    m++;
  }
  return 13 + golomb(io, v - 13);
}

/**
 * Coeficientes de un canal en un bloque.
 * @param {IO} io @param {Int32Array} q @param {number} g grupo @param {number} vecinos 0..8
 * @returns {boolean} si todos son cero
 */
function canal(io, q, g, vecinos) {
  const n = q.length;
  let ult = -1;
  if (!io.lee)
    for (let k = n - 1; k >= 0; k--)
      if (q[k]) {
        ult = k;
        break;
      }
  if (!io.bit(X.cero + g * 9 + vecinos, ult >= 0 ? 1 : 0)) {
    if (io.lee) q.fill(0);
    return true;
  }

  const bits = n === 16 ? 4 : 3,
    arbol = n === 16 ? X.ultimo + g * 16 : X.ultimoVivo + g * 8;
  let nodo = 1;
  for (let i = bits - 1; i >= 0; i--) nodo = nodo * 2 + io.bit(arbol + nodo, (ult >> i) & 1);
  ult = nodo - n;
  if (io.lee) q.fill(0);

  let a1 = 0,
    a2 = 0; // si los dos coeficientes anteriores (más altos) no son cero
  for (let k = ult; k >= 0; k--) {
    const v = q[k],
      a = Math.abs(v),
      cu = CUBETA_K[k];
    const hay = k === ult ? 1 : io.bit(X.sig + (g * 6 + cu) * 3 + a1 + a2, a ? 1 : 0) ? 1 : 0;
    if (hay) {
      const ck = k === 0 ? 0 : k < 3 ? 1 : 2;
      const m = magnitud(io, X.mag + (g * 3 + ck) * 12, a);
      const neg = io.bit(X.signo + g * 3 + ck, v < 0 ? 1 : 0);
      if (io.lee) q[k] = neg ? -m : m;
    }
    a2 = a1;
    a1 = hay;
  }
  return false;
}

/** Presencia de manos y cara, cuadro a cuadro. @param {IO} io @param {Uint8Array} hay */
function presencia(io, hay, desde, n, previo) {
  let antes = previo,
    antes2 = previo;
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let b = 0; b < 3; b++) {
      const cx = X.hay + b * 4 + ((antes >> b) & 1) * 2 + ((antes2 >> b) & 1);
      v |= io.bit(cx, (hay[desde + i] >> b) & 1) << b;
    }
    hay[desde + i] = v;
    antes2 = antes;
    antes = v;
  }
  return antes;
}

/* ---------- pose de referencia ---------- */

const N_REF = N_CANALES + N_CARA + 1;
const pasoRef = (i) =>
  i < N_CANALES ? PASO[GRUPO[i]] * 0.5 : i < N_CANALES + N_CARA ? 0.05 : 0.01;
const grupoRef = (i) => (i < N_CANALES ? GRUPO[i] : G.resto);

/** @param {IO} io @param {Float32Array} ref @param {number} partes bits de HAY presentes en algún momento */
function referencia(io, ref, partes) {
  for (let i = 0; i < N_REF; i++) {
    const bit = i < N_CANALES ? PRESENCIA[i] : HAY.cara,
      g = grupoRef(i),
      base = poseBase ? poseBase[i] : 0;
    if (bit && !(partes & bit)) {
      if (io.lee) ref[i] = base;
      continue;
    }
    const paso = pasoRef(i);
    const q = io.lee ? 0 : Math.max(-4000, Math.min(4000, Math.round((ref[i] - base) / paso))),
      a = Math.abs(q);
    let v = 0;
    if (io.bit(X.refCero + g, a ? 1 : 0)) {
      const m = magnitud(io, X.ref + g * 14, a);
      v = io.directos(q < 0 ? 1 : 0, 1) ? -m : m;
    }
    ref[i] = base + v * paso;
  }
}

/** Promedio de cada canal mientras está presente. */
function promedio(g, desde, n) {
  const ref = new Float32Array(N_REF);
  let partes = 0;
  for (let c = 0; c < N_CANALES; c++) {
    let s = 0,
      k = 0;
    for (let i = desde; i < desde + n; i++)
      if (!PRESENCIA[c] || g.hay[i] & PRESENCIA[c]) {
        s += g.datos[i * N_CANALES + c];
        k++;
      }
    ref[c] = k ? s / k : 0;
  }
  for (let i = desde; i < desde + n; i++) partes |= g.hay[i];
  ref.set(g.caraZ, N_CANALES);
  ref[N_REF - 1] = g.ojos;
  return { ref, partes };
}

/* ---------- bloques ---------- */

/** Valores de un canal en un bloque; donde falta la mano se repite lo más cercano. */
function muestras(g, c, desde, n, x) {
  const bit = PRESENCIA[c];
  let previo = -1;
  for (let i = 0; i < n; i++) {
    const f = Math.min(desde + i, g.n - 1);
    if (bit && !(g.hay[f] & bit)) {
      x[i] = previo >= 0 ? x[previo] : NaN;
      continue;
    }
    x[i] = g.datos[f * N_CANALES + c];
    if (previo < 0) for (let j = 0; j < i; j++) x[j] = x[i];
    previo = i;
  }
}

/**
 * Suaviza el escalón entre dos bloques sin tocar movimientos reales: la
 * corrección nunca supera lo que pudo introducir el redondeo.
 */
function unirBloques(datos, hay, n, bloque, escala) {
  const peso = [0.5, 0.3, 0.12];
  for (let b = bloque; b < n; b += bloque) {
    if (b + 1 >= n) break;
    for (let c = 0; c < N_CANALES; c++) {
      const bit = PRESENCIA[c];
      if (bit && !(hay[b - 1] & hay[b] & hay[b - 2] & hay[b + 1] & bit)) continue;
      const v = (i) => datos[i * N_CANALES + c];
      const esperado = (v(b - 1) - v(b - 2) + v(b + 1) - v(b)) / 2,
        tope = PASO[GRUPO[c]] * escala * 0.5;
      const e = Math.max(-tope, Math.min(tope, v(b) - v(b - 1) - esperado));
      for (let j = 0; j < 3; j++) {
        if (b + j < n) datos[(b + j) * N_CANALES + c] -= e * peso[j];
        datos[(b - 1 - j) * N_CANALES + c] += e * peso[j];
      }
    }
  }
}

/* ---------- mensajes ---------- */

/**
 * @param {Grabacion} g
 * @param {{calidad?: 0 | 1 | 2 | 3, detalle?: boolean}} [o]
 * @returns {{base: Uint8Array, detalle: Uint8Array | null}}
 */
export function codificarMensaje(g, { calidad = 1, detalle = true } = {}) {
  if (g.n < 1 || g.n > MAX_CUADROS) throw new RangeError('Duración no permitida');
  const e1 = new Codificador(),
    io = escritor(e1, nuevosContextos());
  const e2 = detalle ? new Codificador() : null,
    io2 = e2 && escritor(e2, nuevosContextos());
  const { ref, partes } = promedio(g, 0, g.n);
  io.directos(VERSION, 4);
  io.directos(calidad, 2);
  io.directos(g.n, 12);
  io.directos(partes, 3);
  referencia(io, ref, partes);
  recorrer(io, io2, {
    n: g.n,
    hay: g.hay.slice(),
    ref,
    escala: factor(calidad),
    fuente: g,
    datos: null,
  });
  return { base: e1.terminar(), detalle: e2 && e2.terminar() };
}

/**
 * @param {Uint8Array} base
 * @param {Uint8Array | null} [detalle]
 * @returns {Grabacion}
 */
export function decodificarMensaje(base, detalle = null) {
  const io = lector(new Decodificador(base), nuevosContextos());
  if (io.directos(0, 4) !== VERSION) throw new DatosDanados('Versión desconocida');
  const calidad = io.directos(0, 2),
    n = io.directos(0, 12),
    partes = io.directos(0, 3);
  if (n < 1 || n > MAX_CUADROS) throw new DatosDanados('Duración no válida');
  const ref = new Float32Array(N_REF);
  referencia(io, ref, partes);
  io.revisar();
  const hay = new Uint8Array(n),
    datos = new Float32Array(n * N_CANALES),
    escala = factor(calidad);
  const io2 =
    detalle && detalle.length ? lector(new Decodificador(detalle), nuevosContextos()) : null;
  recorrer(io, io2, { n, hay, ref, escala, fuente: null, datos });
  unirBloques(datos, hay, n, BLOQUE, io2 ? escala / DETALLE : escala);
  return { n, hay, datos, caraZ: ref.slice(N_CANALES, N_CANALES + N_CARA), ojos: ref[N_REF - 1] };
}

/**
 * Recorre todos los bloques escribiendo (fuente) o leyendo (datos).
 * @param {IO} io @param {IO | null} io2
 * @param {{n:number, hay:Uint8Array, ref:Float32Array, escala:number, fuente:Grabacion|null, datos:Float32Array|null}} m
 */
function recorrer(io, io2, { n, hay, ref, escala, fuente, datos }) {
  const dc = new Int32Array(N_CANALES),
    eraCero = new Uint8Array(N_CANALES),
    q = new Int32Array(BLOQUE),
    x = new Float64Array(BLOQUE);
  let previo = 0;
  for (let b = 0; b < n; b += BLOQUE) {
    const k = Math.min(BLOQUE, n - b);
    previo = presencia(io, hay, b, k, previo);
    let partes = 0;
    for (let i = 0; i < k; i++) partes |= hay[b + i];
    for (let c = 0; c < N_CANALES; c++) {
      if (PRESENCIA[c] && !(partes & PRESENCIA[c])) {
        eraCero[c] = 1;
        continue;
      }
      const g = GRUPO[c],
        paso = PASO[g] * escala;
      /** @type {Float64Array | null} */
      let y = null;
      if (fuente) {
        muestras(fuente, c, b, BLOQUE, x);
        for (let i = 0; i < BLOQUE; i++) x[i] -= ref[c];
        y = directa(x);
        for (let i = 0; i < BLOQUE; i++) q[i] = redondear(y[i] / paso);
        const actual = q[0];
        q[0] -= dc[c];
        dc[c] = actual;
      }
      eraCero[c] = canal(io, q, g, vecindad(eraCero, c)) ? 1 : 0;
      if (!fuente) {
        q[0] += dc[c];
        dc[c] = q[0];
      } else q[0] = dc[c];
      const fino = io2 && afinar(io2, q, g, paso, y);
      if (datos) {
        const s = inversa(Float64Array.from(q, (v, i) => v * paso + (fino ? fino[i] : 0)));
        for (let i = 0; i < k; i++)
          if (!PRESENCIA[c] || hay[b + i] & PRESENCIA[c])
            datos[(b + i) * N_CANALES + c] = ref[c] + s[i];
      }
    }
    io.revisar();
    if (io2) io2.revisar();
  }
}

/** Cuánto se movieron los canales de al lado: predice si este también. */
function vecindad(eraCero, c) {
  const a = c >= 3 ? 1 - eraCero[c - 3] : 0,
    b = c >= 1 ? 1 - eraCero[c - 1] : 0;
  return (1 - eraCero[c]) * 4 + a * 2 + b;
}

/** Capa de detalle: corrige cada coeficiente hasta un tercio de paso. @param {IO} io */
function afinar(io, q, g, paso, y) {
  const p = paso / DETALLE,
    r = new Float64Array(q.length);
  for (let k = 0; k < q.length; k++) {
    const v = y ? Math.max(-3, Math.min(3, redondear((y[k] - q[k] * paso) / p))) : 0,
      a = Math.abs(v);
    const cx = X.det + ((g * 6 + CUBETA_K[k]) * 2 + (q[k] ? 1 : 0)) * 3;
    let m = 0;
    if (io.bit(cx, a ? 1 : 0)) {
      m = 1;
      while (m < 3 && io.bit(cx + m, a > m ? 1 : 0)) m++;
      if (io.directos(v < 0 ? 1 : 0, 1)) m = -m;
    }
    r[k] = m * p;
  }
  return r;
}

/* ---------- en vivo ---------- */

/** Cada cuántos bloques se repite la pose de referencia en una llamada. */
const REPETIR_REF = 5;

/**
 * Codificador de llamadas: cada bloque se entiende solo, para que perder un
 * paquete no arruine los siguientes.
 */
export class CodificadorVivo {
  #sec = 0;
  #refId = 0;
  /** @type {Float32Array | null} */
  #ref = null;
  #partes = 0;

  /** @param {{calidad?: 0 | 1 | 2 | 3}} [o] */
  constructor({ calidad = 1 } = {}) {
    this.calidad = calidad;
  }

  /** @param {Grabacion} g exactamente BLOQUE_VIVO cuadros @returns {Uint8Array} */
  bloque(g) {
    if (g.n !== BLOQUE_VIVO) throw new RangeError('Tamaño de bloque');
    const e = new Codificador(),
      io = escritor(e, nuevosContextos());
    let partes = 0;
    for (const h of g.hay) partes |= h;
    // También se renueva si aparece una mano que la referencia no tenía.
    const nueva = !this.#ref || this.#sec % REPETIR_REF === 0 || (partes & ~this.#partes) !== 0;
    io.directos(VERSION, 4);
    io.directos(this.calidad, 2);
    io.directos(this.#sec & 0xffff, 16);
    io.directos(nueva ? 1 : 0, 1);
    if (nueva) {
      const p = promedio(g, 0, g.n);
      this.#ref = p.ref;
      this.#partes = p.partes;
      this.#refId = (this.#refId + 1) & 15;
      io.directos(this.#refId, 4);
      io.directos(p.partes, 3);
      referencia(io, this.#ref, p.partes);
    } else io.directos(this.#refId, 4);
    bloqueVivo(
      io,
      g.hay.slice(),
      /** @type {Float32Array} */ (this.#ref),
      factor(this.calidad),
      g,
      null,
    );
    this.#sec++;
    return e.terminar();
  }
}

export class DecodificadorVivo {
  /** @type {Map<number, Float32Array>} */
  #refs = new Map();

  /**
   * @param {Uint8Array} bytes
   * @returns {{sec: number, g: Grabacion} | null} null si aún no llegó su referencia
   */
  bloque(bytes) {
    const d = new Decodificador(bytes),
      io = lector(d, nuevosContextos());
    if (io.directos(0, 4) !== VERSION) throw new DatosDanados('Versión desconocida');
    const escala = factor(io.directos(0, 2)),
      sec = io.directos(0, 16),
      nueva = io.directos(0, 1),
      id = io.directos(0, 4);
    if (nueva) {
      const r = new Float32Array(N_REF);
      referencia(io, r, io.directos(0, 3));
      io.revisar();
      this.#refs.set(id, r);
      this.#refs.delete((id + 8) & 15);
    }
    const ref = this.#refs.get(id);
    if (!ref) return null;
    const n = BLOQUE_VIVO,
      hay = new Uint8Array(n),
      datos = new Float32Array(n * N_CANALES);
    bloqueVivo(io, hay, ref, escala, null, datos);
    return {
      sec,
      g: { n, hay, datos, caraZ: ref.slice(N_CANALES, N_CANALES + N_CARA), ojos: ref[N_REF - 1] },
    };
  }
}

function bloqueVivo(io, hay, ref, escala, fuente, datos) {
  const n = BLOQUE_VIVO,
    q = new Int32Array(n),
    x = new Float64Array(n),
    cero = new Uint8Array(N_CANALES).fill(1);
  presencia(io, hay, 0, n, 7);
  let partes = 0;
  for (const h of hay) partes |= h;
  for (let c = 0; c < N_CANALES; c++) {
    if (PRESENCIA[c] && !(partes & PRESENCIA[c])) continue;
    const g = GRUPO[c],
      paso = PASO[g] * escala;
    if (fuente) {
      muestras(fuente, c, 0, n, x);
      for (let i = 0; i < n; i++) x[i] -= ref[c];
      const y = directa(x);
      for (let i = 0; i < n; i++) q[i] = redondear(y[i] / paso);
    }
    cero[c] = canal(io, q, g, vecindad(cero, c)) ? 1 : 0;
    if (datos) {
      const s = inversa(Float64Array.from(q, (v) => v * paso));
      for (let i = 0; i < n; i++)
        if (!PRESENCIA[c] || hay[i] & PRESENCIA[c]) datos[i * N_CANALES + c] = ref[c] + s[i];
    }
  }
  io.revisar();
}

/** Solo para entrenar: codifica con un registro de cada decisión tomada. */
export function _contar(g, calidad, vivo) {
  const uno = new Float64Array(N_CONTEXTOS),
    total = new Float64Array(N_CONTEXTOS);
  /** @type {IO} */
  const io = {
    lee: false,
    bit: (c, b) => {
      total[c]++;
      uno[c] += b;
      return b;
    },
    directos: (v) => v,
    revisar: () => {},
  };
  if (vivo) {
    let ref = null;
    for (let i = 0, k = 0; i + BLOQUE_VIVO <= g.n; i += BLOQUE_VIVO, k++) {
      const s = trozo(g, i, BLOQUE_VIVO);
      if (!ref || k % REPETIR_REF === 0) {
        const p = promedio(s, 0, s.n);
        ref = p.ref;
        referencia(io, ref, p.partes);
      }
      bloqueVivo(io, s.hay.slice(), ref, factor(calidad), s, null);
    }
  } else {
    const { ref, partes } = promedio(g, 0, g.n);
    referencia(io, ref, partes);
    recorrer(io, io, {
      n: g.n,
      hay: g.hay.slice(),
      ref,
      escala: factor(calidad),
      fuente: g,
      datos: null,
    });
  }
  return { uno, total };
}

/** Un tramo de una grabación. @param {Grabacion} g @returns {Grabacion} */
export function trozo(g, desde, n) {
  return {
    n,
    datos: g.datos.slice(desde * N_CANALES, (desde + n) * N_CANALES),
    hay: g.hay.slice(desde, desde + n),
    caraZ: g.caraZ,
    ojos: g.ojos,
  };
}

export const _promedio = promedio;
export const _N_REF = N_REF;

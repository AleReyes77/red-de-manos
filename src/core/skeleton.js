/**
 * El esqueleto de Red de Manos: qué puntos viajan, en qué unidades y cómo se
 * vuelven a convertir en posiciones 3D.
 *
 * Espacio del cuerpo: origen entre los hombros, unidad = ancho de hombros,
 * x a la derecha de la imagen, y hacia arriba, z hacia la cámara.
 */

/** Cuadros por segundo a los que se guarda y transmite todo. */
export const FPS = 20;

/** Índices de MediaPipe Pose que se usan. */
const POSE = {
  hombroI: 11,
  hombroD: 12,
  codoI: 13,
  codoD: 14,
  munecaI: 15,
  munecaD: 16,
  nariz: 0,
  oidoI: 7,
  oidoD: 8,
};

/** Puntos de la cara que llevan gramática (índices de la malla de MediaPipe). */
export const CARA = {
  cejaD: [70, 63, 105, 66, 107],
  cejaI: [336, 296, 334, 293, 300],
  ojoD: [33, 160, 158, 133, 153, 144],
  ojoI: [362, 385, 387, 263, 373, 380],
  iris: [468, 473],
  labioFuera: [61, 40, 37, 0, 267, 270, 291, 321, 314, 17, 84, 91],
  labioDentro: [78, 81, 13, 311, 308, 402, 14, 178],
  nariz: [1, 98, 327],
  mejillas: [50, 280],
  mandibula: [152, 172, 397],
};
const CARA_IDX = Object.values(CARA).flat();
/** Cantidad de puntos de la cara. */
export const N_CARA = CARA_IDX.length;

/** Posición de cada parte de la cara dentro de la lista de puntos. */
export const CARA_RANGO = (() => {
  /** @type {Record<string, [number, number]>} */
  const r = {};
  let i = 0;
  for (const [k, v] of Object.entries(CARA)) {
    r[k] = [i, i + v.length];
    i += v.length;
  }
  return r;
})();

/** Marco rígido del cráneo: no se mueve al hablar ni al levantar las cejas. */
const CRANEO = { ojoD: 33, ojoI: 263, frente: 10, entrecejo: 168 };

/* ---------- canales ---------- */

/** Primer canal de cada parte. */
export const C = /** @type {const} */ ({
  brazos: 0, // hombro I/D, codo I/D, muñeca I/D: 6 puntos × 3
  cabeza: 18, // posición (3) y giro (3)
  manoI: 24, // 20 puntos × 3, relativos a la muñeca
  manoD: 84,
  cara: 144, // N_CARA puntos × 2, en coordenadas de la cabeza
});
/** Total de canales por cuadro. */
export const N_CANALES = C.cara + N_CARA * 2;

/** Bits de presencia de cada cuadro. */
export const HAY = /** @type {const} */ ({ manoI: 1, manoD: 2, cara: 4 });

/** Parte a la que pertenece un canal según el bit que la controla (0 = siempre). */
export function presenciaDe(canal) {
  if (canal >= C.cara) return HAY.cara;
  if (canal >= C.manoD) return HAY.manoD;
  if (canal >= C.manoI) return HAY.manoI;
  if (canal >= C.cabeza) return HAY.cara;
  return 0;
}

/**
 * Un cuadro medido en píxeles, antes de normalizar.
 * @typedef {object} Cuadro
 * @property {number} t milisegundos
 * @property {Float32Array} brazos 18 valores
 * @property {Float32Array | null} manoI 60 valores
 * @property {Float32Array | null} manoD 60 valores
 * @property {Float32Array | null} cabeza posición (3) y vector de rotación (3)
 * @property {Float32Array | null} cara N_CARA × 3, en distancias entre ojos
 * @property {number} ojos distancia entre ojos en píxeles (0 si no hay cara)
 */

/**
 * Una seña lista para codificar o reproducir.
 * @typedef {object} Grabacion
 * @property {number} n cuadros
 * @property {Float32Array} datos n × N_CANALES
 * @property {Uint8Array} hay presencia por cuadro (bits de HAY)
 * @property {Float32Array} caraZ profundidad de cada punto de la cara (no cambia)
 * @property {number} ojos distancia entre ojos, en anchos de hombro
 */

/** @typedef {{x:number,y:number,z:number,visibility?:number}} Punto */

/**
 * Convierte el resultado de MediaPipe en un cuadro. Devuelve null si no se ve
 * el torso: sin hombros no hay referencia para medir nada.
 * @param {{poseLandmarks:Punto[][],faceLandmarks:Punto[][],leftHandLandmarks:Punto[][],rightHandLandmarks:Punto[][]}} r
 * @param {number} ancho
 * @param {number} alto
 * @param {number} t
 * @returns {Cuadro | null}
 */
export function desdePuntos(r, ancho, alto, t) {
  const p = r.poseLandmarks[0];
  if (!p || p.length < 17) return null;
  const visible = (i) => p[i].visibility === undefined || p[i].visibility > 0.5;
  if (!visible(POSE.hombroI) || !visible(POSE.hombroD)) return null;

  const px = (q) => [q.x * ancho, -q.y * alto, -q.z * ancho];
  const brazos = new Float32Array(18);
  [POSE.hombroI, POSE.hombroD, POSE.codoI, POSE.codoD, POSE.munecaI, POSE.munecaD].forEach((i, k) =>
    brazos.set(px(p[i]), k * 3),
  );

  const hombros = Math.hypot(brazos[0] - brazos[3], brazos[1] - brazos[4]) || 1;
  /** @param {Punto[] | undefined} m @param {number} muneca */
  const mano = (m, muneca) => {
    if (!m || m.length < 21) return null;
    const w = px(m[0]),
      nudillo = px(m[9]);
    // El detector trabaja con un umbral bajo para no perder manos borrosas; a
    // cambio, aquí se descartan las que no salen de su propia muñeca o tienen
    // un tamaño imposible.
    const lejos = Math.hypot(w[0] - brazos[muneca * 3], w[1] - brazos[muneca * 3 + 1]) / hombros,
      palma = largo(resta(nudillo, w)) / hombros;
    if (lejos > 0.5 || palma < 0.05 || palma > 0.6) return null;
    // La mano ubica la muñeca mejor que el cuerpo, salvo en profundidad.
    brazos[muneca * 3] = w[0];
    brazos[muneca * 3 + 1] = w[1];
    const s = new Float32Array(60);
    for (let i = 1; i < 21; i++) {
      const q = px(m[i]);
      s[(i - 1) * 3] = q[0] - w[0];
      s[(i - 1) * 3 + 1] = q[1] - w[1];
      s[(i - 1) * 3 + 2] = q[2] - w[2];
    }
    return s;
  };
  const manoI = mano(r.leftHandLandmarks[0], 4);
  const manoD = mano(r.rightHandLandmarks[0], 5);

  const f = r.faceLandmarks[0];
  let cabeza = null,
    cara = null,
    ojos = 0;
  if (f && f.length >= 468) {
    const a = px(f[CRANEO.ojoD]),
      b = px(f[CRANEO.ojoI]),
      arriba = px(f[CRANEO.frente]),
      o = px(f[CRANEO.entrecejo]);
    const ex = resta(b, a);
    ojos = largo(ex);
    if (ojos > 1) {
      const x = porEscalar(ex, 1 / ojos);
      const up = resta(arriba, o);
      const y = unitario(resta(up, porEscalar(x, punto(up, x))));
      const z = cruz(x, y);
      // La cara se mide desde su propio centro; la profundidad la da el cuerpo.
      const zCabeza = -((p[POSE.oidoI].z + p[POSE.oidoD].z) / 2) * ancho;
      cabeza = new Float32Array(6);
      cabeza.set([o[0], o[1], zCabeza]);
      cabeza.set(aVector(x, y, z), 3);
      cara = new Float32Array(N_CARA * 3);
      CARA_IDX.forEach((idx, k) => {
        const d = resta(px(f[idx] ?? f[idx === 468 ? 159 : 386]), o);
        cara[k * 3] = punto(d, x) / ojos;
        cara[k * 3 + 1] = punto(d, y) / ojos;
        cara[k * 3 + 2] = punto(d, z) / ojos;
      });
    }
  }
  return { t, brazos, manoI, manoD, cabeza, cara, ojos };
}

/* ---------- normalización ---------- */

const mediana = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : 0;
};

/**
 * Referencia de medida de una persona: dónde está y qué tan ancha es.
 * @typedef {{x:number,y:number,z:number,ancho:number}} Referencia
 */

/**
 * @param {Cuadro[]} cuadros
 * @returns {Referencia}
 */
export function medirReferencia(cuadros) {
  // Al girar el cuerpo los hombros se ven más juntos y su profundidad es poco
  // confiable: se toma el ancho cuando está más de frente, y la distancia entre
  // los ojos evita que un torso siempre de lado cambie la escala.
  const anchos = cuadros
    .map((c) => Math.hypot(c.brazos[0] - c.brazos[3], c.brazos[1] - c.brazos[4]))
    .sort((a, b) => a - b);
  let ancho = anchos[Math.floor((anchos.length - 1) * 0.8)];
  const ojos = mediana(cuadros.filter((c) => c.ojos).map((c) => c.ojos));
  if (ojos) ancho = Math.min(ojos / 0.21, Math.max(ojos / 0.38, ancho));
  const centro = (k) => mediana(cuadros.map((c) => (c.brazos[k] + c.brazos[k + 3]) / 2));
  return { x: centro(0), y: centro(1), z: centro(2), ancho: Math.max(ancho, 1) };
}

/**
 * Pasa un cuadro a unidades del cuerpo.
 * @param {Cuadro} c
 * @param {Referencia} ref
 * @param {Float32Array} salida
 * @param {number} en primer índice donde escribir
 * @returns {number} bits de presencia
 */
export function normalizar(c, ref, salida, en) {
  const k = 1 / ref.ancho,
    o = [ref.x, ref.y, ref.z];
  let hay = 0;
  for (let i = 0; i < 18; i++) salida[en + i] = (c.brazos[i] - o[i % 3]) * k;
  if (c.cabeza && c.cara) {
    hay |= HAY.cara;
    for (let i = 0; i < 3; i++) salida[en + C.cabeza + i] = (c.cabeza[i] - o[i]) * k;
    for (let i = 3; i < 6; i++) salida[en + C.cabeza + i] = c.cabeza[i];
    for (let i = 0; i < N_CARA; i++) {
      salida[en + C.cara + i * 2] = c.cara[i * 3];
      salida[en + C.cara + i * 2 + 1] = c.cara[i * 3 + 1];
    }
  }
  if (c.manoI) {
    hay |= HAY.manoI;
    for (let i = 0; i < 60; i++) salida[en + C.manoI + i] = c.manoI[i] * k;
  }
  if (c.manoD) {
    hay |= HAY.manoD;
    for (let i = 0; i < 60; i++) salida[en + C.manoD + i] = c.manoD[i] * k;
  }
  return hay;
}

/** Un hueco de detección más corto que esto se rellena: es un parpadeo del detector. */
const HUECO_MS = 600;

/**
 * Arma una grabación uniforme a partir de cuadros sueltos: normaliza, rellena
 * parpadeos del detector, suaviza el temblor y remuestrea a FPS.
 * @param {(Cuadro | null)[]} crudos
 * @returns {Grabacion | null} null si nunca se vio a la persona
 */
export function armarGrabacion(crudos) {
  const cs = /** @type {Cuadro[]} */ (crudos.filter(Boolean));
  if (cs.length < 2) return null;
  const ref = medirReferencia(cs);
  const m = cs.length,
    crudo = new Float32Array(m * N_CANALES),
    hayC = new Uint8Array(m);
  cs.forEach((c, i) => {
    hayC[i] = normalizar(c, ref, crudo, i * N_CANALES);
  });

  for (const bit of [HAY.manoI, HAY.manoD, HAY.cara]) rellenarHuecos(cs, crudo, hayC, bit);
  const suave = suavizar(crudo, hayC, m);

  const t0 = cs[0].t,
    n = Math.max(2, Math.round(((cs[m - 1].t - t0) * FPS) / 1000) + 1);
  const datos = new Float32Array(n * N_CANALES),
    hay = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    const t = t0 + (i * 1000) / FPS;
    while (j < m - 2 && cs[j + 1].t <= t) j++;
    const a = cs[j].t,
      b = cs[j + 1].t,
      u = b > a ? Math.min(1, Math.max(0, (t - a) / (b - a))) : 0;
    hay[i] = u < 0.5 ? hayC[j] : hayC[j + 1];
    for (let c = 0; c < N_CANALES; c++) {
      const bit = presenciaDe(c),
        va = suave[j * N_CANALES + c],
        vb = suave[(j + 1) * N_CANALES + c];
      const enA = !bit || hayC[j] & bit,
        enB = !bit || hayC[j + 1] & bit;
      datos[i * N_CANALES + c] = enA && enB ? va + (vb - va) * u : enA ? va : enB ? vb : 0;
    }
  }

  const conCara = cs.filter((c) => c.cara);
  const caraZ = new Float32Array(N_CARA);
  if (conCara.length)
    for (let k = 0; k < N_CARA; k++)
      caraZ[k] = mediana(conCara.map((c) => /** @type {Float32Array} */ (c.cara)[k * 3 + 2]));
  return {
    n,
    datos,
    hay,
    caraZ,
    ojos: conCara.length ? mediana(conCara.map((c) => c.ojos)) / ref.ancho : 0,
  };
}

function rellenarHuecos(cs, datos, hay, bit) {
  let ultimo = -1;
  for (let i = 0; i < cs.length; i++) {
    if (!(hay[i] & bit)) continue;
    if (ultimo >= 0 && i - ultimo > 1 && cs[i].t - cs[ultimo].t <= HUECO_MS) {
      for (let j = ultimo + 1; j < i; j++) {
        const u = (cs[j].t - cs[ultimo].t) / (cs[i].t - cs[ultimo].t);
        for (let c = 0; c < N_CANALES; c++) {
          if (presenciaDe(c) !== bit) continue;
          const a = datos[ultimo * N_CANALES + c],
            b = datos[i * N_CANALES + c];
          datos[j * N_CANALES + c] = a + (b - a) * u;
        }
        hay[j] |= bit;
      }
    }
    ultimo = i;
  }
}

/** Promedio corto y simétrico: quita el temblor sin atrasar el movimiento. */
function suavizar(d, hay, m) {
  const s = new Float32Array(d.length);
  for (let i = 0; i < m; i++) {
    for (let c = 0; c < N_CANALES; c++) {
      const bit = presenciaDe(c),
        v = d[i * N_CANALES + c];
      if (bit && !(hay[i] & bit)) continue;
      const a = i > 0 && (!bit || hay[i - 1] & bit) ? d[(i - 1) * N_CANALES + c] : v;
      const b = i < m - 1 && (!bit || hay[i + 1] & bit) ? d[(i + 1) * N_CANALES + c] : v;
      s[i * N_CANALES + c] = 0.2 * a + 0.6 * v + 0.2 * b;
    }
  }
  return s;
}

/* ---------- reconstrucción ---------- */

/**
 * Puntos 3D listos para dibujar, en unidades del cuerpo.
 * @typedef {object} Pose3D
 * @property {number[][]} brazos hombro I/D, codo I/D, muñeca I/D
 * @property {number[][] | null} manoI 21 puntos
 * @property {number[][] | null} manoD 21 puntos
 * @property {{pos:number[], ejes:number[][], ojos:number, cara:number[][] | null} | null} cabeza
 *   sin `cara` cuando en ese momento no se vio: así no se repite un gesto viejo
 */

/**
 * Reconstruye la pose en un instante cualquiera, interpolando entre cuadros.
 * @param {Grabacion} g
 * @param {number} cuadro índice con decimales
 * @returns {Pose3D}
 */
export function poseEn(g, cuadro) {
  const x = Math.min(g.n - 1, Math.max(0, cuadro)),
    a = Math.floor(x),
    b = Math.min(g.n - 1, a + 1),
    u = x - a;
  const cerca = u < 0.5 ? a : b,
    hay = g.hay[cerca];
  const v = (c) => {
    const bit = presenciaDe(c);
    if (bit && !(g.hay[a] & bit && g.hay[b] & bit)) return g.datos[cerca * N_CANALES + c];
    const p = g.datos[a * N_CANALES + c];
    return p + (g.datos[b * N_CANALES + c] - p) * u;
  };
  const tres = (c) => [v(c), v(c + 1), v(c + 2)];
  const brazos = [0, 1, 2, 3, 4, 5].map((i) => tres(i * 3));
  const mano = (inicio, w) => {
    const r = [w];
    for (let i = 0; i < 20; i++) {
      const q = tres(inicio + i * 3);
      r.push([w[0] + q[0], w[1] + q[1], w[2] + q[2]]);
    }
    return r;
  };
  let cabeza = null;
  if (hay & HAY.cara) {
    const cara = [];
    for (let i = 0; i < N_CARA; i++)
      cara.push([v(C.cara + i * 2), v(C.cara + i * 2 + 1), g.caraZ[i]]);
    cabeza = {
      pos: tres(C.cabeza),
      ejes: deVector(tres(C.cabeza + 3)),
      ojos: g.ojos || 0.25,
      cara,
    };
  } else {
    // La cabeza no desaparece: se queda donde se vio por última vez, sin gesto.
    const k = cercaConCara(g, cerca);
    if (k >= 0) {
      const d = (c) => [0, 1, 2].map((i) => g.datos[k * N_CANALES + c + i]);
      cabeza = {
        pos: d(C.cabeza),
        ejes: deVector(d(C.cabeza + 3)),
        ojos: g.ojos || 0.25,
        cara: null,
      };
    }
  }
  return {
    brazos,
    manoI: hay & HAY.manoI ? mano(C.manoI, brazos[4]) : null,
    manoD: hay & HAY.manoD ? mano(C.manoD, brazos[5]) : null,
    cabeza,
  };
}

/** Cuadro con cara más cercano, primero hacia atrás. @param {Grabacion} g @param {number} i @returns {number} -1 si no hay */
function cercaConCara(g, i) {
  for (let k = i; k >= 0; k--) if (g.hay[k] & HAY.cara) return k;
  for (let k = i + 1; k < g.n; k++) if (g.hay[k] & HAY.cara) return k;
  return -1;
}

/* ---------- álgebra mínima ---------- */

const resta = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const porEscalar = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const punto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cruz = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const largo = (a) => Math.hypot(a[0], a[1], a[2]);
const unitario = (a) => porEscalar(a, 1 / (largo(a) || 1));

/** Ejes (columnas) → vector de rotación (eje × ángulo). */
export function aVector(x, y, z) {
  // Matriz con columnas x, y, z → cuaternión.
  const [a, d, g] = x,
    [b, e, h] = y,
    [c, f, i] = z,
    tr = a + e + i;
  let w, qx, qy, qz;
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    w = s / 4;
    qx = (h - f) / s;
    qy = (c - g) / s;
    qz = (d - b) / s;
  } else if (a > e && a > i) {
    const s = Math.sqrt(1 + a - e - i) * 2;
    w = (h - f) / s;
    qx = s / 4;
    qy = (b + d) / s;
    qz = (c + g) / s;
  } else if (e > i) {
    const s = Math.sqrt(1 + e - a - i) * 2;
    w = (c - g) / s;
    qx = (b + d) / s;
    qy = s / 4;
    qz = (f + h) / s;
  } else {
    const s = Math.sqrt(1 + i - a - e) * 2;
    w = (d - b) / s;
    qx = (c + g) / s;
    qy = (f + h) / s;
    qz = s / 4;
  }
  if (w < 0) {
    w = -w;
    qx = -qx;
    qy = -qy;
    qz = -qz;
  }
  const sen = Math.hypot(qx, qy, qz);
  if (sen < 1e-7) return [2 * qx, 2 * qy, 2 * qz];
  const k = (2 * Math.atan2(sen, w)) / sen;
  return [qx * k, qy * k, qz * k];
}

/** Vector de rotación → ejes x, y, z. */
export function deVector(v) {
  const ang = largo(v);
  if (ang < 1e-7)
    return [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ];
  const [x, y, z] = porEscalar(v, 1 / ang),
    s = Math.sin(ang),
    c = Math.cos(ang),
    t = 1 - c;
  return [
    [t * x * x + c, t * x * y + s * z, t * x * z - s * y],
    [t * x * y - s * z, t * y * y + c, t * y * z + s * x],
    [t * x * z + s * y, t * y * z - s * x, t * z * z + c],
  ];
}

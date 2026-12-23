/** Formas blandas del cuerpo: tubos que siguen una línea, dedos y palmas. */

import * as THREE from '../../vendor/three/three.module.js';

/** @typedef {number[]} P3 */

export const mezcla = (a, b, t) => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];
export const resta = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const suma = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const cruz = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const largo = (a) => Math.hypot(a[0], a[1], a[2]);
export const unitario = (a) => {
  const l = largo(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const punto = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Piel continua alrededor de una línea. Cada anillo es una elipse con su propio
 * ancho y grueso, así un mismo tubo sirve para un brazo, un cuello o una palma.
 */
export class Tubo {
  /** @param {number} anillos @param {number} lados */
  constructor(anillos, lados) {
    this.n = anillos;
    this.m = lados;
    this.pos = new Float32Array(anillos * lados * 3);
    const idx = [];
    for (let i = 0; i < anillos - 1; i++)
      for (let j = 0; j < lados; j++) {
        const a = i * lados + j,
          b = i * lados + ((j + 1) % lados);
        idx.push(a, b, a + lados, b, b + lados, a + lados);
      }
    this.g = new THREE.BufferGeometry();
    this.g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.g.setIndex(idx);
    this.cos = Array.from({ length: lados }, (_, j) => Math.cos((j / lados) * 2 * Math.PI));
    this.sen = Array.from({ length: lados }, (_, j) => Math.sin((j / lados) * 2 * Math.PI));
  }

  /**
   * @param {P3[]} pts centro de cada anillo
   * @param {number[]} ancho radio en la dirección de `guia`
   * @param {number[]} grueso radio en la otra dirección
   * @param {P3} guia
   */
  poner(pts, ancho, grueso, guia) {
    let u = guia;
    for (let i = 0; i < this.n; i++) {
      const t = unitario(resta(pts[Math.min(this.n - 1, i + 1)], pts[Math.max(0, i - 1)]));
      // La orientación pasa de anillo en anillo sin torcer la piel.
      let v = suma(u, t, -punto(u, t));
      if (largo(v) < 1e-4) v = cruz(t, [0.3, 0.9, 0.2]);
      u = unitario(v);
      const w = cruz(t, u),
        c = pts[i];
      for (let j = 0, k = i * this.m * 3; j < this.m; j++, k += 3) {
        const a = this.cos[j] * ancho[i],
          b = this.sen[j] * grueso[i];
        this.pos[k] = c[0] + u[0] * a + w[0] * b;
        this.pos[k + 1] = c[1] + u[1] * a + w[1] * b;
        this.pos[k + 2] = c[2] + u[2] * a + w[2] * b;
      }
    }
    this.g.getAttribute('position').needsUpdate = true;
    this.g.computeVertexNormals();
  }
}

/* ---------- mano ---------- */

/** Radio de cada dedo, en anchos de hombro. */
const R_DEDO = [0.033, 0.0295, 0.0295, 0.028, 0.0245];
/** Dónde se corta cada falange: más piel en las articulaciones, menos en medio. */
const PASOS = [
  [0.0, 1.05],
  [0.22, 1.0],
  [0.5, 0.95],
  [0.8, 1.0],
];
const PUNTA = [
  [0.45, 0.97],
  [0.7, 0.93],
  [0.86, 0.8],
  [0.97, 0.55],
  [1.03, 0.24],
  [1.045, 0.01],
];
const ANILLOS_DEDO = 2 + PASOS.length * 2 + 2 + PUNTA.length;
const PALMA = [
  // avance hacia los nudillos, ancho y grueso relativos
  [-0.1, 0.0, 0.92],
  [0.06, 0.06, 1.0],
  [0.24, 0.32, 1.06],
  [0.45, 0.66, 1.05],
  [0.66, 0.88, 0.98],
  [0.85, 0.98, 0.9],
  [0.98, 0.98, 0.74],
  [1.05, 0.86, 0.46],
  [1.08, 0.6, 0.04],
];

export class Mano {
  /** @param {THREE.Material} piel @param {THREE.Material} una @param {THREE.Material} borde @param {number} lado 0 izquierda, 1 derecha */
  constructor(piel, una, borde, lado) {
    this.lado = lado;
    /** Dirección del meñique al índice, para orientar el antebrazo. @type {P3} */
    this.traves = [1, 0, 0];
    this.grupo = new THREE.Group();
    this.dedos = R_DEDO.map(() => new Tubo(ANILLOS_DEDO, 12));
    this.palma = new Tubo(PALMA.length, 20);
    this.membrana = new Tubo(5, 12);
    for (const t of [...this.dedos, this.palma, this.membrana]) {
      const m = new THREE.Mesh(t.g, piel),
        b = new THREE.Mesh(t.g, borde);
      m.frustumCulled = b.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      this.grupo.add(m, b);
    }
    this.unas = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 12, 8), una, 5);
    this.unas.frustumCulled = false;
    this.grupo.add(this.unas);
    this.m4 = new THREE.Matrix4();
  }

  /** @param {P3[]} m 21 puntos */
  poner(m) {
    const w = m[0],
      medio = [0, 1, 2].map((i) => (m[5][i] + m[9][i] + m[13][i] + m[17][i]) / 4),
      traves = unitario(resta(m[5], m[17])),
      dorso = unitario(
        this.lado ? cruz(resta(m[5], w), resta(m[17], w)) : cruz(resta(m[17], w), resta(m[5], w)),
      );
    this.traves = traves;

    const ancho = Math.max(0.05, largo(resta(m[5], m[17])) / 2 + 0.024);
    this.palma.poner(
      PALMA.map(([t]) => mezcla(w, medio, t)),
      PALMA.map(([, a]) => 0.056 + (ancho - 0.056) * a),
      PALMA.map(([, , g]) => 0.04 * g),
      traves,
    );

    for (let d = 0; d < 5; d++) this.#dedo(m, d, traves, dorso);
    // La piel entre el pulgar y el índice.
    const a = mezcla(m[1], m[2], 0.55),
      b = mezcla(w, m[5], 0.62);
    this.membrana.poner(
      [0, 0.25, 0.5, 0.75, 1].map((t) => mezcla(a, b, t)),
      [0.02, 0.044, 0.05, 0.05, 0.03],
      [0.018, 0.031, 0.033, 0.033, 0.02],
      unitario(resta(m[2], w)),
    );
    this.unas.instanceMatrix.needsUpdate = true;
  }

  #dedo(m, d, traves, dorsoMano) {
    // El pulgar está girado: su uña mira en parte hacia un lado.
    const dorso = d ? dorsoMano : unitario(suma(dorsoMano, traves, 0.9));
    const r = R_DEDO[d],
      j = [1, 2, 3, 4].map((k) => m[d * 4 + k]),
      // El pulgar nace junto a la muñeca; los demás, dentro de la palma.
      raiz = mezcla(m[0], j[0], d ? 0.7 : 0.25);
    /** @type {P3[]} */
    const pts = [],
      /** @type {number[]} */ rs = [];
    const pon = (p, k) => {
      pts.push(p);
      rs.push(r * k);
    };
    pon(raiz, d ? 0.7 : 1.1);
    pon(mezcla(raiz, j[0], 0.6), d ? 1.0 : 1.4);
    for (let b = 0; b < 2; b++) {
      const base = d || b ? 1 - b * 0.05 : 1.22;
      for (const [t, k] of PASOS) {
        let p = mezcla(j[b], j[b + 1], t);
        // La articulación se redondea hacia adentro del doblez.
        if (!t) p = mezcla(p, mezcla(b ? j[b - 1] : raiz, j[b + 1], 0.5), 0.08);
        pon(p, k * base);
      }
    }
    pon(mezcla(j[2], mezcla(j[1], j[3], 0.5), 0.08), 0.96);
    pon(mezcla(j[2], j[3], 0.2), 0.94);
    for (const [t, k] of PUNTA) pon(mezcla(j[2], j[3], t), k * 0.93);
    const guia = d ? traves : unitario(cruz(resta(j[1], j[0]), dorso));
    this.dedos[d].poner(pts, rs, rs, guia);

    // Uña: sobre la última falange, del lado del dorso.
    const y = unitario(resta(j[3], j[2]));
    let x = d ? traves : guia;
    x = unitario(suma(x, y, -punto(x, y)));
    let z = cruz(x, y);
    if (punto(z, d ? this.#haciaDorso(m, d, dorso) : dorso) < 0) z = [-z[0], -z[1], -z[2]];
    const c = suma(mezcla(j[2], j[3], 0.74), z, r * 0.6),
      k = r * 0.93;
    this.m4.set(
      x[0] * k * 0.68,
      y[0] * k * 0.95,
      z[0] * k * 0.4,
      c[0],
      x[1] * k * 0.68,
      y[1] * k * 0.95,
      z[1] * k * 0.4,
      c[1],
      x[2] * k * 0.68,
      y[2] * k * 0.95,
      z[2] * k * 0.4,
      c[2],
      0,
      0,
      0,
      1,
    );
    this.unas.setMatrixAt(d, this.m4);
  }

  /** Hacia dónde mira el dorso en la punta: gira con cada falange al doblar el dedo. */
  #haciaDorso(m, d, dorso) {
    const i = d * 4 + 1;
    let n = dorso,
      antes = unitario(resta(m[i], m[0]));
    for (const k of [0, 1, 2]) {
      const t = unitario(resta(m[i + k + 1], m[i + k])),
        eje = cruz(antes, t),
        s = largo(eje),
        c = punto(antes, t);
      if (s > 1e-4) {
        const e = unitario(eje),
          p = punto(e, n) * (1 - c),
          v = cruz(e, n);
        n = [0, 1, 2].map((q) => n[q] * c + v[q] * s + e[q] * p);
      }
      antes = t;
    }
    return n;
  }
}

/** Muestra una articulación suavizada: hombro–codo–muñeca. @param {P3} a @param {P3} b @param {P3} c @param {number[]} ts de 0 a 2 */
export const codo = (a, b, c, ts) =>
  ts.map((t) => {
    const d = Math.abs(t - 1),
      p = t < 1 ? mezcla(a, b, t) : mezcla(b, c, t - 1);
    return d < 0.2
      ? mezcla(p, mezcla(mezcla(a, b, 0.8), mezcla(b, c, 0.2), 0.5), 0.35 * (1 - d / 0.2))
      : p;
  });

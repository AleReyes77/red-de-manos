/**
 * Cabeza humana. El rostro es una malla de piel que se deforma con los puntos
 * que llegan en el mensaje; cráneo, orejas y pelo la completan. Todo se mide en
 * distancias entre ojos, con el origen en el entrecejo.
 */

import * as THREE from '../../vendor/three/three.module.js';
import { CARA, CARA_RANGO, N_CARA } from '../core/skeleton.js';
import { mezcla, suma } from './cuerpo.js';
import { OVALO, PUNTOS, TRIANGULOS } from './rostro.js';

/** @typedef {number[]} P3 */

const N_ROSTRO = PUNTOS.length / 3;
/** @type {P3[]} */
const BASE = Array.from({ length: N_ROSTRO }, (_, i) =>
  [0, 1, 2].map((k) => PUNTOS[i * 3 + k] / 1000),
);

/** Centro y radios del cráneo. */
const CRANEO = { c: [0, 0.2, -1.03], r: [0.83, 1.08, 1.03] };
const ANILLOS = 14;

/** Contornos de los ojos: de la comisura de afuera a la de adentro. */
const PARPADOS = [
  {
    arriba: [33, 246, 161, 160, 159, 158, 157, 173, 133],
    abajo: [33, 7, 163, 144, 145, 153, 154, 155, 133],
  },
  {
    arriba: [263, 466, 388, 387, 386, 385, 384, 398, 362],
    abajo: [263, 249, 390, 373, 374, 380, 381, 382, 362],
  },
];
/** Bordes de cada ceja, de afuera hacia adentro. */
const CEJAS = [
  { arriba: [70, 63, 105, 66, 107], abajo: [46, 53, 52, 65, 55] },
  { arriba: [300, 293, 334, 296, 336], abajo: [276, 283, 282, 295, 285] },
];
/** Los labios, en cuatro contornos: de la piel a la boca. */
const LABIOS = [
  [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185],
  [76, 77, 90, 180, 85, 16, 315, 404, 320, 307, 306, 408, 304, 303, 302, 11, 72, 73, 74, 184],
  [62, 96, 89, 179, 86, 15, 316, 403, 319, 325, 292, 407, 272, 271, 268, 12, 38, 41, 42, 183],
  [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191],
];

const R_OJO = 0.2;
const R_IRIS = 0.078;

const suaveEntre = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/* ---------- deformación ---------- */

/** Puntos que mandan: los del mensaje (sin los iris) y anclas que no se mueven. */
const GUIAS = [];
Object.entries(CARA).forEach(([parte, idx]) => {
  if (parte === 'iris') return;
  idx.forEach((v, k) => GUIAS.push({ v, dato: CARA_RANGO[parte][0] + k }));
});
const ANCLAS = [10, 109, 338, 54, 284, 127, 356, 234, 454];

/**
 * Reparte el movimiento de unos pocos puntos por toda la piel. El reparto se
 * calcula una sola vez: después cada cuadro es una multiplicación.
 * @returns {Float32Array} N_ROSTRO × GUIAS.length pesos
 */
function pesosDePiel() {
  const c = [...GUIAS.map((g) => BASE[g.v]), ...ANCLAS.map((v) => BASE[v])],
    n = c.length;
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  // [A | I] → [I | A⁻¹]
  const m = c.map((p, i) => {
    const f = new Float64Array(n * 2);
    for (let j = 0; j < n; j++) f[j] = d(p, c[j]) - (i === j ? 0.012 : 0);
    f[n + i] = 1;
    return f;
  });
  for (let k = 0; k < n; k++) {
    let mejor = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(m[i][k]) > Math.abs(m[mejor][k])) mejor = i;
    [m[k], m[mejor]] = [m[mejor], m[k]];
    const p = m[k][k];
    for (let j = k; j < n * 2; j++) m[k][j] /= p;
    for (let i = 0; i < n; i++) {
      const f = m[i][k];
      if (i !== k && f) for (let j = k; j < n * 2; j++) m[i][j] -= f * m[k][j];
    }
  }
  const g = GUIAS.length,
    r = new Float32Array(N_ROSTRO * g);
  for (let v = 0; v < N_ROSTRO; v++) {
    const f = c.map((p) => d(BASE[v], p));
    for (let j = 0; j < g; j++) {
      let s = 0;
      for (let i = 0; i < n; i++) s += f[i] * m[i][n + j];
      r[v * g + j] = s;
    }
  }
  return r;
}

/**
 * En labios y párpados el borde de arriba casi toca al de abajo, y el reparto
 * general los confunde. Ahí cada punto intermedio sigue a sus vecinos del mismo
 * borde. @type {{v: number, a: number, b: number, t: number}[]}
 */
const INTERMEDIOS = [];
/** Capas de los labios entre el borde de afuera y el de adentro. */
const CAPAS = [
  { capa: 1, t: 0.4 },
  { capa: 2, t: 0.8 },
];
{
  const manda = new Set(GUIAS.map((g) => g.v)),
    lados = [
      LABIOS[0],
      LABIOS[3],
      ...PARPADOS.map((p) => [...p.arriba, ...p.abajo.slice(1, -1).reverse()]),
    ];
  for (const c of lados) {
    const n = c.length,
      paso = c.map((v, i) => {
        const w = BASE[c[(i + 1) % n]];
        return Math.hypot(BASE[v][0] - w[0], BASE[v][1] - w[1], BASE[v][2] - w[2]);
      });
    c.forEach((v, i) => {
      if (manda.has(v)) return;
      let antes = 0,
        despues = 0,
        a = i,
        b = i;
      do antes += paso[(a = (a - 1 + n) % n)];
      while (!manda.has(c[a]));
      do {
        despues += paso[b];
        b = (b + 1) % n;
      } while (!manda.has(c[b]));
      INTERMEDIOS.push({ v, a: c[a], b: c[b], t: antes / (antes + despues) });
    });
  }
}

/* ---------- pelo ---------- */

/** Pelo corto y peinado: grueso arriba, pegado a los lados, con mechones. */
function geometriaPelo() {
  const A = 96,
    B = 30,
    pos = [],
    uv = [],
    tono = [],
    idx = [];
  const { c, r } = CRANEO,
    rad = Math.PI / 180;
  // Hasta dónde baja el pelo según hacia dónde se mire: frente, sien, patilla, nuca.
  const borde = [
    [0, 60],
    [18, 59],
    [36, 61],
    [50, 69],
    [62, 82],
    [71, 100],
    [80, 103],
    [87, 82],
    [106, 82],
    [118, 112],
    [140, 125],
    [180, 127],
  ];
  const limite = (g) => {
    const x = Math.abs(g);
    let i = 0;
    while (i < borde.length - 2 && x > borde[i + 1][0]) i++;
    const [x0, y0] = borde[i],
      [x1, y1] = borde[i + 1];
    return y0 + (y1 - y0) * suaveEntre(x0, x1, x);
  };
  for (let j = 0; j <= B; j++)
    for (let i = 0; i <= A; i++) {
      const g = (i / A) * 360 - 180,
        // Más puntos cerca del borde, donde el pelo cambia más.
        t = 1 - (1 - j / B) ** 1.5,
        lim = limite(g) + 1.1 * Math.sin(g * 0.41 + 1) * Math.sin(g * 0.17),
        f = lim * t,
        falta = lim - f,
        // En la coronilla todas las direcciones se juntan: ahí nada depende del ángulo.
        abierto = suaveEntre(0, 34, f);
      const frente = suaveEntre(80, 20, Math.abs(g)) * abierto,
        lado = suaveEntre(48, 92, f) * suaveEntre(25, 75, Math.abs(g)),
        raya = Math.exp(-(((g - 26) / 8) ** 2)) * suaveEntre(8, 36, f) * frente;
      const alto =
        (0.115 + 0.07 * frente - 0.075 * lado - 0.055 * raya) *
        suaveEntre(-2, 26 - 10 * frente, falta) ** 0.8;
      // Mechones que se peinan hacia un lado desde la raya.
      const peinado = g + (g > 26 ? -1 : 1) * f * 0.32 * frente,
        mechon =
          (0.017 * Math.sin(peinado * 0.31 + 0.6) +
            0.011 * Math.sin(peinado * 0.83 + 2) +
            0.006 * Math.sin(peinado * 1.9)) *
          suaveEntre(0, 16, falta) *
          abierto *
          (1 - 0.6 * lado);
      const k = 1.004 + alto + mechon,
        q = f * rad,
        a = g * rad;
      const n = [Math.sin(q) * Math.sin(a), Math.cos(q), Math.sin(q) * Math.cos(a)];
      pos.push(c[0] + n[0] * r[0] * k, c[1] + n[1] * r[1] * k, c[2] + n[2] * r[2] * k);
      uv.push(peinado / 360, f / 128);
      // El nacimiento del pelo se desvanece sobre la piel.
      const v = 0.82 + 0.3 * suaveEntre(-0.03, 0.03, mechon);
      tono.push(v, v, v, suaveEntre(0, 5.5, falta));
    }
  for (let j = 0; j < B; j++)
    for (let i = 0; i < A; i++) {
      const a = j * (A + 1) + i;
      idx.push(a, a + A + 1, a + 1, a + 1, a + A + 1, a + A + 2);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(tono, 4));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const lienzo = (w, h) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, x: /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')) };
};
/** Azar que siempre da lo mismo: el avatar no cambia de un día a otro. */
const azar = (s) => () => {
  s = (s * 1103515245 + 12345) & 0x7fffffff;
  return s / 0x7fffffff;
};

/** Hebras en escala de grises; el color lo pone el material. */
function texturaPelo() {
  const { c, x } = lienzo(1024, 256),
    r = azar(7);
  x.fillStyle = '#b9b9b9';
  x.fillRect(0, 0, 1024, 256);
  for (let i = 0; i < 2600; i++) {
    const v = Math.round(110 + r() * 145),
      px = r() * 1024,
      py = r() * 256;
    x.strokeStyle = `rgba(${v},${v},${v},.45)`;
    x.lineWidth = 0.6 + r() * 1.6;
    x.beginPath();
    x.moveTo(px, py);
    x.quadraticCurveTo(px + (r() - 0.5) * 10, py + 30, px + (r() - 0.5) * 16, py + 50 + r() * 60);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Pelitos de la ceja con bordes difusos. */
function texturaCeja() {
  const { c, x } = lienzo(256, 64),
    r = azar(3);
  for (let i = 0; i < 420; i++) {
    const t = r(),
      px = 6 + t * 240,
      // Más tupida en el centro y más fina hacia la sien (izquierda).
      mitad = 10 + 15 * suaveEntre(0, 0.5, t) * (1 - 0.35 * suaveEntre(0.8, 1, t)),
      py = 32 + (r() + r() - 1) * mitad;
    x.strokeStyle = `rgba(255,255,255,${0.35 + r() * 0.45})`;
    x.lineWidth = 1 + r() * 1.4;
    x.beginPath();
    x.moveTo(px, py + 5);
    x.lineTo(px - 9 - r() * 9, py - 6 + (r() - 0.5) * 6);
    x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** El ojo visto de frente: esclerótica con sombra en el borde, iris y pupila. */
function texturaOjo() {
  const L = 512,
    { c, x } = lienzo(L, L),
    r = azar(11),
    m = L / 2,
    ir = (R_IRIS / R_OJO) * m;
  const f = x.createRadialGradient(m, m, ir, m, m, m);
  f.addColorStop(0, '#f6f1ea');
  f.addColorStop(0.45, '#eee5dc');
  f.addColorStop(0.8, '#cfb7aa');
  f.addColorStop(1, '#a98a7c');
  x.fillStyle = f;
  x.fillRect(0, 0, L, L);
  const g = x.createRadialGradient(m, m, ir * 0.3, m, m, ir);
  g.addColorStop(0, '#6a3f22');
  g.addColorStop(0.55, '#4a2a16');
  g.addColorStop(0.86, '#2c180d');
  g.addColorStop(1, '#160c07');
  x.fillStyle = g;
  x.beginPath();
  x.arc(m, m, ir, 0, 7);
  x.fill();
  for (let i = 0; i < 90; i++) {
    const a = r() * 6.283,
      d = ir * (0.45 + r() * 0.1),
      e = ir * (0.7 + r() * 0.2);
    x.strokeStyle = `rgba(${150 + r() * 50},${95 + r() * 30},55,.28)`;
    x.lineWidth = 1.5;
    x.beginPath();
    x.moveTo(m + Math.cos(a) * d, m + Math.sin(a) * d);
    x.lineTo(m + Math.cos(a) * e, m + Math.sin(a) * e);
    x.stroke();
  }
  x.fillStyle = '#070403';
  x.beginPath();
  x.arc(m, m, ir * 0.42, 0, 7);
  x.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Casquete delantero del ojo con la textura puesta de frente. */
function geometriaOjo() {
  const g = new THREE.SphereGeometry(R_OJO, 32, 20, 0, Math.PI * 2, 0, Math.PI * 0.55);
  g.rotateX(Math.PI / 2);
  const p = g.getAttribute('position'),
    u = g.getAttribute('uv');
  for (let i = 0; i < p.count; i++)
    u.setXY(i, p.getX(i) / R_OJO / 2 + 0.5, p.getY(i) / R_OJO / 2 + 0.5);
  return g;
}

/** Oreja: un disco con relieve (borde enrollado, pliegue y hueco). @param {number} lado -1 izquierda de la imagen, 1 derecha */
function geometriaOreja(lado) {
  const A = 40,
    B = 12,
    pos = [],
    idx = [],
    tono = [];
  for (let j = 0; j <= B; j++)
    for (let i = 0; i < A; i++) {
      const a = (i / A) * 2 * Math.PI,
        t = j / B,
        s = Math.sin(a),
        // a = 0 mira hacia atrás; arriba es ancha y abajo termina en lóbulo.
        rx = 0.145 * (1 + 0.16 * s) * (Math.cos(a) < 0 ? 0.8 : 1.12),
        ry = 0.27 * (s < 0 ? 0.98 : 1);
      const atras = suaveEntre(-0.55, 0.1, Math.cos(a) + 0.35 * s),
        lobulo = suaveEntre(-0.55, -0.9, s);
      const borde = Math.exp(-(((t - 0.9) / 0.1) ** 2)) * atras * (1 - lobulo),
        pliegue = Math.exp(-(((t - 0.62) / 0.11) ** 2)) * atras * 0.75 * (1 - lobulo),
        hueco = Math.exp(-((t / 0.42) ** 2)) * (1 - lobulo * 0.5);
      const alto = 0.05 * borde + 0.045 * pliegue - 0.075 * hueco + 0.018 * lobulo - 0.05 * t ** 10;
      pos.push(lado * alto, s * ry * t, -Math.cos(a) * rx * t);
      const v = 1 - 0.42 * hueco - 0.16 * Math.exp(-(((t - 0.76) / 0.07) ** 2)) * atras;
      tono.push(v, v * (1 - 0.05 * hueco), v * (1 - 0.06 * hueco));
    }
  for (let j = 0; j < B; j++)
    for (let i = 0; i < A; i++) {
      const a = j * A + i,
        b = j * A + ((i + 1) % A);
      if (lado > 0) idx.push(a, b, a + A, b, b + A, a + A);
      else idx.push(a, a + A, b, b, a + A, b + A);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(tono, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Franja que se dibuja entre dos líneas de puntos (cejas, pestañas). */
class Franja {
  /** @param {number} n @param {THREE.Material} mat */
  constructor(n, mat) {
    this.n = n;
    this.pos = new Float32Array(n * 6);
    const uv = [],
      idx = [];
    for (let i = 0; i < n; i++) uv.push(i / (n - 1), 1, i / (n - 1), 0);
    for (let i = 0; i < n - 1; i++)
      idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute(new Array(n * 2).fill([0, 0, 1]).flat(), 3),
    );
    g.setIndex(idx);
    this.malla = new THREE.Mesh(g, mat);
    this.malla.frustumCulled = false;
    this.g = g;
  }
  /** @param {(i: number) => [P3, P3]} f borde de arriba y de abajo en cada paso */
  poner(f) {
    for (let i = 0; i < this.n; i++) {
      const [a, b] = f(i);
      this.pos.set(a, i * 6);
      this.pos.set(b, i * 6 + 3);
    }
    this.g.getAttribute('position').needsUpdate = true;
  }
}

/** Curva suave por varios puntos. @param {P3[]} p @param {number} t de 0 a 1 */
function curva(p, t) {
  const x = t * (p.length - 1),
    i = Math.min(p.length - 2, Math.floor(x)),
    u = x - i,
    q = (k) => p[Math.min(p.length - 1, Math.max(0, k))],
    [a, b, c, d] = [q(i - 1), q(i), q(i + 1), q(i + 2)];
  return [0, 1, 2].map(
    (k) =>
      0.5 *
      (2 * b[k] +
        (c[k] - a[k]) * u +
        (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u +
        (3 * b[k] - a[k] - 3 * c[k] + d[k]) * u ** 3),
  );
}

/* ---------- cabeza ---------- */

export class Cabeza {
  /** @param {{piel: any, pelo: any}} mat materiales compartidos con el cuerpo */
  constructor(mat) {
    this.grupo = new THREE.Group();
    this.grupo.matrixAutoUpdate = false;
    this.pesos = pesosDePiel();
    const k = this.#piel(mat.piel);
    this.herencia = k.herencia;
    this.extra = k.extra;
    this.bordes = k.bordes;
    this.n = k.n;
    this.posPiel = k.posPiel;
    this.gPiel = k.gPiel;
    this.matPiel = k.matPiel;
    this.tono = '';

    mat.pelo.map = texturaPelo();
    mat.pelo.bumpMap = mat.pelo.map;
    mat.pelo.bumpScale = 1.6;
    mat.pelo.vertexColors = mat.pelo.transparent = true;
    const pelo = new THREE.Mesh(geometriaPelo(), mat.pelo);
    pelo.castShadow = true;
    this.grupo.add(pelo);

    for (const l of [-1, 1]) {
      const o = new THREE.Mesh(geometriaOreja(l), this.matPiel);
      o.position.set(l * 0.885, -0.18, -0.99);
      // La oreja se abre un poco hacia adelante y se inclina hacia atrás.
      o.rotation.set(-0.14, l * 0.4, l * -0.03);
      o.scale.setScalar(0.94);
      this.grupo.add(o);
    }

    const ojoMat = new THREE.MeshStandardMaterial({ map: texturaOjo(), roughness: 0.22 }),
      brilloMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.85,
      }),
      geoOjo = geometriaOjo(),
      geoBrillo = new THREE.CircleGeometry(0.014, 12);
    this.ojos = [0, 1].map(() => {
      const o = new THREE.Mesh(geoOjo, ojoMat),
        b = new THREE.Mesh(geoBrillo, brilloMat);
      this.grupo.add(o, b);
      return { o, b };
    });

    this.matCeja = new THREE.MeshLambertMaterial({
      map: texturaCeja(),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const pestana = new THREE.MeshBasicMaterial({ color: 0x140c09, side: THREE.DoubleSide });
    this.cejas = CEJAS.map(() => new Franja(16, this.matCeja));
    this.pestanas = PARPADOS.map(() => new Franja(17, pestana));
    for (const f of [...this.cejas, ...this.pestanas]) this.grupo.add(f.malla);
    for (const f of this.cejas) f.malla.renderOrder = 2;

    const b = this.#boca();
    this.posBoca = b.posBoca;
    this.gBoca = b.gBoca;
    this.dientesA = b.dientesA;
    this.dientesB = b.dientesB;
    this.lengua = b.lengua;
    /** @type {P3[]} */
    this.p = BASE.map((q) => [...q]);
  }

  /** Rostro y cráneo en una sola malla, para que no se note la unión. */
  #piel(base) {
    const { c, r } = CRANEO;
    /** @type {{v: number, k: number}[]} de quién hereda movimiento cada punto del cráneo */
    const herencia = [];
    /** @type {P3[]} */
    const extra = [];
    const dir = (p) => {
      const q = [0, 1, 2].map((i) => (p[i] - c[i]) / r[i]),
        l = Math.hypot(...q);
      return q.map((x) => x / l);
    };
    const polo = [0, 0.05, -1],
      idx = [...TRIANGULOS];
    // Cada punto del contorno sigue un arco por el cráneo hasta la nuca.
    for (let j = 1; j <= ANILLOS; j++)
      for (const v of OVALO) {
        const p = BASE[v],
          d0 = dir(p),
          cosA = Math.min(1, Math.max(-1, d0[0] * polo[0] + d0[1] * polo[1] + d0[2] * polo[2])),
          a = Math.acos(cosA),
          t = (j / ANILLOS) ** 1.12;
        const d = [0, 1, 2].map(
          (i) => (Math.sin((1 - t) * a) * d0[i] + Math.sin(t * a) * polo[i]) / Math.sin(a),
        );
        // Lo que el rostro sobresale del cráneo (la mandíbula) se apaga hacia atrás.
        const k = (1 - suaveEntre(0, 0.62, t)) ** 1.3;
        extra.push(
          [0, 1, 2].map((i) => {
            const enCraneo = c[i] + d[i] * r[i],
              sobra = p[i] - (c[i] + d0[i] * r[i]);
            return enCraneo + sobra * k;
          }),
        );
        herencia.push({ v, k });
      }
    const nO = OVALO.length;
    for (let j = 0; j < ANILLOS; j++)
      for (let i = 0; i < nO; i++) {
        const q = (jj, ii) => (jj ? N_ROSTRO + (jj - 1) * nO + (ii % nO) : OVALO[ii % nO]);
        idx.push(q(j, i), q(j, i + 1), q(j + 1, i), q(j, i + 1), q(j + 1, i + 1), q(j + 1, i));
      }

    // Borde interior de los párpados: cierra la rendija entre la piel y el ojo.
    const bordes = PARPADOS.map(({ arriba, abajo }) => {
      const anillo = [...arriba, ...abajo.slice(1, -1).reverse()],
        ini = N_ROSTRO + extra.length;
      anillo.forEach((v) => {
        extra.push([...BASE[v]]);
        herencia.push({ v, k: 1 });
      });
      anillo.forEach((v, i) => {
        const w = anillo[(i + 1) % anillo.length],
          a = ini + i,
          b = ini + ((i + 1) % anillo.length);
        idx.push(v, a, w, w, a, b, v, w, a, w, b, a);
      });
      return { anillo, ini };
    });

    const n = N_ROSTRO + extra.length,
      posPiel = new Float32Array(n * 3);
    BASE.forEach((p, i) => posPiel.set(p, i * 3));
    extra.forEach((p, i) => posPiel.set(p, (N_ROSTRO + i) * 3));
    const gPiel = new THREE.BufferGeometry();
    gPiel.setAttribute('position', new THREE.BufferAttribute(posPiel, 3));
    gPiel.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    gPiel.setIndex(idx);
    const matPiel = base.clone();
    matPiel.vertexColors = true;
    const m = new THREE.Mesh(gPiel, matPiel);
    m.castShadow = m.receiveShadow = true;
    m.frustumCulled = false;
    this.grupo.add(m);
    return { herencia, extra, bordes, n, posPiel, gPiel, matPiel };
  }

  /** Interior de la boca, dientes y lengua: se ven solo al abrirla. */
  #boca() {
    const n = LABIOS[3].length;
    const posBoca = new Float32Array((n * 2 + 1) * 3);
    const gBoca = new THREE.BufferGeometry(),
      idx = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      idx.push(i, j, n + i, j, n + j, n + i, n + i, n + j, n * 2);
    }
    gBoca.setAttribute('position', new THREE.BufferAttribute(posBoca, 3));
    gBoca.setIndex(idx);
    const m = new THREE.Mesh(
      gBoca,
      new THREE.MeshBasicMaterial({ color: 0x2a0a0c, side: THREE.DoubleSide }),
    );
    m.frustumCulled = false;

    // Una fila de dientes: tira curva con separaciones pintadas.
    const { c, x } = lienzo(256, 32);
    x.fillStyle = '#efe7da';
    x.fillRect(0, 0, 256, 32);
    x.fillStyle = 'rgba(90,60,45,.5)';
    for (const p of [18, 42, 68, 97, 127, 157, 186, 212, 236]) x.fillRect(p, 0, 2.4, 32);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshStandardMaterial({
      map: t,
      roughness: 0.35,
      side: THREE.DoubleSide,
    });
    const arco = (alto) => {
      const q = new THREE.CylinderGeometry(0.235, 0.225, alto, 24, 1, true, -1.25, 2.5);
      return new THREE.Mesh(q, mat);
    };
    const dientesA = arco(0.105);
    const dientesB = arco(0.08);
    const lengua = new THREE.Mesh(
      new THREE.SphereGeometry(1, 18, 12),
      new THREE.MeshStandardMaterial({ color: 0xa5484d, roughness: 0.5 }),
    );
    lengua.scale.set(0.17, 0.05, 0.2);
    this.grupo.add(m, dientesA, dientesB, lengua);
    return { posBoca, gBoca, dientesA, dientesB, lengua };
  }

  /** Labios, mejillas y sombras según el tono de piel. @param {string} piel */
  tenir(piel) {
    if (piel === this.tono) return;
    this.tono = piel;
    const p = new THREE.Color(piel),
      col = this.gPiel.getAttribute('color');
    this.matPiel.color.copy(p);
    const f = Array.from({ length: this.n }, () => [1, 1, 1]);
    /** Acerca el color de un punto a otro color. */
    const hacia = (i, c, k) => {
      const q = [c.r / p.r, c.g / p.g, c.b / p.b];
      f[i] = f[i].map((v, j) => v + (q[j] - v) * k);
    };
    const labio = p.clone().lerp(new THREE.Color('#8e2f35'), 0.5),
      rubor = p.clone().lerp(new THREE.Color('#b4473c'), 0.35),
      sombra = p.clone().multiplyScalar(0.62);
    LABIOS.forEach((a, j) => a.forEach((i) => hacia(i, labio, [0.4, 0.95, 1, 0.9][j])));
    for (let i = 0; i < N_ROSTRO; i++) {
      const [x, y, z] = BASE[i],
        ax = Math.abs(x);
      if (z > -0.7)
        hacia(i, rubor, 0.5 * Math.exp(-(((ax - 0.48) / 0.2) ** 2 + ((y + 0.42) / 0.17) ** 2)));
      hacia(i, rubor, 0.35 * Math.exp(-((ax / 0.13) ** 2 + ((y + 0.5) / 0.12) ** 2)));
      // Bajo la nariz, bajo el labio y en la cuenca de los ojos hay menos luz.
      hacia(i, sombra, 0.55 * Math.exp(-(((ax - 0.075) / 0.05) ** 2 + ((y + 0.565) / 0.03) ** 2)));
      hacia(i, sombra, 0.25 * Math.exp(-((ax / 0.16) ** 2 + ((y + 0.98) / 0.05) ** 2)));
      hacia(i, sombra, 0.28 * Math.exp(-(((ax - 0.2) / 0.08) ** 2 + ((y - 0.0) / 0.07) ** 2)));
    }
    for (const { arriba } of PARPADOS) arriba.forEach((i) => hacia(i, sombra, 0.45));
    for (const { anillo, ini } of this.bordes)
      anillo.forEach((_, i) => hacia(ini + i, sombra, 0.6));
    f.forEach((c, i) => col.setXYZ(i, c[0], c[1], c[2]));
    col.needsUpdate = true;
  }

  /**
   * @param {{pos: number[], ejes: number[][], ojos: number, cara: number[][] | null}} c
   * @param {{piel: string, pelo: string}} a
   */
  poner({ pos, ejes, ojos: e, cara }, a) {
    this.tenir(a.piel);
    this.matCeja.color.set(a.pelo);
    const [x, y, z] = ejes;
    this.grupo.matrix.set(
      x[0] * e,
      y[0] * e,
      z[0] * e,
      pos[0],
      x[1] * e,
      y[1] * e,
      z[1] * e,
      pos[1],
      x[2] * e,
      y[2] * e,
      z[2] * e,
      pos[2],
      0,
      0,
      0,
      1,
    );
    this.grupo.matrixWorldNeedsUpdate = true;
    this.#deformar(cara && cara.length === N_CARA ? cara : null);
  }

  #deformar(cara) {
    const g = GUIAS.length,
      mx = new Float32Array(g),
      my = new Float32Array(g),
      mz = new Float32Array(g);
    if (cara)
      GUIAS.forEach(({ v, dato }, j) => {
        mx[j] = cara[dato][0] - BASE[v][0];
        my[j] = cara[dato][1] - BASE[v][1];
        // La profundidad de una sola cámara es imprecisa: se toma la mitad.
        mz[j] = Math.max(-0.12, Math.min(0.12, (cara[dato][2] - BASE[v][2]) * 0.5));
      });
    const { p, pesos, posPiel } = this,
      mov = /** @type {P3[]} */ ([]);
    for (let v = 0; v < N_ROSTRO; v++) {
      let a = 0,
        b = 0,
        c = 0;
      if (cara)
        for (let j = 0, k = v * g; j < g; j++, k++) {
          const w = pesos[k];
          a += w * mx[j];
          b += w * my[j];
          c += w * mz[j];
        }
      mov.push([a, b, c]);
    }
    for (const { v, a, b, t } of INTERMEDIOS) mov[v] = mezcla(mov[a], mov[b], t);
    for (const { capa, t } of CAPAS)
      LABIOS[capa].forEach((v, i) => {
        mov[v] = mezcla(mov[LABIOS[0][i]], mov[LABIOS[3][i]], t);
      });
    for (let v = 0; v < N_ROSTRO; v++) {
      p[v] = suma(BASE[v], mov[v]);
      posPiel.set(p[v], v * 3);
    }
    this.extra.forEach((q, i) => {
      const { v, k } = this.herencia[i],
        m = mov[v];
      for (let j = 0; j < 3; j++) posPiel[(N_ROSTRO + i) * 3 + j] = q[j] + m[j] * k;
    });

    PARPADOS.forEach((par, i) => this.#ojo(par, i, cara));
    this.#ponerBoca();
    this.#cejas();
    this.gPiel.getAttribute('position').needsUpdate = true;
    this.gPiel.computeVertexNormals();
  }

  #ojo({ arriba, abajo }, i, cara) {
    const p = this.p,
      a = p[arriba[0]],
      b = p[arriba[8]],
      s = p[arriba[4]],
      d = p[abajo[4]];
    const cx = (a[0] + b[0]) / 2,
      cy = (a[1] + b[1]) / 2,
      cz = BASE[arriba[4]][2] - 0.03 - R_OJO;
    const { o, b: brillo } = this.ojos[i];
    o.position.set(cx, cy, cz);
    // La mirada: el iris va adonde se vio, sin dar la vuelta.
    let gx = 0,
      gy = 0;
    if (cara) {
      const q = cara[CARA_RANGO.iris[0] + i];
      gx = Math.max(-0.1, Math.min(0.1, q[0] - cx));
      gy = Math.max(-0.07, Math.min(0.07, q[1] - cy));
    }
    o.rotation.set(-Math.asin(gy / R_OJO), Math.asin(gx / R_OJO), 0);
    const bx = gx - 0.024,
      by = gy + 0.028;
    brillo.position.set(cx + bx, cy + by, cz + Math.sqrt(R_OJO ** 2 - bx * bx - by * by) + 0.003);
    brillo.visible = s[1] - d[1] > 0.06;

    // El borde interior del párpado se apoya en el ojo.
    const { anillo, ini } = this.bordes[i];
    anillo.forEach((v, k) => {
      const q = p[v],
        dx = q[0] - cx,
        dy = q[1] - cy,
        r2 = dx * dx + dy * dy,
        zz = r2 < R_OJO ** 2 * 0.95 ? cz + Math.sqrt(R_OJO ** 2 - r2) : q[2] - 0.05;
      this.posPiel.set([q[0] - dx * 0.02, q[1], Math.min(q[2] - 0.004, zz - 0.006)], (ini + k) * 3);
    });

    const linea = arriba.map((v) => p[v]);
    this.pestanas[i].poner((k) => {
      const t = k / 16,
        q = curva(linea, t),
        g = 0.007 + 0.013 * Math.sin(Math.PI * Math.min(1, t * 0.9 + 0.1)) ** 0.7,
        fuera = 0.016 * (1 - t) ** 3 * (i ? 1 : -1);
      return [
        [q[0] + fuera, q[1] + g, q[2] + 0.012],
        [q[0], q[1] - 0.005, q[2] + 0.016],
      ];
    });
  }

  #cejas() {
    CEJAS.forEach(({ arriba, abajo }, i) => {
      const A = arriba.map((v) => this.p[v]),
        B = abajo.map((v) => this.p[v]);
      this.cejas[i].poner((k) => {
        const t = k / 15,
          a = curva(A, t),
          b = curva(B, t);
        // Un poco más gruesa que la piel que cubre, para que se lea de lejos.
        const alto = (a[1] - b[1]) * 0.18;
        return [
          [a[0], a[1] + alto, a[2] + 0.028],
          [b[0], b[1] - alto, b[2] + 0.028],
        ];
      });
    });
  }

  #ponerBoca() {
    const n = LABIOS[3].length,
      p = this.p,
      q = LABIOS[3].map((v) => p[v]);
    const c = [0, 1, 2].map((k) => q.reduce((s, x) => s + x[k], 0) / n);
    q.forEach((x, i) => {
      this.posBoca.set(x, i * 3);
      this.posBoca.set(
        [c[0] + (x[0] - c[0]) * 0.9, c[1] + (x[1] - c[1]) * 1.15, x[2] - 0.2],
        (n + i) * 3,
      );
    });
    this.posBoca.set([c[0], c[1], c[2] - 0.45], n * 6);
    this.gBoca.getAttribute('position').needsUpdate = true;

    const s = p[13],
      i = p[14],
      abre = Math.max(0, s[1] - i[1]),
      z = Math.min(s[2], i[2]) - 0.03 - 0.235;
    // Los de arriba siguen al cráneo; los de abajo, a la mandíbula.
    this.dientesA.position.set(c[0], s[1] - 0.015, z);
    this.dientesB.position.set(c[0], i[1] - 0.03, z - 0.02);
    this.dientesB.visible = abre > 0.12;
    this.dientesA.visible = abre > 0.045;
    this.lengua.position.set(c[0], i[1] - 0.01, z + 0.02);
    this.lengua.visible = abre > 0.06;
  }
}

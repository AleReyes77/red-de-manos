/**
 * Avatar 3D: dibuja una pose del esqueleto con las manos y la cara bien
 * legibles. Un solo motor gráfico sirve a todos los lienzos de la página, para
 * que una bandeja con diez mensajes no abra diez contextos 3D.
 */

import * as THREE from '../../vendor/three/three.module.js';
import { CARA_RANGO } from '../core/skeleton.js';

/** @typedef {import('../core/skeleton.js').Pose3D} Pose3D */
/** @typedef {{piel?: string, ropa?: string, pelo?: string, fondo?: string | null}} Aspecto */

export const TELON = '#12506b';
export const ASPECTO = { piel: '#b9774e', ropa: '#101f2b', pelo: '#20140f', fondo: TELON };

const N_SEG = 140;
const arriba = new THREE.Vector3(0, 1, 0);

/** Radio de cada falange, en anchos de hombro. */
const R_DEDO = [0.036, 0.031, 0.031, 0.03, 0.027];
/** Pares de puntos de la mano que forman la palma. */
const PALMA = [0, 1, 5, 9, 13, 17];

class Escena {
  constructor() {
    this.lienzo = document.createElement('canvas');
    this.r = new THREE.WebGLRenderer({
      canvas: this.lienzo,
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    this.r.outputColorSpace = THREE.SRGBColorSpace;
    this.escena = new THREE.Scene();
    // Sin perspectiva: así la mano queda exactamente donde estaba respecto a la
    // cara en la imagen original, y ese lugar es parte de la seña.
    this.camara = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);
    this.escena.add(new THREE.HemisphereLight(0xffffff, 0x6f8894, 1.7));
    const sol = new THREE.DirectionalLight(0xfff4e6, 2.3);
    sol.position.set(-2.2, 3, 4);
    const relleno = new THREE.DirectionalLight(0xbfe4ff, 0.7);
    relleno.position.set(3, 0.5, 2);
    this.escena.add(sol, relleno);

    this.mat = {
      piel: new THREE.MeshLambertMaterial({ color: ASPECTO.piel }),
      palma: new THREE.MeshLambertMaterial({ color: ASPECTO.piel, side: THREE.DoubleSide }),
      ropa: new THREE.MeshLambertMaterial({ color: ASPECTO.ropa }),
      pelo: new THREE.MeshLambertMaterial({ color: ASPECTO.pelo }),
      borde: new THREE.MeshBasicMaterial({ color: 0x0a0f14, side: THREE.BackSide }),
    };
    const cil = new THREE.CylinderGeometry(0.9, 1, 1, 14, 1, true),
      esf = new THREE.SphereGeometry(1, 16, 12);
    /** Piezas repetidas por material: huesos (cilindros) y articulaciones (esferas). */
    this.piezas = {};
    for (const k of ['piel', 'ropa', 'borde']) {
      const c = new THREE.InstancedMesh(cil, this.mat[k], N_SEG),
        e = new THREE.InstancedMesh(esf, this.mat[k], N_SEG);
      c.frustumCulled = e.frustumCulled = false;
      this.piezas[k] = { c, e, nc: 0, ne: 0 };
      this.escena.add(c, e);
    }
    this.palmas = [0, 1].map(() => {
      const g = new THREE.BufferGeometry();
      for (const k of ['position', 'normal'])
        g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(PALMA.length * 2 * 3 * 3), 3));
      const m = new THREE.Mesh(g, this.mat.palma);
      m.frustumCulled = false;
      this.escena.add(m);
      return m;
    });

    this.torso = new THREE.Mesh(geometriaTorso(), this.mat.ropa);
    this.escena.add(this.torso);

    // Cabeza: el cráneo es sólido y las facciones se dibujan sobre él.
    this.cabeza = new THREE.Group();
    const craneo = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 30), this.mat.piel);
    const contorno = new THREE.Mesh(new THREE.SphereGeometry(1.02, 32, 24), this.mat.borde);
    const pelo = new THREE.Mesh(
      new THREE.SphereGeometry(1.15, 36, 24, 0, Math.PI * 2, 0, Math.PI * 0.55),
      this.mat.pelo,
    );
    // La frente queda despejada: las cejas levantadas son parte de la seña.
    pelo.rotation.x = -0.8;
    pelo.position.set(0, 0.03, -0.06);
    const oreja = (x) => {
      const o = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 12), this.mat.piel);
      o.scale.set(0.55, 1.1, 0.8);
      o.position.set(x, -0.02, -0.02);
      return o;
    };
    this.lienzoCara = document.createElement('canvas');
    this.lienzoCara.width = this.lienzoCara.height = 512;
    this.texCara = new THREE.CanvasTexture(this.lienzoCara);
    this.texCara.colorSpace = THREE.SRGBColorSpace;
    const cara = new THREE.Mesh(
      geometriaCara(),
      new THREE.MeshBasicMaterial({ map: this.texCara, transparent: true, depthWrite: false }),
    );
    cara.renderOrder = 2;
    this.nariz = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), this.mat.piel);
    this.cabeza.add(contorno, craneo, pelo, oreja(0.98), oreja(-0.98), cara, this.nariz);
    this.escena.add(this.cabeza);
    this.m4 = new THREE.Matrix4();
    this.q = new THREE.Quaternion();
    this.v = new THREE.Vector3();
    this.v2 = new THREE.Vector3();
    this.esc = new THREE.Vector3();
  }

  /** @param {'piel'|'ropa'|'borde'} k */
  hueso(k, a, b, r) {
    const p = this.piezas[k];
    if (p.nc >= N_SEG) return;
    this.v.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const l = this.v.length();
    if (l < 1e-5) return;
    this.q.setFromUnitVectors(arriba, this.v.multiplyScalar(1 / l));
    this.v2.set((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    p.c.setMatrixAt(p.nc++, this.m4.compose(this.v2, this.q, this.esc.set(r, l, r)));
  }

  /** @param {'piel'|'ropa'|'borde'} k */
  bola(k, a, r) {
    const p = this.piezas[k];
    if (p.ne >= N_SEG) return;
    p.e.setMatrixAt(
      p.ne++,
      this.m4.compose(this.v2.set(a[0], a[1], a[2]), this.q.identity(), this.esc.set(r, r, r)),
    );
  }

  conBorde(k, a, b, r, borde = 0.011) {
    this.hueso(k, a, b, r);
    this.bola(k, a, r);
    this.bola(k, b, r * 0.95);
    this.hueso('borde', a, b, r + borde);
    this.bola('borde', b, r + borde);
  }

  /** @param {number[][]} m 21 puntos @param {number} lado 0 izquierda, 1 derecha */
  mano(m, lado) {
    for (let d = 0; d < 5; d++) {
      const r = R_DEDO[d],
        j = [1, 2, 3, 4].map((k) => m[d * 4 + k]);
      this.hueso('piel', m[0], j[0], r * 1.05);
      this.hueso('borde', m[0], j[0], r * 1.05 + 0.01);
      for (let k = 0; k < 3; k++) this.conBorde('piel', j[k], j[k + 1], r * (1 - k * 0.07));
    }
    this.bola('piel', m[0], 0.05);
    this.bola('borde', m[0], 0.06);
    // La palma es una placa gruesa entre la muñeca y los nudillos.
    const p = PALMA.map((i) => new THREE.Vector3(...m[i])),
      c = p.reduce((s, x) => s.add(x), new THREE.Vector3()).multiplyScalar(1 / p.length);
    const n = new THREE.Vector3()
      .crossVectors(p[2].clone().sub(p[0]), p[5].clone().sub(p[0]))
      .normalize()
      .multiplyScalar(0.027);
    const pos = /** @type {THREE.BufferAttribute} */ (
      this.palmas[lado].geometry.getAttribute('position')
    );
    const nor = /** @type {THREE.BufferAttribute} */ (
        this.palmas[lado].geometry.getAttribute('normal')
      ),
      u = n.clone().normalize();
    let i = 0;
    // Una sola orientación por lado: la palma se ve lisa, no como un abanico.
    for (let k = 0; k < p.length; k++)
      for (const s of [1, -1]) {
        const a = p[k],
          b = p[(k + 1) % p.length];
        for (const x of s > 0 ? [c, a, b] : [c, b, a]) {
          pos.setXYZ(i, x.x + n.x * s, x.y + n.y * s, x.z + n.z * s);
          nor.setXYZ(i++, u.x * s, u.y * s, u.z * s);
        }
      }
    pos.needsUpdate = nor.needsUpdate = true;
    this.palmas[lado].visible = true;
  }

  /** @param {Pose3D} p @param {Required<Aspecto>} a */
  pose(p, a) {
    this.mat.piel.color.set(a.piel);
    this.mat.palma.color.set(a.piel);
    this.mat.ropa.color.set(a.ropa);
    this.mat.pelo.color.set(a.pelo);
    for (const x of Object.values(this.piezas)) {
      x.nc = 0;
      x.ne = 0;
    }
    this.palmas.forEach((x) => {
      x.visible = false;
    });
    const [hI, hD, cI, cD, mI, mD] = p.brazos;

    const centro = [(hI[0] + hD[0]) / 2, (hI[1] + hD[1]) / 2, (hI[2] + hD[2]) / 2],
      ancho = Math.hypot(hI[0] - hD[0], hI[1] - hD[1], (hI[2] - hD[2]) * 0.6);
    this.torso.position.set(centro[0], centro[1], centro[2] - 0.05);
    this.torso.rotation.set(
      0,
      Math.atan2(-(hI[2] - hD[2]) * 0.6, hI[0] - hD[0]),
      Math.atan2(hI[1] - hD[1], hI[0] - hD[0]),
    );
    this.torso.scale.set(Math.max(0.6, ancho), 1, 1);

    for (const [
      h,
      c,
      m,
      mano,
      lado,
    ] of /** @type {[number[], number[], number[], number[][] | null, number][]} */ ([
      [hI, cI, mI, p.manoI, 0],
      [hD, cD, mD, p.manoD, 1],
    ])) {
      // El hombro cae desde el cuello y se funde con el brazo.
      const s = [h[0] + (centro[0] - h[0]) * 0.1, h[1] - 0.05, h[2]];
      this.hueso('ropa', [centro[0], centro[1] + 0.0, centro[2] - 0.05], s, 0.1);
      this.hueso(
        'ropa',
        [centro[0] + (h[0] - centro[0]) * 0.5, centro[1] - 0.16, centro[2] - 0.05],
        s,
        0.12,
      );
      this.bola('ropa', s, 0.112);
      this.conBorde('ropa', s, c, 0.1);
      const med = [0, 1, 2].map((i) => c[i] + (m[i] - c[i]) * 0.72);
      this.conBorde('ropa', c, med, 0.08);
      this.conBorde('piel', med, m, 0.052);
      if (mano) this.mano(mano, lado);
      else {
        this.bola('piel', m, 0.07);
        this.bola('borde', m, 0.08);
      }
    }

    this.cabeza.visible = !!p.cabeza;
    if (p.cabeza) {
      const { pos, ejes, ojos: e, cara } = p.cabeza,
        [x, y, z] = ejes;
      this.cabeza.matrixAutoUpdate = false;
      const rx = e * 0.86,
        ry = e * 1.2,
        rz = e * 1.0;
      // El origen de la cara está en el entrecejo; el centro del cráneo, detrás y abajo.
      const o = [0, 1, 2].map((i) => pos[i] - y[i] * e * 0.3 - z[i] * e * 0.86);
      this.cabeza.matrix.set(
        x[0] * rx,
        y[0] * ry,
        z[0] * rz,
        o[0],
        x[1] * rx,
        y[1] * ry,
        z[1] * rz,
        o[1],
        x[2] * rx,
        y[2] * ry,
        z[2] * rz,
        o[2],
        0,
        0,
        0,
        1,
      );
      this.cabeza.matrixWorldNeedsUpdate = true;
      const nz = cara[CARA_RANGO.nariz[0]],
        u = nz[0] / 0.86,
        v = (nz[1] + 0.3) / 1.2;
      this.nariz.position.set(u, v + 0.06, Math.sqrt(Math.max(0, 1 - u * u - v * v)) + 0.03);
      this.nariz.scale.set(0.13, 0.2, 0.17);
      dibujarCara(this.lienzoCara, cara, a);
      this.texCara.needsUpdate = true;
      const base = [centro[0], centro[1] - 0.04, centro[2] - 0.06],
        menton = [0, 1, 2].map((i) => o[i] - y[i] * e * 0.45 - z[i] * e * 0.15);
      this.hueso('piel', base, menton, 0.15);
      this.hueso('borde', base, menton, 0.16);
    }
    for (const x of Object.values(this.piezas)) {
      x.c.count = x.nc;
      x.e.count = x.ne;
      x.c.instanceMatrix.needsUpdate = true;
      x.e.instanceMatrix.needsUpdate = true;
    }
  }

  dibujar(ancho, alto, giro, fondo) {
    if (this.lienzo.width !== ancho || this.lienzo.height !== alto)
      this.r.setSize(ancho, alto, false);
    if (fondo) this.r.setClearColor(fondo, 1);
    else this.r.setClearColor(0x000000, 0);
    const asp = ancho / alto,
      vis = Math.max(2.8, 2.7 / asp),
      cy = 0.05 - (vis - 2.8) * 0.14;
    Object.assign(this.camara, {
      left: (-vis * asp) / 2,
      right: (vis * asp) / 2,
      top: vis / 2,
      bottom: -vis / 2,
    });
    this.camara.position.set(Math.sin(giro) * 12, cy, Math.cos(giro) * 12);
    this.camara.lookAt(0, cy, 0);
    this.camara.updateProjectionMatrix();
    this.r.render(this.escena, this.camara);
  }
}

/** @type {Escena | null} */
let escena = null;

/**
 * Dibuja una pose en un lienzo 2D.
 * @param {HTMLCanvasElement} lienzo
 * @param {Pose3D} pose
 * @param {{aspecto?: Aspecto, giro?: number}} [o] giro en radianes, para ver la seña de lado
 */
export function dibujarPose(lienzo, pose, { aspecto = {}, giro = 0 } = {}) {
  escena ??= new Escena();
  const { width: w, height: h } = lienzo,
    ctx = lienzo.getContext('2d');
  if (!w || !h || !ctx) return;
  const a = /** @type {Required<Aspecto>} */ ({ ...ASPECTO, ...aspecto });
  escena.pose(pose, a);
  escena.dibujar(w, h, giro, a.fondo);
  if (!a.fondo) ctx.clearRect(0, 0, w, h);
  ctx.drawImage(escena.lienzo, 0, 0);
}

/** Ajusta la resolución de un lienzo a su tamaño en pantalla. @param {HTMLCanvasElement} c */
export function ajustar(c, max = 2) {
  const k = Math.min(max, devicePixelRatio || 1),
    w = Math.round(c.clientWidth * k),
    h = Math.round(c.clientHeight * k);
  if (w && h && (c.width !== w || c.height !== h)) {
    c.width = w;
    c.height = h;
  }
}

/* ---------- geometría ---------- */

function geometriaTorso() {
  // Perfil de los hombros hacia abajo, más ancho que profundo. Baja de más para
  // que en una pantalla alta nunca se vea dónde termina.
  const p = [
    [0.0, -4.4],
    [0.4, -4.4],
    [0.4, -2.4],
    [0.39, -1.3],
    [0.42, -0.7],
    [0.47, -0.32],
    [0.45, -0.1],
    [0.3, 0.04],
    [0.14, 0.09],
    [0, 0.1],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(
    new THREE.SplineCurve(p).getPoints(60).map((v) => new THREE.Vector2(Math.max(0, v.x), v.y)),
    36,
  );
  g.scale(1.06, 1, 0.56);
  g.computeVertexNormals();
  return g;
}

/** Parche frontal del cráneo con coordenadas planas, donde se pinta la cara. */
function geometriaCara() {
  const n = 28,
    pos = [],
    uv = [],
    idx = [],
    R = 0.93;
  for (let j = 0; j <= n; j++)
    for (let i = 0; i <= n; i++) {
      let x = (i / n) * 2 - 1,
        y = (j / n) * 2 - 1;
      // Cuadrado → disco, para no salirse del borde del cráneo.
      const dx = x * Math.sqrt(1 - (y * y) / 2) * R,
        dy = y * Math.sqrt(1 - (x * x) / 2) * R;
      x = dx;
      y = dy;
      pos.push(x * 1.012, y * 1.012, Math.sqrt(Math.max(0, 1 - x * x - y * y)) * 1.012);
      uv.push((x + 1) / 2, (y + 1) / 2);
    }
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i;
      idx.push(a, a + 1, a + n + 1, a + 1, a + n + 2, a + n + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

/* ---------- facciones ---------- */

/** @param {HTMLCanvasElement} c @param {number[][]} cara @param {Required<Aspecto>} a */
function dibujarCara(c, cara, a) {
  const x = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d')),
    W = c.width;
  x.clearRect(0, 0, W, W);
  // De unidades de la cara a píxeles del parche (misma escala que el cráneo).
  const P = (k) => {
    const [px, py] = cara[k];
    return [((px / 0.86 + 1) / 2) * W, ((1 - (py + 0.3) / 1.2) / 2) * W];
  };
  const parte = (k) => {
    const [i, f] = CARA_RANGO[k],
      r = [];
    for (let j = i; j < f; j++) r.push(P(j));
    return r;
  };
  x.lineCap = x.lineJoin = 'round';

  const curva = (pts, cerrar) => {
    x.beginPath();
    if (cerrar) {
      const m = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2],
        n = pts.length,
        ini = m(pts[n - 1], pts[0]);
      x.moveTo(ini[0], ini[1]);
      pts.forEach((p, i) => {
        const s = m(p, pts[(i + 1) % n]);
        x.quadraticCurveTo(p[0], p[1], s[0], s[1]);
      });
      x.closePath();
    } else {
      x.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2,
          my = (pts[i][1] + pts[i + 1][1]) / 2;
        x.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      const u = pts[pts.length - 1];
      x.lineTo(u[0], u[1]);
    }
  };

  const [iris0] = CARA_RANGO.iris;
  ['ojoD', 'ojoI'].forEach((k, i) => {
    const o = parte(k),
      alto = Math.max(...o.map((p) => p[1])) - Math.min(...o.map((p) => p[1])),
      largo = Math.abs(o[3][0] - o[0][0]);
    // Se agranda un poco: a distancia de brazo los ojos deben leerse.
    const cx = (o[0][0] + o[3][0]) / 2,
      cy = (o[0][1] + o[3][1]) / 2,
      g = o.map((p) => [cx + (p[0] - cx) * 1.12, cy + (p[1] - cy) * 1.35]);
    curva(g, true);
    if (alto > largo * 0.12) {
      x.save();
      x.fillStyle = '#fbf8f2';
      x.fill();
      x.clip();
      const q = P(iris0 + i),
        r = largo * 0.27;
      x.fillStyle = '#2a1a12';
      x.beginPath();
      x.arc(q[0], q[1], r, 0, 7);
      x.fill();
      x.fillStyle = '#fff';
      x.beginPath();
      x.arc(q[0] - r * 0.3, q[1] - r * 0.35, r * 0.24, 0, 7);
      x.fill();
      x.restore();
      curva(g, true);
    }
    x.strokeStyle = '#1a1210';
    x.lineWidth = 6;
    x.stroke();
  });

  x.strokeStyle = a.pelo;
  x.lineWidth = 15;
  for (const k of ['cejaD', 'cejaI']) {
    curva(parte(k), false);
    x.stroke();
  }

  const fuera = parte('labioFuera'),
    dentro = parte('labioDentro');
  curva(fuera, true);
  x.fillStyle = mezclar(a.piel, '#8c1f2b', 0.55);
  x.fill();
  const abre = Math.max(...dentro.map((p) => p[1])) - Math.min(...dentro.map((p) => p[1])),
    anchoB = Math.abs(dentro[4][0] - dentro[0][0]);
  curva(dentro, true);
  if (abre > 7) {
    x.save();
    x.fillStyle = '#3b0d12';
    x.fill();
    x.clip();
    const top = Math.min(...dentro.map((p) => p[1]));
    x.fillStyle = '#fbf8f2';
    x.fillRect(dentro[0][0] - 10, top - 4, anchoB + 20, 4 + Math.min(16, abre * 0.42));
    x.restore();
  } else {
    x.strokeStyle = '#4a1418';
    x.lineWidth = 5;
    curva([dentro[0], dentro[2], dentro[4]], false);
    x.stroke();
  }
}

function mezclar(a, b, t) {
  return `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;
}

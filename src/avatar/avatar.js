/**
 * Avatar 3D: dibuja una pose del esqueleto con las manos y la cara bien
 * legibles. Un solo motor gráfico sirve a todos los lienzos de la página, para
 * que una bandeja con diez mensajes no abra diez contextos 3D.
 */

import * as THREE from '../../vendor/three/three.module.js';
import { Cabeza } from './cabeza.js';
import { Mano, Tubo, codo, mezcla, resta, suma, unitario } from './cuerpo.js';

/** @typedef {import('../core/skeleton.js').Pose3D} Pose3D */
/** @typedef {{piel?: string, ropa?: string, pelo?: string, fondo?: string | null}} Aspecto */

export const TELON = '#12506b';
export const ASPECTO = { piel: '#b9774e', ropa: '#101f2b', pelo: '#20140f', fondo: TELON };

const PANTALON = '#3d566b';
/** Tamaño del mapa de sombras y ancho mínimo del dibujo para usarlas. */
const SOMBRA = 1024;
const ANCHO_CON_SOMBRA = 200;

/** Recorrido del brazo (0 hombro, 1 codo, 2 muñeca) y radio de la manga y de la piel. */
const MANGA = [
  [-0.42, 0.075],
  [-0.24, 0.097],
  [-0.1, 0.11],
  [0, 0.116],
  [0.12, 0.118],
  [0.3, 0.112],
  [0.55, 0.098],
  [0.8, 0.09],
  [0.92, 0.09],
  [1, 0.09],
  [1.08, 0.091],
  [1.22, 0.092],
  [1.42, 0.086],
  [1.6, 0.077],
  [1.7, 0.073],
  [1.73, 0.071],
  [1.735, 0.05],
];
const ANTEBRAZO = [
  [1.68, 0.058, 0.055],
  [1.78, 0.056, 0.05],
  [1.88, 0.055, 0.044],
  [1.96, 0.055, 0.04],
  [2.02, 0.056, 0.038],
];
/** Cuello: avance hacia la nuca, ancho y grueso. */
const CUELLO = [
  [-0.12, 0.2, 0.15],
  [0.05, 0.176, 0.15],
  [0.2, 0.154, 0.146],
  [0.4, 0.143, 0.142],
  [0.6, 0.14, 0.142],
  [0.8, 0.143, 0.146],
  [1.0, 0.15, 0.15],
];
/** Cabeza de quien aparece sin que se le vea la cara: de frente y sin gesto. */
const SIN_CARA = {
  pos: [0, 0.54, 0.1],
  ejes: [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ],
  ojos: 0.25,
  cara: null,
};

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
    this.r.shadowMap.enabled = true;
    this.r.shadowMap.type = THREE.PCFShadowMap;
    this.escena = new THREE.Scene();
    // Sin perspectiva: así la mano queda exactamente donde estaba respecto a la
    // cara en la imagen original, y ese lugar es parte de la seña.
    this.camara = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 40);

    this.escena.add(new THREE.HemisphereLight(0xeaf3ff, 0x8a6a58, 1.5));
    this.sol = new THREE.DirectionalLight(0xfff0e0, 2.5);
    this.sol.position.set(-2.4, 3.2, 4.6);
    this.sol.shadow.mapSize.set(SOMBRA, SOMBRA);
    Object.assign(this.sol.shadow.camera, {
      left: -1.7,
      right: 1.7,
      top: 1.7,
      bottom: -1.7,
      near: 1,
      far: 12,
    });
    this.sol.shadow.bias = -0.0006;
    this.sol.shadow.normalBias = 0.012;
    this.sol.shadow.radius = 6;
    this.sol.shadow.intensity = 0.62;
    const relleno = new THREE.DirectionalLight(0xcfe6ff, 0.75);
    relleno.position.set(3.2, 0.6, 2.6);
    // Desde atrás: separa el pelo y los hombros del fondo.
    const contra = new THREE.DirectionalLight(0xffeede, 1.3);
    contra.position.set(1.6, 2.4, -3.4);
    this.escena.add(this.sol, relleno, contra);

    const piel = new THREE.MeshStandardMaterial({ color: ASPECTO.piel, roughness: 0.62 });
    this.mat = {
      piel,
      ropa: new THREE.MeshStandardMaterial({ color: ASPECTO.ropa, roughness: 0.92 }),
      pelo: new THREE.MeshStandardMaterial({ color: ASPECTO.pelo, roughness: 0.55 }),
      pantalon: new THREE.MeshStandardMaterial({ color: PANTALON, roughness: 0.95 }),
      una: new THREE.MeshStandardMaterial({ color: ASPECTO.piel, roughness: 0.35 }),
      // Contorno fino: separa los dedos entre sí y la mano de la cara.
      borde: new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide }),
    };
    this.mat.borde.onBeforeCompile = (p) => {
      p.vertexShader = p.vertexShader.replace(
        '#include <begin_vertex>',
        'vec3 transformed = position + normal * 0.0062;',
      );
    };

    const malla = (g, m) => {
      const x = new THREE.Mesh(g, m);
      x.frustumCulled = false;
      x.castShadow = x.receiveShadow = true;
      this.escena.add(x);
      return x;
    };
    this.torso = malla(geometriaTorso(), this.mat.ropa);
    // Solo se ven en pantallas altas, pero sin ellas el cuerpo parece una columna.
    for (const lado of [-1, 1]) {
      const p = new THREE.Mesh(geometriaPierna(lado), this.mat.pantalon);
      p.frustumCulled = false;
      p.receiveShadow = true;
      this.torso.add(p);
    }
    const cuello = new THREE.TorusGeometry(0.2, 0.017, 10, 40);
    cuello.rotateX(Math.PI / 2);
    this.escote = malla(cuello, this.mat.ropa);
    this.cuello = new Tubo(CUELLO.length, 24);
    malla(this.cuello.g, piel);
    this.brazos = [0, 1].map((lado) => {
      const manga = new Tubo(MANGA.length, 18),
        ante = new Tubo(ANTEBRAZO.length, 16),
        mano = new Mano(piel, this.mat.una, this.mat.borde, lado);
      malla(manga.g, this.mat.ropa);
      malla(ante.g, piel);
      this.escena.add(mano.grupo);
      return { manga, ante, mano, munon: malla(new THREE.SphereGeometry(0.058, 18, 14), piel) };
    });
    this.cabeza = new Cabeza({ piel, pelo: this.mat.pelo });
    this.escena.add(this.cabeza.grupo);
  }

  /** @param {Required<Aspecto>} a */
  #colores(a) {
    this.mat.piel.color.set(a.piel);
    this.mat.ropa.color.set(a.ropa);
    this.mat.pelo.color.set(a.pelo);
    this.mat.una.color.set(mezclar(a.piel, '#f2c4b4', 0.42));
    this.mat.borde.color.set(mezclar(a.piel, '#1a0d0a', 0.72));
  }

  /** @param {Pose3D} p @param {Required<Aspecto>} a */
  pose(p, a) {
    this.#colores(a);
    const [hI, hD, cI, cD, mI, mD] = p.brazos;
    const centro = mezcla(hI, hD, 0.5),
      eje = resta(hI, hD),
      ancho = Math.hypot(eje[0], eje[1], eje[2] * 0.6);
    this.torso.position.set(centro[0], centro[1], centro[2] - 0.05);
    this.torso.rotation.set(0, Math.atan2(-eje[2] * 0.6, eje[0]), Math.atan2(eje[1], eje[0]));
    this.torso.scale.set(Math.max(0.6, ancho), 1, 1);
    this.escote.position.set(centro[0], centro[1] + 0.085, centro[2] - 0.05);
    this.escote.rotation.set(0.2, this.torso.rotation.y, this.torso.rotation.z);
    this.escote.scale.set(1.02, 1, 0.86);

    /** @type {[number[], number[], number[], number[][] | null, number][]} */ ([
      [hI, cI, mI, p.manoI, 0],
      [hD, cD, mD, p.manoD, 1],
    ]).forEach(([h, c, m, puntos, i]) => {
      const { manga, ante, mano, munon } = this.brazos[i];
      // El hombro nace un poco hacia el cuello y se funde con el torso.
      const s = [h[0] + (centro[0] - h[0]) * 0.13, h[1] - 0.055, h[2] - 0.02],
        frente = [0.2, 0.1, 1];
      // La manga empieza junto al cuello: así el hombro es una sola curva.
      const trapecio = [
          centro[0] + (h[0] - centro[0]) * 0.36,
          centro[1] + (h[1] - centro[1]) * 0.36 - 0.02,
          centro[2] + (h[2] - centro[2]) * 0.36 - 0.05,
        ],
        recorrido = codo(
          s,
          c,
          m,
          MANGA.map(([t]) => Math.max(0, t)),
        ).map((q, k) => (MANGA[k][0] < 0 ? mezcla(s, trapecio, MANGA[k][0] / MANGA[0][0]) : q));
      manga.poner(
        recorrido,
        MANGA.map(([, r]) => r),
        MANGA.map(([, r]) => r),
        frente,
      );
      mano.grupo.visible = !!puntos;
      // Sin mano visible queda la muñeca; con mano, esa misma bola tapa el doblez.
      munon.scale.setScalar(puntos ? 0.74 : 1);
      munon.position.set(m[0], m[1], m[2]);
      if (puntos) mano.poner(puntos);
      const linea = codo(
        s,
        c,
        m,
        ANTEBRAZO.map(([t]) => Math.min(2, t)),
      );
      if (puntos) {
        const d = unitario(resta(m, c));
        linea[ANTEBRAZO.length - 1] = suma(m, d, 0.006);
      }
      ante.poner(
        linea,
        ANTEBRAZO.map(([, r]) => r),
        ANTEBRAZO.map(([, , r]) => r),
        puntos ? mano.traves : frente,
      );
    });

    const cab = p.cabeza ?? {
      ...SIN_CARA,
      pos: suma(centro, SIN_CARA.pos),
    };
    this.cabeza.poner(cab, a);
    const { pos, ejes, ojos: e } = cab,
      [, y, z] = ejes;
    const base = [centro[0], centro[1] + 0.03, centro[2] - 0.075],
      nuca = suma(suma(pos, y, -e * 0.72), z, -e * 1.0);
    this.cuello.poner(
      CUELLO.map(([t]) => mezcla(base, nuca, t)),
      CUELLO.map(([, r]) => r),
      CUELLO.map(([, , r]) => r),
      ejes[0],
    );
  }

  dibujar(ancho, alto, giro, fondo) {
    if (this.lienzo.width !== ancho || this.lienzo.height !== alto)
      this.r.setSize(ancho, alto, false);
    // En una miniatura la sombra no se distingue y cuesta batería.
    this.sol.castShadow = ancho >= ANCHO_CON_SOMBRA;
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
  // De la orilla de la camiseta a los hombros, más ancho que profundo.
  const p = [
    [0.0, -1.5],
    [0.38, -1.52],
    [0.425, -1.54],
    [0.43, -1.46],
    [0.405, -1.2],
    [0.375, -0.92],
    [0.4, -0.62],
    [0.46, -0.32],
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

/** @param {number} lado */
function geometriaPierna(lado) {
  const p = [
      [0.1, -4.5],
      [0.125, -4.2],
      [0.15, -3.5],
      [0.158, -3.05],
      [0.165, -2.85],
      [0.205, -2.2],
      [0.22, -1.8],
      [0.2, -1.58],
      [0.15, -1.35],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
    g = new THREE.LatheGeometry(new THREE.SplineCurve(p).getPoints(40), 24);
  // Los pies quedan un poco más separados que la cadera.
  const pos = g.getAttribute('position');
  g.scale(1, 1, 0.86);
  for (let i = 0; i < pos.count; i++)
    pos.setX(i, pos.getX(i) + lado * (0.205 - 0.012 * (pos.getY(i) + 1.4)));
  g.computeVertexNormals();
  return g;
}

function mezclar(a, b, t) {
  return `#${new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()}`;
}

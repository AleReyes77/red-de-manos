/** Persona sintética que mueve brazos, dedos y cara, con temblor de detector. */

import { armarGrabacion, desdePuntos } from '../src/core/skeleton.js';

/** Generador pseudoaleatorio con semilla: las pruebas dan siempre lo mismo. */
export function azar(semilla = 1) {
  let s = semilla >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Resultado con la forma de MediaPipe en el segundo `t`.
 * @param {number} t
 * @param {{escala?: number, dx?: number, dy?: number, sinManoI?: boolean, ruido?: () => number}} [o]
 */
export function resultado(
  t,
  { escala = 1, dx = 0, dy = 0, sinManoI = false, ruido = () => 0.5 } = {},
) {
  const j = () => (ruido() - 0.5) * 0.002;
  const P = (x, y, z = 0) => ({
    x: 0.5 + dx + x * escala + j(),
    y: 0.5 + dy + y * escala + j(),
    z: z * escala + j(),
    visibility: 1,
  });
  const pose = Array.from({ length: 33 }, () => P(0, 0));
  // Hombros separados 0.3 del ancho; imagen cuadrada.
  pose[11] = P(0.15, 0);
  pose[12] = P(-0.15, 0);
  pose[7] = P(0.06, -0.2, -0.05);
  pose[8] = P(-0.06, -0.2, -0.05);
  pose[0] = P(0, -0.18, -0.12);
  const wI = [0.16 + 0.05 * Math.sin(2.1 * t), 0.08 + 0.1 * Math.sin(3 * t), -0.25],
    wD = [-0.1 + 0.08 * Math.sin(2.6 * t + 1), -0.05 + 0.12 * Math.cos(2.2 * t), -0.3];
  pose[13] = P(0.22, 0.2, -0.05);
  pose[14] = P(-0.22, 0.2, -0.05);
  pose[15] = P(...wI);
  pose[16] = P(...wD);
  const mano = (w, lado) => {
    const m = [P(w[0], w[1], 0)];
    for (let d = 0; d < 5; d++)
      for (let k = 1; k <= 4; k++) {
        const cierre = 0.5 + 0.5 * Math.sin(2.5 * t + d),
          a = (d - 2) * 0.22 * lado,
          l = 0.018 * k * (1 - 0.4 * cierre);
        m.push(
          P(w[0] + Math.sin(a) * (l + 0.02), w[1] - Math.cos(a) * (l + 0.02), -0.012 * k * cierre),
        );
      }
    return m;
  };
  const g = 0.15 * Math.sin(1.3 * t),
    cara = Array.from({ length: 478 }, (_, i) => {
      const a = (i * 2.399963) % (2 * Math.PI),
        r = 0.055 * Math.sqrt((i + 0.5) / 478);
      return [Math.cos(a) * r, Math.sin(a) * r, -0.02 * (1 - r / 0.055)];
    });
  cara[33] = [-0.035, 0, 0];
  cara[263] = [0.035, 0, 0];
  cara[10] = [0, -0.05, 0];
  cara[168] = [0, 0, -0.01];
  cara[13] = [0, 0.03, -0.01];
  cara[14] = [0, 0.032 + 0.012 * (0.5 + 0.5 * Math.sin(5 * t)), -0.01];
  const f = cara.map(([x, y, z]) =>
    P(x * Math.cos(g) - y * Math.sin(g), -0.2 + x * Math.sin(g) + y * Math.cos(g), z),
  );
  return {
    poseLandmarks: [pose],
    faceLandmarks: [f],
    leftHandLandmarks: sinManoI ? [] : [mano(wI, 1)],
    rightHandLandmarks: [mano(wD, -1)],
  };
}

/** Grabación de `seg` segundos a 15 cuadros por segundo. */
export function persona(seg = 5, o = {}) {
  const c = [];
  for (let i = 0; i <= seg * 15; i++) {
    const t = i / 15;
    c.push(desdePuntos(resultado(t, typeof o === 'function' ? o(t) : o), 640, 640, t * 1000));
  }
  const g = armarGrabacion(c);
  if (!g) throw new Error('sin grabación');
  return g;
}

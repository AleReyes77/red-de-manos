import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FPS,
  HAY,
  N_CANALES,
  armarGrabacion,
  aVector,
  deVector,
  desdePuntos,
  poseEn,
} from '../src/core/skeleton.js';
import { persona, resultado } from './ayuda.js';

const cerca = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m ?? ''} ${a} ≉ ${b}`);

test('los hombros quedan a una unidad de distancia y centrados', () => {
  const p = poseEn(persona(2), 10);
  cerca(p.brazos[0][0] - p.brazos[1][0], 1, 0.03);
  cerca((p.brazos[0][0] + p.brazos[1][0]) / 2, 0, 0.03);
});

test('la distancia a la cámara y la posición no cambian la seña', () => {
  const a = persona(2),
    b = persona(2, { escala: 0.6, dx: 0.1, dy: -0.05 });
  for (let i = 0; i < a.n * N_CANALES; i += 7)
    cerca(a.datos[i], b.datos[i], 0.03, `canal ${i % N_CANALES}`);
});

test('sin torso visible no hay cuadro ni grabación', () => {
  const vacio = {
    poseLandmarks: [],
    faceLandmarks: [],
    leftHandLandmarks: [],
    rightHandLandmarks: [],
  };
  assert.equal(desdePuntos(vacio, 640, 640, 0), null);
  assert.equal(armarGrabacion([null, null, null]), null);
});

test('un parpadeo del detector se rellena; una mano que sale se oculta', () => {
  const parpadeo = persona(3, (t) => ({ sinManoI: t > 1 && t < 1.25 }));
  assert.ok(
    parpadeo.hay.every((h) => h & HAY.manoI),
    'el hueco corto se rellena',
  );
  const sale = persona(3, (t) => ({ sinManoI: t > 1 && t < 2.2 }));
  assert.equal(poseEn(sale, 1.6 * FPS).manoI, null, 'la mano ausente no se congela');
  assert.notEqual(poseEn(sale, 0.5 * FPS).manoI, null);
  assert.notEqual(poseEn(sale, 2.7 * FPS).manoI, null, 'y vuelve a aparecer');
});

test('una mano que no sale de su muñeca se descarta', () => {
  const r = resultado(1),
    otra = resultado(1, { dx: 0.25 }),
    c = desdePuntos({ ...r, leftHandLandmarks: otra.leftHandLandmarks }, 640, 640, 0);
  assert.equal(c?.manoI, null);
  assert.ok(c?.manoD);
});

test('el giro de la cabeza va y vuelve sin perderse', () => {
  for (const v of [
    [0.3, -0.5, 0.2],
    [0, 0, 0],
    [0, 3.0, 0],
    [-1.2, 0.4, 2],
  ]) {
    const [x, y, z] = deVector(v),
      r = aVector(x, y, z);
    r.forEach((q, i) => cerca(q, v[i], 1e-6));
  }
});

test('siempre queda a los mismos cuadros por segundo', () => {
  const g = persona(4);
  cerca(g.n / FPS, 4, 0.1);
  assert.equal(g.datos.length, g.n * N_CANALES);
  assert.ok(g.datos.every(Number.isFinite));
});

test('sin ver la cara, la cabeza sigue en su lugar pero sin gesto', () => {
  const g = persona(2),
    antes = poseEn(g, 9).cabeza;
  for (let i = 10; i < g.n; i++) g.hay[i] &= ~HAY.cara;
  const p = poseEn(g, 25).cabeza;
  assert.ok(antes?.cara);
  assert.equal(p?.cara, null, 'un gesto viejo podría cambiar el significado');
  p?.pos.forEach((v, i) => cerca(v, antes.pos[i], 0.02));
  g.hay.forEach((_, i) => (g.hay[i] &= ~HAY.cara));
  assert.equal(poseEn(g, 25).cabeza, null);
});

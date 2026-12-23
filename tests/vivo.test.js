import test from 'node:test';
import assert from 'node:assert/strict';
import { desdePuntos } from '../src/core/skeleton.js';
import { EmisorVivo, ReceptorVivo } from '../src/core/vivo.js';
import { empacar, desempacar } from '../src/core/archivo.js';
import { azar, resultado } from './ayuda.js';

test('una llamada con cámara irregular y paquetes perdidos se ve continua', () => {
  const r = azar(4),
    e = new EmisorVivo(),
    d = new ReceptorVivo(),
    viaje = [];
  let bytes = 0,
    vistas = 0,
    sinPose = 0,
    salto = 0,
    antes = null;
  for (let t = 0, sig = 0; t < 12_000; t += 20) {
    if (t >= sig) {
      sig = t + 70 + r() * 80;
      for (const p of e.agregar(desdePuntos(resultado(t / 1000), 640, 640, t)).paquetes) {
        bytes += p.length;
        if (r() > 0.1) viaje.push({ t: t + 40 + r() * 250, p });
      }
    }
    for (let i = viaje.length - 1; i >= 0; i--)
      if (viaje[i].t <= t) d.recibir(viaje.splice(i, 1)[0].p, t);
    if (t < 3000) continue;
    const p = d.pose(t);
    if (!p) {
      sinPose++;
      continue;
    }
    vistas++;
    const m = p.brazos[5];
    if (antes) salto = Math.max(salto, Math.hypot(m[0] - antes[0], m[1] - antes[1]));
    antes = m;
  }
  assert.equal(sinPose, 0);
  assert.ok(vistas > 400);
  assert.ok(bytes / 12 < 1200, `${(bytes / 12).toFixed(0)} B/s`);
  assert.ok(salto < 0.6, `salto de ${salto}`);
});

test('sin persona no se envía nada', () => {
  const e = new EmisorVivo();
  assert.deepEqual(e.agregar(null), { pose: null, paquetes: [] });
});

test('una seña guardada se vuelve a abrir igual', () => {
  const m = { base: Uint8Array.of(1, 2, 3), detalle: Uint8Array.of(9) };
  assert.deepEqual(desempacar(empacar(m)), m);
  assert.equal(desempacar(empacar({ base: m.base, detalle: null })).detalle, null);
  assert.throws(() => desempacar(Uint8Array.of(0, 1, 2, 3, 4, 5, 6)));
});

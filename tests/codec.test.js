import test from 'node:test';
import assert from 'node:assert/strict';
import { directa, inversa } from '../src/core/codec/dct.js';
import { Codificador, Contextos, Decodificador } from '../src/core/codec/rangecoder.js';
import {
  BLOQUE_VIVO,
  CodificadorVivo,
  DecodificadorVivo,
  codificarMensaje,
  decodificarMensaje,
  trozo,
} from '../src/core/codec/codec.js';
import { error } from '../src/core/metrics.js';
import { HAY } from '../src/core/skeleton.js';
import { azar, persona } from './ayuda.js';

test('la transformada es reversible', () => {
  const x = Array.from({ length: 16 }, (_, i) => Math.sin(i) * 3);
  inversa(directa(x)).forEach((v, i) => assert.ok(Math.abs(v - x[i]) < 1e-9));
});

test('el codificador aritmético devuelve cada bit', () => {
  const r = azar(7),
    n = 20000,
    bits = Array.from({ length: n }, (_, i) => (r() < (i % 3 ? 0.03 : 0.9) ? 1 : 0));
  const e = new Codificador(),
    ce = new Contextos(3);
  bits.forEach((b, i) => {
    e.bit(ce, i % 3, b);
    if (i % 50 === 0) e.directos(i & 1023, 10);
  });
  const bytes = e.terminar(),
    d = new Decodificador(bytes),
    cd = new Contextos(3);
  bits.forEach((b, i) => {
    assert.equal(d.bit(cd, i % 3), b);
    if (i % 50 === 0) assert.equal(d.directos(10), i & 1023);
  });
  const h = (p) => -p * Math.log2(p) - (1 - p) * Math.log2(1 - p);
  const ideal = (n * ((2 / 3) * h(0.03) + (1 / 3) * h(0.9)) + (n / 50) * 10) / 8;
  assert.ok(
    bytes.length < ideal * 1.08,
    `${bytes.length} bytes frente a ${ideal.toFixed(0)} ideales`,
  );
});

test('cinco segundos de señas ocupan menos de 10 KB y conservan los dedos', () => {
  const g = persona(5),
    m = codificarMensaje(g),
    total = m.base.length + m.detalle.length;
  assert.ok(total < 10_000, `${total} bytes`);
  const r = decodificarMensaje(m.base, m.detalle),
    e = error(g, r);
  assert.equal(r.n, g.n);
  assert.deepEqual([...r.hay], [...g.hay]);
  assert.ok(e.dedos < 6, `dedos ${e.dedos} mm`);
});

test('la capa base sola se entiende y el detalle la mejora', () => {
  const g = persona(4),
    m = codificarMensaje(g);
  const base = error(g, decodificarMensaje(m.base)),
    fina = error(g, decodificarMensaje(m.base, m.detalle));
  assert.ok(base.dedos < 14, `${base.dedos}`);
  assert.ok(fina.dedos < base.dedos * 0.6, `${fina.dedos} frente a ${base.dedos}`);
});

test('mensajes de un cuadro y de duración impar', () => {
  for (const n of [1, 2, 15, 17, 33]) {
    const g = trozo(persona(3), 0, n),
      r = decodificarMensaje(codificarMensaje(g).base);
    assert.equal(r.n, n);
    assert.ok(r.datos.every(Number.isFinite));
  }
});

test('una mano ausente se conserva ausente', () => {
  const g = persona(3, (t) => ({ sinManoI: t > 1 && t < 2.2 })),
    r = decodificarMensaje(codificarMensaje(g).base);
  assert.deepEqual([...r.hay], [...g.hay]);
  assert.ok(r.hay.some((h) => !(h & HAY.manoI)));
});

test('en una llamada, perder un paquete no arruina los siguientes', () => {
  const g = persona(8),
    e = new CodificadorVivo(),
    d = new DecodificadorVivo();
  const paquetes = [];
  for (let i = 0; i + BLOQUE_VIVO <= g.n; i += BLOQUE_VIVO)
    paquetes.push(e.bloque(trozo(g, i, BLOQUE_VIVO)));
  let llegaron = 0;
  paquetes.forEach((p, i) => {
    if (i === 1 || i === 7 || i === 8) return;
    const r = d.bloque(p);
    if (!r) return;
    llegaron++;
    assert.equal(r.sec, i);
    assert.ok(error(trozo(g, i * BLOQUE_VIVO, BLOQUE_VIVO), r.g).dedos < 14);
  });
  assert.equal(llegaron, paquetes.length - 3);
});

test('si se pierde la referencia, espera a la siguiente', () => {
  const g = persona(8),
    e = new CodificadorVivo(),
    d = new DecodificadorVivo(),
    ok = [];
  for (let i = 0, k = 0; i + BLOQUE_VIVO <= g.n; i += BLOQUE_VIVO, k++) {
    const p = e.bloque(trozo(g, i, BLOQUE_VIVO));
    if (k) ok.push(!!d.bloque(p));
  }
  assert.deepEqual(ok.slice(0, 5), [false, false, false, false, true]);
});

test('datos dañados o al azar nunca cuelgan ni devuelven basura infinita', () => {
  const r = azar(3),
    m = codificarMensaje(persona(3));
  const probar = (f) => {
    try {
      const g = f();
      if (g?.datos) assert.ok(g.datos.every(Number.isFinite));
    } catch (e) {
      assert.equal(e.name, 'DatosDanados', String(e.stack));
    }
  };
  const inicio = Date.now();
  for (let i = 0; i < 60; i++) {
    const basura = Uint8Array.from({ length: Math.floor(r() * 400) }, () => Math.floor(r() * 256));
    probar(() => decodificarMensaje(basura));
    probar(() => new DecodificadorVivo().bloque(basura)?.g);
    const roto = m.base.slice();
    roto[Math.floor(r() * roto.length)] ^= 1 << Math.floor(r() * 8);
    probar(() => decodificarMensaje(roto, m.detalle));
    probar(() => decodificarMensaje(m.base.slice(0, Math.floor(r() * m.base.length))));
  }
  assert.ok(Date.now() - inicio < 20_000);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { crearIdentidad, simbolos, sellar, abrir } from '../src/core/crypto.js';
import {
  TIPO,
  crearSobre,
  escribirPerfil,
  leerPerfil,
  sobreValido,
} from '../src/core/mesh/mensaje.js';
import { Almacen } from '../src/core/mesh/almacen.js';
import { Simulador } from '../src/core/mesh/simulador.js';
import { azar } from './ayuda.js';

const bytes = (n, s = 1) => {
  const r = azar(s);
  return Uint8Array.from({ length: n }, () => Math.floor(r() * 256));
};
const oir = (t, e) => {
  const x = [];
  t.nodo.on(e, (d) => x.push(d));
  return x;
};

/** Fila de teléfonos separados 25 m con alcance de 30 m: cada uno solo ve a sus vecinos. */
async function fila(n, o) {
  const s = new Simulador(o),
    t = [];
  for (let i = 0; i < n; i++)
    t.push(await s.agregar(i * 25, 0, { nombre: 'ABCDEFGH'[i], dibujo: i, color: i }));
  return { s, t };
}

test('solo el destinatario abre un sello y nadie puede cambiarlo', async () => {
  const [a, b] = [await crearIdentidad(), await crearIdentidad()],
    atado = bytes(16);
  const [x, y] = await sellar(b.publica, [bytes(500), bytes(900, 2)], atado);
  const abre = await abrir(b, x, atado);
  assert.deepEqual(await abre(0, x), bytes(500));
  assert.deepEqual(await abre(1, y), bytes(900, 2));
  await assert.rejects(async () => (await abrir(a, x, atado))(0, x));
  await assert.rejects(async () => (await abrir(b, x, bytes(16, 9)))(0, x));
  const roto = x.slice();
  roto[100] ^= 1;
  await assert.rejects(async () => (await abrir(b, roto, atado))(0, roto));
});

test('un sobre alterado o firmado por otra persona se rechaza', async () => {
  const [a, b] = [await crearIdentidad(), await crearIdentidad()],
    s = await crearSobre(a, { tipo: TIPO.emergencia, base: bytes(50) });
  assert.ok(await sobreValido(s));
  assert.ok(!(await sobreValido({ ...s, publica: b.publica })));
  assert.ok(!(await sobreValido({ ...s, de: b.id })));
  const c = s.cabecera.slice();
  c[c.length - 1] ^= 1;
  assert.ok(!(await sobreValido({ ...s, cabecera: c })));
});

test('los símbolos de una clave son estables y distintos entre personas', async () => {
  const [a, b] = [await crearIdentidad(), await crearIdentidad()];
  assert.deepEqual(await simbolos(a.publica), await simbolos(a.publica));
  assert.notDeepEqual(await simbolos(a.publica), await simbolos(b.publica));
  assert.equal((await simbolos(a.publica)).length, 4);
});

test('el nombre recibido no puede traer controles ni partir un carácter', () => {
  const p = leerPerfil(escribirPerfil({ dibujo: 3, color: 2, nombre: 'Ana\u202E\u0007 ñ' }, 9));
  assert.deepEqual(p, { serie: 9, perfil: { dibujo: 3, color: 2, nombre: 'Ana ñ' } });
  assert.ok(
    !leerPerfil(
      escribirPerfil({ dibujo: 0, color: 0, nombre: 'ñ'.repeat(60) }),
    ).perfil.nombre.includes('\uFFFD'),
  );
});

test('una emergencia cruza cuatro saltos y todos la reciben completa', async () => {
  const { s, t } = await fila(5),
    cajas = t.map((x) => oir(x, 'mensaje')),
    detalles = t.map((x) => oir(x, 'detalle'));
  await s.avanzar(3000);
  const base = bytes(3400),
    detalle = bytes(3500, 2);
  await t[0].nodo.enviarSena({ base, detalle });
  const ms = await s.hasta(
    () =>
      cajas.slice(1).every((c) => c.length === 1) &&
      detalles.slice(1).every((d, i) => d.length === 1 || cajas[i + 1][0].detalle),
  );
  assert.ok(ms > 0 && ms < 3000, `${ms} ms`);
  const m = cajas[4][0];
  assert.equal(m.emergencia, true);
  assert.equal(m.saltos, 4);
  assert.equal(m.de, t[0].id);
  assert.deepEqual(m.base, base);
  assert.deepEqual(m.detalle ?? detalles[4][0].detalle, detalle);
});

test('un privado llega cifrado, confirma y los intermedios borran su copia', async () => {
  const { s, t } = await fila(4),
    caja = oir(t[3], 'mensaje'),
    estados = oir(t[0], 'estado'),
    ajenos = oir(t[1], 'mensaje');
  assert.ok(
    (await s.hasta(() => t[0].nodo.personas.has(t[3].id))) >= 0,
    'la presencia se propaga por la malla',
  );
  const base = bytes(3000),
    id = await t[0].nodo.enviarSena({ para: t[3].id, base, detalle: bytes(800, 3) });
  await s.hasta(() => t[1].nodo.almacen.leer(id)?.base.lista);
  assert.notDeepEqual(t[1].nodo.almacen.leer(id)?.base.datos.slice(65, 100), base.slice(0, 35));
  assert.ok((await s.hasta(() => estados.length)) >= 0);
  assert.deepEqual(caja[0].base, base);
  assert.deepEqual(estados[0], { id, quien: t[3].id, estado: 1 });
  t[3].nodo.marcarVisto(id, t[0].id);
  assert.ok((await s.hasta(() => estados.some((e) => e.estado === 2))) >= 0);
  assert.equal(ajenos.length, 0);
  for (const x of t.slice(0, 3)) assert.equal(x.nodo.almacen.leer(id), undefined);
});

test('alguien que camina lleva el mensaje entre dos grupos que nunca se ven', async () => {
  const s = new Simulador(),
    a = await s.agregar(0, 0),
    z = await s.agregar(500, 0),
    camina = await s.agregar(5, 0),
    caja = oir(z, 'mensaje');
  await s.avanzar(2000);
  await a.nodo.enviarSena({ base: bytes(4000) });
  await s.avanzar(3000);
  camina.x = 250;
  await s.avanzar(60_000);
  assert.equal(caja.length, 0);
  camina.x = 495;
  await s.hasta(() => caja.length, 20_000);
  assert.equal(caja.length, 1);
  assert.ok(caja[0].edad >= 60, `edad ${caja[0].edad}`);
});

test('si se corta a la mitad, sigue donde iba, incluso con otro vecino', async () => {
  const s = new Simulador({ velocidad: 4000 }),
    a = await s.agregar(0, 0),
    b = await s.agregar(0, 20),
    z = await s.agregar(28, 10),
    caja = oir(z, 'mensaje');
  z.x = 300;
  await s.avanzar(2000);
  const base = bytes(20_000),
    id = await a.nodo.enviarSena({ base });
  await s.hasta(() => b.nodo.almacen.leer(id)?.base.lista, 30_000);
  z.x = 28;
  await s.hasta(() => (z.nodo.almacen.leer(id)?.base.tengo ?? 0) > 8000);
  const antes = z.nodo.almacen.leer(id).base.tengo;
  s.encender(a, false);
  s.encender(b, false);
  await s.avanzar(3000);
  assert.ok(z.nodo.almacen.leer(id).base.tengo >= antes);
  const recibido = z.nodo.trafico.recibidos;
  s.encender(b, true);
  await s.hasta(() => caja.length, 30_000);
  assert.deepEqual(caja[0].base, base);
  assert.ok(z.nodo.trafico.recibidos - recibido < 14_500, 'no vuelve a descargar lo que ya tenía');
});

test('lo guardado sobrevive a un apagón, aunque el reloj quede mal', async () => {
  const disco = new Map(),
    d = { guardar: (k, v) => disco.set(k, structuredClone(v)), borrar: (k) => disco.delete(k) };
  const s = new Simulador(),
    a = await s.agregar(0, 0),
    b = await s.agregar(10, 0, { disco: d }),
    z = await s.agregar(400, 0),
    caja = oir(z, 'mensaje');
  await s.avanzar(2000);
  await a.nodo.enviarSena({ base: bytes(3000) });
  await s.avanzar(4000);
  s.encender(b, false);
  s.encender(a, false);
  // El teléfono vuelve con la fecha en 1970: el lapso negativo se ignora.
  for (const r of disco.values()) r.pared = Date.now() + 9e11;
  const c = await s.agregar(390, 0, { identidad: b.nodo.yo, disco: d });
  await c.nodo.restaurar([...disco.values()]);
  await s.hasta(() => caja.length, 10_000);
  assert.equal(caja.length, 1);
});

test('la edad se acumula por el camino y lo vencido desaparece', async () => {
  let ahora = 0;
  const al = new Almacen({ ahora: () => ahora }),
    yo = await crearIdentidad(),
    s = await crearSobre(yo, { tipo: TIPO.emergencia, base: bytes(10) });
  assert.ok(al.abrir(s, { edad: 23 * 3600, saltos: 1, mio: false, base: bytes(10) }));
  ahora = 30 * 60_000;
  assert.deepEqual(al.limpiar(), []);
  ahora = 61 * 60_000;
  assert.deepEqual(al.limpiar(), [s.id]);
  assert.equal(al.abrir(s, { edad: 0, saltos: 1, mio: false }), null, 'no vuelve a entrar');
});

test('la emergencia pasa delante de los privados que esperan', async () => {
  const s = new Simulador({ velocidad: 5000 }),
    a = await s.agregar(0, 0),
    b = await s.agregar(10, 0),
    caja = oir(b, 'mensaje');
  await s.avanzar(3000);
  for (let i = 0; i < 6; i++) await a.nodo.enviarSena({ para: b.id, base: bytes(8000, i) });
  await s.avanzar(200);
  await a.nodo.enviarSena({ base: bytes(3000, 50) });
  await s.hasta(() => caja.length === 7, 60_000);
  assert.ok(
    caja.findIndex((m) => m.emergencia) <= 1,
    `llegó en el puesto ${caja.findIndex((m) => m.emergencia)}`,
  );
});

test('una persona no puede llenar la memoria de los demás', async () => {
  const s = new Simulador(),
    a = await s.agregar(0, 0),
    b = await s.agregar(10, 0);
  await s.avanzar(2000);
  for (let i = 0; i < 30; i++) await a.nodo.enviarSena({ base: bytes(200, i) });
  await s.avanzar(15_000);
  assert.ok(b.nodo.almacen.todos().filter((r) => r.s.tipo === TIPO.emergencia).length <= 12);
});

test('un vecino que manda basura se desconecta y la malla sigue', async () => {
  const s = new Simulador(),
    a = await s.agregar(0, 0),
    b = await s.agregar(10, 0),
    caja = oir(b, 'mensaje'),
    r = azar(5);
  await s.avanzar(2000);
  let cerrado = false;
  const malo = {
    iniciado: false,
    pendiente: 0,
    enviar() {},
    cerrar() {
      cerrado = true;
      this.alCerrar?.();
    },
    alRecibir: null,
    alVaciar: null,
    alCerrar: null,
  };
  b.nodo.conectar(malo);
  for (let i = 0; i < 60; i++)
    malo.alRecibir?.(
      Uint8Array.from({ length: Math.floor(r() * 300) }, () => Math.floor(r() * 256)),
    );
  await s.avanzar(500);
  assert.ok(cerrado);
  await a.nodo.enviarSena({ base: bytes(1000) });
  await s.hasta(() => caja.length);
  assert.equal(caja.length, 1);
});

/* ---------- llamadas ---------- */

async function llamada(n) {
  const { s, t } = await fila(n),
    z = t[n - 1],
    timbre = oir(z, 'llamada'),
    ea = oir(t[0], 'llamada-estado'),
    ez = oir(z, 'llamada-estado'),
    ma = oir(t[0], 'medio'),
    mz = oir(z, 'medio');
  await s.hasta(() => t[0].nodo.personas.has(z.id));
  await t[0].nodo.llamadas.llamar(z.id);
  return { s, t, z, timbre, ea, ez, ma, mz };
}

test('una llamada cruza tres saltos en los dos sentidos y se cuelga', async () => {
  const { s, t, z, timbre, ea, ez, ma, mz } = await llamada(4);
  assert.ok((await s.hasta(() => timbre.length, 5000)) >= 0);
  assert.equal(timbre[0].con, t[0].id);
  await z.nodo.llamadas.contestar();
  await s.hasta(() => ea.some((e) => e.estado === 'activa'), 5000);
  for (let i = 0; i < 10; i++) {
    await t[0].nodo.llamadas.medio(bytes(280, i));
    await z.nodo.llamadas.medio(bytes(280, 100 + i));
    await s.avanzar(400);
  }
  assert.equal(mz.length, 10);
  assert.equal(ma.length, 10);
  assert.deepEqual(mz[3].datos, bytes(280, 3));
  await t[0].nodo.llamadas.colgar();
  await s.avanzar(1000);
  assert.equal(ez.at(-1).estado, 'fin');
  assert.equal(z.nodo.llamadas.actual, null);
});

test('a más de tres saltos no timbra', async () => {
  const { s, timbre, ea } = await llamada(5);
  await s.avanzar(50_000, 50);
  assert.equal(timbre.length, 0);
  assert.equal(ea.at(-1).motivo, 'sin respuesta');
});

test('si un teléfono del camino se apaga, la llamada sigue por otro', async () => {
  const s = new Simulador(),
    a = await s.agregar(0, 0),
    m1 = await s.agregar(22, 8),
    m2 = await s.agregar(22, -8),
    z = await s.agregar(44, 0),
    timbre = oir(z, 'llamada'),
    mz = oir(z, 'medio'),
    ea = oir(a, 'llamada-estado');
  await s.hasta(() => a.nodo.personas.has(z.id));
  await a.nodo.llamadas.llamar(z.id);
  await s.hasta(() => timbre.length);
  await z.nodo.llamadas.contestar();
  await s.avanzar(500);
  s.encender(a.nodo.llamadas.actual.camino[1] === m1.id ? m1 : m2, false);
  for (let i = 0; i < 20; i++) {
    await a.nodo.llamadas.medio(bytes(250, i));
    await s.avanzar(400);
  }
  assert.ok(ea.every((e) => e.estado !== 'fin'));
  assert.ok(mz.length >= 9, `llegaron ${mz.length} de 20`);
  assert.deepEqual(mz.at(-1).datos, bytes(250, 19));
});

test('rechazar y cancelar avisan al otro lado', async () => {
  const uno = await llamada(2);
  await uno.s.hasta(() => uno.timbre.length);
  await uno.z.nodo.llamadas.colgar();
  await uno.s.avanzar(1000);
  assert.equal(uno.ea.at(-1).motivo, 'rechazada');
  const dos = await llamada(2);
  await dos.s.hasta(() => dos.timbre.length);
  await dos.t[0].nodo.llamadas.colgar();
  await dos.s.avanzar(10_000);
  assert.equal(dos.ez.at(-1).estado, 'fin');
});

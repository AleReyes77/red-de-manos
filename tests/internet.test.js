import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { RELE, direccionRele } from '../src/app/rele.js';
import { deHex } from '../src/core/bytes.js';
import { citaCon, citaDeCodigo, crearIdentidad } from '../src/core/crypto.js';
import { INVITACION_MS, Internet } from '../src/core/mesh/internet.js';
import { Simulador } from '../src/core/mesh/simulador.js';
import { MAX_TRAMA, Rele, TRAMA } from '../src/core/rele.js';
import { atenderRele } from '../tools/rele-ws.js';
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

/** Teléfonos simulados que además tienen internet. */
class Mundo extends Simulador {
  rele = new Rele({ ahora: () => this.ahora });
  /** @type {{t: any, i: Internet}[]} */
  red = [];
  /** Todo lo que ve el relevo. @type {Uint8Array[]} */
  visto = [];
  /** Un relevo tramposo: qué entrega en lugar de cada trama. @type {((b: Uint8Array) => Uint8Array[]) | null} */
  altera = null;
  hayRele = true;
  /** El alojamiento tarda en decirle al relevo que una conexión se cerró. */
  cierreLento = false;
  cables = new Set();

  async persona(x, y, { internet = true, ...o } = {}) {
    const t = await this.agregar(x, y, o);
    if (!internet) return t;
    const unidos = [];
    const i = new Internet({
      yo: t.nodo.yo,
      ahora: () => this.ahora,
      abrir: () => this.#cable(),
      alConectar: (e) => t.nodo.conectar(e),
      lejanas: (n) => t.nodo.lejanas(n),
      alUnirse: (id) => unidos.push(id),
    });
    i.encender(true);
    this.red.push({ t, i });
    return Object.assign(t, { i, unidos });
  }

  #cable() {
    const c = { alRecibir: null, alCerrar: null, abierto: true, enviar: null, cerrar: null };
    let v = null;
    c.cerrar = () => {
      if (!c.abierto) return;
      c.abierto = false;
      this.cables.delete(c);
      if (!this.cierreLento) v?.salir();
      queueMicrotask(() => c.alCerrar?.());
    };
    c.enviar = (b) => {
      if (!c.abierto) return;
      this.visto.push(b);
      queueMicrotask(() => v?.recibir(b));
    };
    this.cables.add(c);
    queueMicrotask(() => {
      if (!this.hayRele) return c.cerrar();
      v = this.rele.entrar({
        pendiente: 0,
        cerrar: () => c.cerrar(),
        enviar: (b) => {
          for (const x of this.altera ? this.altera(b) : [b])
            queueMicrotask(() => c.abierto && c.alRecibir?.(x));
        },
      });
    });
    return c;
  }

  async avanzar(ms, paso = 50) {
    for (let t = 0; t < ms; t += paso) {
      await super.avanzar(paso, paso);
      for (const { i } of this.red) {
        i.tic();
        await i.quieto();
      }
    }
  }

  /** Presenta a dos personas en persona y las aleja. */
  async conocer(a, b) {
    const { x, y } = b;
    Object.assign(b, { x: a.x + 5, y: a.y });
    assert.ok(
      (await this.hasta(() => a.nodo.personas.has(b.id) && b.nodo.personas.has(a.id))) >= 0,
    );
    Object.assign(b, { x, y });
    await this.avanzar(500);
  }
}

const contiene = (b, x) => Buffer.from(b).includes(Buffer.from(x));

/* ---------- el relevo ---------- */

function visitante(rele) {
  const o = { salidas: [], cerrado: false, pendiente: 0 };
  o.v = rele.entrar({
    enviar: (b) => o.salidas.push(b),
    cerrar: () => {
      o.cerrado = true;
    },
    get pendiente() {
      return o.pendiente;
    },
  });
  o.espera = (f, lado) => o.v.recibir(Uint8Array.of(TRAMA.espera, ...f, lado));
  o.ultima = () => o.salidas.at(-1);
  return o;
}
const F = bytes(16, 7);

test('el relevo solo junta la misma ficha por lados opuestos', () => {
  const rele = new Rele({ ahora: () => 0 }),
    [a, b, c, d] = [0, 0, 0, 0].map(() => visitante(rele));
  a.espera(F, 0);
  c.espera(bytes(16, 8), 1);
  assert.equal(a.salidas.length, 1, 'solo el saludo');
  b.espera(F, 1);
  assert.equal(a.ultima()[0], TRAMA.abre);
  assert.equal(b.ultima()[0], TRAMA.abre);
  const canal = b.ultima().slice(-2);
  b.v.recibir(Uint8Array.of(TRAMA.dato, ...canal, 1, 2, 3));
  assert.deepEqual([...a.ultima().slice(3)], [1, 2, 3]);
  assert.equal(c.salidas.length, 1, 'nadie más lo recibe');
  // Quien vuelve con otra conexión ocupa su lugar y el otro lado se entera.
  d.espera(F, 1);
  assert.deepEqual(
    a.salidas.slice(-2).map((x) => x[0]),
    [TRAMA.cierra, TRAMA.abre],
  );
  d.v.salir();
  assert.equal(a.ultima()[0], TRAMA.cierra);
});

test('el relevo echa a quien manda basura, abusa o no lee', () => {
  let t = 0;
  const rele = new Rele({ ahora: () => t });
  for (const malo of [new Uint8Array(0), Uint8Array.of(99), Uint8Array.of(TRAMA.espera, 1, 2)]) {
    const v = visitante(rele);
    v.v.recibir(malo);
    assert.ok(v.cerrado);
  }
  const grande = visitante(rele);
  grande.v.recibir(new Uint8Array(MAX_TRAMA + 1));
  assert.ok(grande.cerrado);
  const muchas = visitante(rele);
  for (let i = 0; i < 65; i++) muchas.espera(bytes(16, 100 + i), 0);
  assert.ok(muchas.cerrado);
  const ambos = visitante(rele);
  ambos.espera(F, 0);
  ambos.espera(F, 1);
  assert.ok(ambos.cerrado);

  const a = visitante(rele),
    b = visitante(rele);
  a.espera(F, 0);
  b.espera(F, 1);
  const x = new Uint8Array(4000);
  x.set([TRAMA.dato, ...b.ultima().slice(-2)]);
  let frena = 0;
  for (let i = 0; i < 200; i++) frena = Math.max(frena, b.v.recibir(x));
  assert.ok(frena > 1000, 'pide esperar a quien va demasiado rápido');
  a.pendiente = 2e6;
  b.v.recibir(x);
  assert.ok(a.cerrado, 'quien no lee se desconecta');
  assert.ok(!b.cerrado);
  t = 80_000;
  rele.tic();
  assert.ok(b.cerrado, 'quien calla se desconecta');
  assert.equal(rele.conexiones, 0);
});

test('cada pareja llega a la misma ficha y nadie más', async () => {
  const [a, b, c] = await Promise.all([crearIdentidad(), crearIdentidad(), crearIdentidad()]);
  const ab = await citaCon(a, b.publica),
    ba = await citaCon(b, a.publica),
    ac = await citaCon(a, c.publica);
  assert.deepEqual(ab, ba);
  assert.notDeepEqual(ab.ficha, ac.ficha);
  assert.notDeepEqual(ab.ficha, ab.base.slice(0, 16));
  const k = await citaDeCodigo(Uint8Array.of(1, 2, 3, 4, 5, 6));
  assert.notDeepEqual(k.ficha, (await citaDeCodigo(Uint8Array.of(1, 2, 3, 4, 6, 5))).ficha);
});

/* ---------- la malla por internet ---------- */

async function lejos() {
  const m = new Mundo(),
    a = await m.persona(0, 0, { nombre: 'Marta', dibujo: 3 }),
    b = await m.persona(5000, 0, { nombre: 'Luis', dibujo: 9 });
  await m.conocer(a, b);
  assert.ok((await m.hasta(() => a.nodo.medioDe(b.id) === 'internet', 20_000)) >= 0);
  return { m, a, b };
}

test('dos personas lejos se escriben por internet y el relevo no ve nada', async () => {
  const { m, a, b } = await lejos(),
    caja = oir(b, 'mensaje'),
    estados = oir(a, 'estado');
  assert.deepEqual(a.nodo.cercanos, []);
  const base = bytes(3600, 2),
    detalle = bytes(4000, 3);
  await a.nodo.enviarSena({ para: b.id, base, detalle });
  await m.hasta(() => estados.length, 20_000);
  assert.equal(estados[0].quien, b.id);
  assert.deepEqual(caja[0].base, base);
  // Ni nombres, ni identificadores, ni claves, ni el mensaje.
  const secretos = [
    'Marta',
    'Luis',
    deHex(a.id),
    deHex(b.id),
    a.nodo.yo.publica.slice(1, 33),
    b.nodo.yo.publica.slice(66, 98),
    base.slice(100, 132),
  ];
  assert.ok(m.visto.length > 20);
  for (const x of m.visto) for (const s of secretos) assert.ok(!contiene(x, s));
});

test('una emergencia larga pasa entera y respeta el tamaño de trama', async () => {
  const { m, a, b } = await lejos(),
    caja = oir(b, 'mensaje'),
    detalle = oir(b, 'detalle'),
    d = bytes(90_000, 5);
  await a.nodo.enviarSena({ base: bytes(60_000, 4), detalle: d });
  await m.hasta(() => detalle.length, 60_000);
  assert.equal(caja.length, 1);
  assert.deepEqual(detalle[0].detalle, d);
  assert.ok(m.visto.every((x) => x.length <= MAX_TRAMA));
});

test('una llamada funciona por internet', async () => {
  const { m, a, b } = await lejos(),
    timbre = oir(b, 'llamada'),
    ea = oir(a, 'llamada-estado'),
    ma = oir(a, 'medio'),
    mb = oir(b, 'medio');
  await a.nodo.llamadas.llamar(b.id);
  assert.ok((await m.hasta(() => timbre.length, 5000)) >= 0);
  await b.nodo.llamadas.contestar();
  assert.ok((await m.hasta(() => ea.some((e) => e.estado === 'activa'), 5000)) >= 0);
  for (let i = 0; i < 8; i++) {
    await a.nodo.llamadas.medio(bytes(280, i));
    await b.nodo.llamadas.medio(bytes(280, 50 + i));
    await m.avanzar(400);
  }
  assert.equal(mb.length, 8);
  assert.equal(ma.length, 8);
  await a.nodo.llamadas.colgar();
  await m.avanzar(500);
  assert.equal(b.nodo.llamadas.actual, null);
});

test('al acercarse se deja internet y al alejarse se vuelve a él', async () => {
  const { m, a, b } = await lejos();
  b.x = 5;
  assert.ok((await m.hasta(() => a.nodo.medioDe(b.id) === 'cerca', 10_000)) >= 0);
  await m.avanzar(8000);
  assert.equal(b.nodo.medioDe(a.id), 'cerca');
  assert.deepEqual(a.nodo.cercanos, [b.id]);
  const antes = m.visto.length;
  await a.nodo.enviarSena({ para: b.id, base: bytes(3000) });
  await m.avanzar(3000);
  assert.ok(m.visto.length - antes <= 2, 'de cerca, nada pasa por el relevo');
  b.x = 5000;
  assert.ok((await m.hasta(() => a.nodo.medioDe(b.id) === 'internet', 20_000)) >= 0);
  assert.ok((await m.hasta(() => b.nodo.medioDe(a.id) === 'internet', 20_000)) >= 0);
});

test('al apagar internet la otra persona lo sabe enseguida', async () => {
  const m = new Mundo(),
    a = await m.persona(0, 0),
    b = await m.persona(1000, 0);
  await m.conocer(a, b);
  assert.ok((await m.hasta(() => b.nodo.medioDe(a.id) === 'internet', 10_000)) >= 0);
  m.cierreLento = true;
  a.i.encender(false);
  await m.avanzar(500);
  assert.deepEqual(b.nodo.vecinos, []);
});

test('basta que un teléfono del grupo tenga internet', async () => {
  const m = new Mundo(),
    a = await m.persona(0, 0, { internet: false, nombre: 'A' }),
    b = await m.persona(28, 0),
    c = await m.persona(9000, 0);
  await m.conocer(b, c);
  assert.ok(!a.nodo.cercanos.includes(c.id));
  // Que A y C se conozcan depende solo de los avisos que pasan por B.
  assert.ok(
    (await m.hasta(() => c.nodo.personas.has(a.id) && a.nodo.personas.has(c.id), 40_000)) >= 0,
  );
  const cc = oir(c, 'mensaje'),
    ca = oir(a, 'mensaje');
  await a.nodo.enviarSena({ base: bytes(3000) });
  await c.nodo.enviarSena({ para: a.id, base: bytes(2000, 6) });
  assert.ok((await m.hasta(() => cc.length && ca.length, 30_000)) >= 0);
  assert.deepEqual(ca[0].base, bytes(2000, 6));
});

test('con el código de seis dibujos se unen dos personas que nunca se vieron', async () => {
  const m = new Mundo(),
    a = await m.persona(0, 0, { nombre: 'Marta' }),
    b = await m.persona(8000, 0, { nombre: 'Luis' }),
    c = await m.persona(16_000, 0);
  await m.avanzar(500);
  const codigo = await a.i.invitar();
  assert.equal(codigo.length, 6);
  await c.i.aceptar([...codigo].reverse().map((v, i) => (i ? v : (v + 1) % 64)));
  await m.avanzar(3000);
  assert.equal(c.nodo.personas.size, 0, 'con otro código no pasa nada');
  await b.i.aceptar(codigo);
  assert.ok((await m.hasta(() => a.unidos.length && b.unidos.length, 10_000)) >= 0);
  assert.deepEqual([a.unidos, b.unidos], [[b.id], [a.id]]);
  assert.equal(a.nodo.personas.get(b.id)?.perfil.nombre, 'Luis');
  // El código ya se usó.
  await c.i.aceptar(codigo);
  await m.avanzar(5000);
  assert.equal(c.nodo.personas.has(a.id), false);
  // Tras un corte se encuentran sin código.
  for (const x of [...m.cables]) x.cerrar();
  await m.avanzar(200);
  assert.equal(a.nodo.medioDe(b.id), null);
  assert.ok((await m.hasta(() => a.nodo.medioDe(b.id) === 'internet', 30_000)) >= 0);
});

test('un código sin usar vence', async () => {
  const m = new Mundo(),
    a = await m.persona(0, 0),
    b = await m.persona(8000, 0),
    codigo = await a.i.invitar();
  await m.avanzar(INVITACION_MS + 2000, 2000);
  await b.i.aceptar(codigo);
  await m.avanzar(5000);
  assert.equal(b.nodo.personas.size, 0);
});

test('si el relevo altera o repite algo, el enlace se corta y no entra nada falso', async () => {
  const { m, a, b } = await lejos(),
    caja = oir(b, 'mensaje');
  let tocadas = 0;
  m.altera = (x) => {
    if (x[0] !== TRAMA.dato || x.length < 200) return [x];
    tocadas++;
    const y = x.slice();
    y[y.length - 1] ^= 1;
    return [y];
  };
  await a.nodo.enviarSena({ base: bytes(3000) });
  await m.avanzar(3000);
  assert.ok(tocadas > 0);
  assert.equal(caja.length, 0);
  m.altera = null;
  assert.ok((await m.hasta(() => caja.length, 30_000)) >= 0, 'al dejar de alterar, llega');

  // Repetir una trama buena también corta: cada una lleva su número.
  const cortes = [];
  a.nodo.on('vecinos', (v) => cortes.push(v.length));
  b.nodo.on('vecinos', (v) => cortes.push(v.length));
  let repetidas = 0;
  m.altera = (x) => (x[0] === TRAMA.dato && !repetidas++ ? [x, x] : [x]);
  await a.nodo.enviarSena({ base: bytes(1000, 9) });
  await m.avanzar(1500);
  assert.equal(repetidas > 0 && cortes.includes(0), true);
});

test('sin relevo la malla sigue igual y se reintenta con calma', async () => {
  const m = new Mundo();
  m.hayRele = false;
  const a = await m.persona(0, 0),
    b = await m.persona(10, 0),
    caja = oir(b, 'mensaje');
  await m.hasta(() => a.nodo.vecinos.length);
  await a.nodo.enviarSena({ base: bytes(2000) });
  assert.ok((await m.hasta(() => caja.length, 10_000)) >= 0);
  assert.equal(a.i.estado, 'buscando');
  let intentos = 0;
  const abre = m.cables.add.bind(m.cables);
  m.cables.add = (c) => (intentos++, abre(c));
  await m.avanzar(300_000, 500);
  assert.ok(intentos > 4 && intentos < 40, `${intentos} intentos de dos teléfonos en 5 minutos`);
  m.hayRele = true;
  assert.ok((await m.hasta(() => a.i.estado === 'conectado', 90_000)) >= 0);
  a.i.encender(false);
  assert.equal(a.i.estado, 'apagado');
  assert.deepEqual(a.nodo.cercanos, [b.id], 'apagar internet no corta lo cercano');
});

test('un relevo dormido que despierta al minuto se alcanza enseguida', async () => {
  const m = new Mundo();
  m.hayRele = false;
  const xs = [];
  // Varios, porque cada espera lleva algo de azar.
  for (let i = 0; i < 6; i++) xs.push(await m.persona(i * 1000, 0));
  await m.avanzar(60_000, 500);
  m.hayRele = true;
  const ms = await m.hasta(() => xs.every((x) => x.i.estado === 'conectado'), 60_000);
  assert.ok(ms >= 0 && ms <= 14_000, `tardaron ${ms} ms`);
});

/* ---------- WebSocket ---------- */

test('el relevo atiende WebSocket de verdad', async (t) => {
  const s = createServer((_, r) => r.end());
  atenderRele(s, { porIp: 3 });
  await new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(undefined)));
  t.after(() => {
    s.closeAllConnections();
    s.close();
  });
  const url = `ws://127.0.0.1:${/** @type {any} */ (s.address()).port}/rele`;
  const abre = (u = url) =>
    new Promise((ok) => {
      const w = new WebSocket(u),
        o = { w, xs: [], fin: 0 };
      w.binaryType = 'arraybuffer';
      w.onmessage = (e) => {
        o.xs.push(new Uint8Array(e.data));
        if (o.xs.length === 1) ok(o);
      };
      w.onclose = (e) => {
        o.fin = e.code;
        ok(o);
      };
    });
  const hasta = async (f) => {
    for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(f());
  };
  const a = await abre(),
    b = await abre();
  assert.deepEqual([...a.xs[0]], [TRAMA.hola, 1]);
  a.w.send(Uint8Array.of(TRAMA.espera, ...F, 0));
  b.w.send(Uint8Array.of(TRAMA.espera, ...F, 1));
  await hasta(() => a.xs.length === 2 && b.xs.length === 2);
  // Muchas tramas de golpe, de todos los largos de cabecera.
  const largos = [1, 120, 121, 122, 123, 124, 500, 4000];
  for (const n of largos)
    a.w.send(new Uint8Array([TRAMA.dato, ...a.xs[1].slice(-2), ...bytes(n, n)]));
  await hasta(() => b.xs.length === 2 + largos.length);
  largos.forEach((n, i) => assert.deepEqual(b.xs[2 + i].slice(3), bytes(n, n)));

  const c = await abre();
  assert.equal((await abre()).xs.length, 0, 'pasado el límite por dirección no entra');
  c.w.send('hola');
  await hasta(() => c.fin);
  assert.equal(c.fin, 1003);
  const d = await abre();
  d.w.send(new Uint8Array(9000));
  await hasta(() => d.fin);
  assert.equal(d.fin, 1009);
  a.w.close();
  await hasta(() => b.xs.at(-1)[0] === TRAMA.cierra);
  assert.equal((await abre(url.replace('/rele', '/otra'))).xs.length, 0);
  b.w.close();
});

test('la laptop prueba con su propio relevo y los teléfonos usan el de internet', (t) => {
  t.after(() => Reflect.deleteProperty(globalThis, 'location'));
  const en = (/** @type {string} */ u) => {
    Object.defineProperty(globalThis, 'location', { value: new URL(u), configurable: true });
    return direccionRele();
  };
  assert.equal(en('http://127.0.0.1:5530/app.html'), 'ws://127.0.0.1:5530/rele');
  assert.equal(en('https://red-de-manos.invalid/app.html'), RELE || null);
});

test('las páginas solo pueden conectarse al propio sitio y al relevo configurado', () => {
  if (RELE) assert.match(RELE, /^wss:\/\/[^/]+\/rele$/, 'Android exige conexión segura');
  const esperado = ["'self'", ...(RELE ? [new URL(RELE).origin] : [])].join(' ');
  for (const f of ['app.html', 'index.html']) {
    const html = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.equal(/connect-src ([^;]+);/.exec(html)?.[1], esperado, f);
  }
});

/** Mapa de la malla: teléfonos simulados con el motor real de la app. */

import { DIBUJOS } from '../core/crypto.js';
import { Simulador } from '../core/mesh/simulador.js';

const NS = 'http://www.w3.org/2000/svg';
/** Metros → unidades del dibujo. */
const K = 6.4;
const INICIO = [
  [14, 20],
  [32, 11],
  [30, 36],
  [47, 26],
  [52, 50],
  [70, 36],
  [139, 22],
  [146, 47],
  [160, 33],
  [172, 14],
  [168, 54],
];

const nuevo = (/** @type {string} */ n, /** @type {Record<string, any>} */ a = {}) => {
  const e = document.createElementNS(NS, n);
  for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
  return e;
};

/**
 * @param {SVGSVGElement} svg
 * @param {{alResultado: (texto: string) => void}} o
 */
export function crearMapa(svg, { alResultado }) {
  /** @type {Simulador} */
  let sim;
  /** @type {{t: import('../core/mesh/simulador.js').Telefono, g: SVGElement, alcance: SVGElement}[]} */
  let vistas = [];
  /** @type {import('../core/mesh/simulador.js').Telefono | null} */
  let andante = null;
  let camina = true,
    sentido = 1,
    turno = 0,
    ocupado = false,
    visible = false;
  let envio =
    /** @type {{id: string, t0: number, de: string, llegadas: Map<string, number>} | null} */ (
      null
    );
  const capaA = nuevo('g'),
    capaU = nuevo('g'),
    capaT = nuevo('g');
  // El recorrido de quien camina entre los dos grupos.
  svg.append(
    capaA,
    nuevo('path', { class: 'senda', d: `M${80 * K} ${40 * K}H${128 * K}` }),
    capaU,
    capaT,
  );

  async function reiniciar() {
    const mio = ++turno,
      s = new Simulador({ alcance: 30, velocidad: 20_000 });
    vistas = [];
    envio = null;
    andante = null;
    capaA.replaceChildren();
    capaU.replaceChildren();
    capaT.replaceChildren();
    alResultado('');
    for (const [i, [x, y]] of [...INICIO, [84, 40]].entries()) {
      const t = await s.agregar(x, y, { dibujo: i, color: i });
      if (mio !== turno) return;
      if (i === INICIO.length) andante = t;
      const alcance = nuevo('circle', { class: 'alcance', r: 30 * K }),
        g = nuevo('g', { class: 'tel', tabindex: 0, role: 'button' });
      g.append(
        nuevo('circle', { class: 'c', r: 26 }),
        Object.assign(nuevo('text'), { textContent: DIBUJOS[i * 3 + 1] }),
      );
      capaA.append(alcance);
      capaT.append(g);
      const v = { t, g, alcance };
      vistas.push(v);
      mover(v);
      t.nodo.on('mensaje', (m) => {
        if (envio && m.id === envio.id && !envio.llegadas.has(t.id)) {
          envio.llegadas.set(t.id, s.ahora - envio.t0);
          contar();
        }
      });
    }
    sim = s;
    pintar();
  }

  /** Arrastrar mueve; tocar enciende o apaga. */
  function mover(v) {
    let ini = /** @type {{x: number, y: number, movio: boolean} | null} */ (null);
    const punto = (/** @type {PointerEvent} */ e) => {
      const m = /** @type {DOMMatrix} */ (svg.getScreenCTM()).inverse(),
        p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
      return { x: p.x / K, y: p.y / K };
    };
    const conmutar = () => {
      sim.encender(v.t, !v.t.encendido);
      if (envio) contar();
    };
    v.g.addEventListener('pointerdown', (e) => {
      ini = { ...punto(e), movio: false };
      v.g.setPointerCapture(e.pointerId);
    });
    v.g.addEventListener('pointermove', (e) => {
      if (!ini) return;
      const p = punto(e);
      if (!ini.movio && Math.hypot(p.x - ini.x, p.y - ini.y) < 1.2) return;
      ini.movio = true;
      v.t.x = Math.max(4, Math.min(181, p.x));
      v.t.y = Math.max(4, Math.min(69, p.y));
      if (v.t === andante) camina = false;
    });
    v.g.addEventListener('pointerup', () => {
      if (ini && !ini.movio) conmutar();
      ini = null;
    });
    v.g.addEventListener('keydown', (e) => {
      const d = { ArrowLeft: [-3, 0], ArrowRight: [3, 0], ArrowUp: [0, -3], ArrowDown: [0, 3] }[
        /** @type {any} */ (e).key
      ];
      if (d) {
        v.t.x += d[0];
        v.t.y += d[1];
        e.preventDefault();
      } else if (['Enter', ' '].includes(/** @type {any} */ (e).key)) {
        conmutar();
        e.preventDefault();
      }
    });
  }

  function contar() {
    if (!envio) return;
    const total = vistas.length - 1,
      n = envio.llegadas.size,
      seg = Math.max(0, ...envio.llegadas.values()) / 1000;
    const s = seg.toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    alResultado(
      n === total
        ? `Llegó a los ${total} teléfonos en ${s} segundos.`
        : n
          ? `Llegó a ${n} de ${total} teléfonos. El último, a los ${s} segundos.`
          : 'Buscando teléfonos cercanos…',
    );
  }

  /** @param {{base: Uint8Array, detalle: Uint8Array | null}} m */
  async function enviar(m) {
    const de = vistas.find((v) => v.t.encendido && v.t !== andante)?.t;
    if (!de) {
      alResultado('Enciende al menos un teléfono para enviar.');
      return;
    }
    const t0 = sim.ahora;
    envio = { id: '', t0, de: de.id, llegadas: new Map() };
    contar();
    envio.id = await de.nodo.enviarSena(m);
  }

  function pintar() {
    if (!sim) return;
    for (const { t, g, alcance } of vistas) {
      const tr = `translate(${t.x * K} ${t.y * K})`,
        r = envio && t.nodo.almacen.leer(envio.id);
      g.setAttribute('transform', tr);
      alcance.setAttribute('transform', tr);
      alcance.setAttribute('visibility', t.encendido ? 'visible' : 'hidden');
      const clase = [
        'tel',
        !t.encendido && 'apagado',
        envio?.de === t.id ? 'origen' : envio?.llegadas.has(t.id) ? 'tiene' : r ? 'parte' : '',
      ]
        .filter(Boolean)
        .join(' ');
      if (g.getAttribute('class') !== clase) {
        g.setAttribute('class', clase);
        g.setAttribute(
          'aria-label',
          `Teléfono ${t.encendido ? 'encendido' : 'apagado'}${envio?.llegadas.has(t.id) ? ', recibió el mensaje' : ''}`,
        );
      }
    }
    while (capaU.childElementCount > sim.uniones.length) capaU.lastElementChild?.remove();
    while (capaU.childElementCount < sim.uniones.length) capaU.append(nuevo('line'));
    sim.uniones.forEach((u, i) => {
      const l = capaU.children[i];
      // Dos datos que solo usa el dibujo: bytes ya contados y último envío.
      const d = /** @type {any} */ (u);
      l.setAttribute('x1', String(u.a.x * K));
      l.setAttribute('y1', String(u.a.y * K));
      l.setAttribute('x2', String(u.b.x * K));
      l.setAttribute('y2', String(u.b.y * K));
      if (u.bytes - (d.vistos ?? 0) > 300) d.pasa = sim.ahora;
      d.vistos = u.bytes;
      l.setAttribute('class', sim.ahora - (d.pasa ?? -1e9) < 180 ? 'union pasa' : 'union');
    });
  }

  let antes = performance.now();
  async function paso() {
    const t = performance.now(),
      dt = Math.min(60, t - antes);
    antes = t;
    if (!sim || ocupado || !visible) return;
    ocupado = true;
    const s = sim;
    if (camina && andante?.encendido) {
      // Unos 10 m/s: más rápido que caminar, para no hacer esperar a quien mira.
      andante.x += (sentido * dt) / 100;
      if (andante.x > 128) sentido = -1;
      else if (andante.x < 80) sentido = 1;
    }
    try {
      await s.avanzar(dt, dt);
    } finally {
      ocupado = false;
    }
    if (s === sim) pintar();
  }
  new IntersectionObserver((e) => {
    visible = e[0].isIntersecting;
    antes = performance.now();
  }).observe(svg);
  const ciclo = () => {
    requestAnimationFrame(ciclo);
    void paso();
  };
  ciclo();
  void reiniciar();

  return {
    enviar,
    reiniciar,
    /** @param {boolean} si */ caminar: (si) => {
      camina = si;
    },
  };
}

/** Reproduce señas recibidas en uno o varios lienzos. */

import { decodificarMensaje } from '../core/codec/codec.js';
import { FPS, HAY, poseEn } from '../core/skeleton.js';
import { ajustar, dibujarPose } from '../avatar/avatar.js';

/** @typedef {import('../core/skeleton.js').Grabacion} Grabacion */

/** @type {Map<string, Grabacion>} */
const leidas = new Map();

/** Abre un mensaje guardado; null si está dañado. @param {import('./nucleo.js').Mensaje} m */
export function abrirMensaje(m) {
  const clave = `${m.id}${m.detalle ? '+' : ''}`;
  let g = leidas.get(clave);
  if (g) return g;
  try {
    g = decodificarMensaje(m.base, m.detalle);
  } catch {
    try {
      g = decodificarMensaje(m.base, null);
    } catch (e) {
      console.warn('Mensaje ilegible:', e);
      return null;
    }
  }
  leidas.set(clave, g);
  if (leidas.size > 16) leidas.delete(/** @type {string} */ (leidas.keys().next().value));
  return g;
}

/** Cuadro que mejor representa la seña: manos visibles y en alto, cerca del centro. @param {Grabacion} g */
export function portada(g) {
  let mejor = 0,
    valor = -Infinity;
  for (let i = 0; i < g.n; i += 3) {
    const p = poseEn(g, i),
      v =
        (g.hay[i] & HAY.manoI ? 1 : 0) +
        (g.hay[i] & HAY.manoD ? 1 : 0) +
        Math.max(p.brazos[4][1], p.brazos[5][1]) * 0.6 -
        Math.abs(i / g.n - 0.5);
    if (v > valor) {
      valor = v;
      mejor = i;
    }
  }
  return mejor;
}

/**
 * Reproduce en bucle, con una pausa breve entre vueltas.
 * @param {HTMLCanvasElement} lienzo @param {Grabacion} g
 * @param {{girable?: boolean, fps?: number}} [o]
 */
export function reproducir(lienzo, g, { girable = false, fps = 60 } = {}) {
  let vivo = true,
    t = 0,
    antes = performance.now(),
    dibujado = 0,
    giro = 0,
    velocidad = 1;
  let arrastre = /** @type {{x: number, g: number} | null} */ (null);
  const largo = g.n / FPS + 0.7;
  if (girable) {
    lienzo.addEventListener('pointerdown', (e) => {
      arrastre = { x: e.clientX, g: giro };
      lienzo.setPointerCapture(e.pointerId);
    });
    lienzo.addEventListener('pointermove', (e) => {
      if (arrastre)
        giro = Math.max(-1.3, Math.min(1.3, arrastre.g + (e.clientX - arrastre.x) / 130));
    });
    for (const f of ['pointerup', 'pointercancel'])
      lienzo.addEventListener(f, () => {
        arrastre = null;
      });
  }
  const paso = (/** @type {number} */ ahora) => {
    if (!vivo) return;
    requestAnimationFrame(paso);
    t += (Math.min(200, ahora - antes) / 1000) * velocidad;
    antes = ahora;
    if (t > largo) t = 0;
    if (ahora - dibujado < 1000 / fps - 4) return;
    dibujado = ahora;
    if (!arrastre && Math.abs(giro) > 0.001) giro *= 0.94;
    ajustar(lienzo);
    dibujarPose(lienzo, poseEn(g, Math.min(g.n - 1, t * FPS)), { giro });
  };
  requestAnimationFrame(paso);
  return {
    parar: () => {
      vivo = false;
    },
    /** Cambia a una versión más fina de la misma seña. @param {Grabacion} otra */ cambiar: (
      otra,
    ) => {
      g = otra;
    },
    /** @param {number} v */ velocidad: (v) => {
      velocidad = v;
    },
    /** Fracción de la seña ya mostrada. */ get avance() {
      return Math.min(1, t / (g.n / FPS));
    },
  };
}

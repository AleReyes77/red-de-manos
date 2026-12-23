/** Ayudas mínimas para armar pantallas. */

import { DIBUJOS } from '../core/crypto.js';
import { ICONO } from './iconos.js';

/** Fondos de cada persona: claros, para que el dibujo se distinga. */
export const COLORES = [
  '#ffc42e',
  '#f4926b',
  '#8fd6b4',
  '#9fcdf2',
  '#eeb0cf',
  '#cdbcf3',
  '#d8e06b',
  '#eee0c4',
];
/** Los cuatro colores de los símbolos: se distinguen también por claridad. */
export const TONOS = ['#ffffff', '#ffc42e', '#5fa8e0', '#1c3a47'];

/**
 * @param {string} etiqueta `nombre.clase.clase`
 * @param {Record<string, any>} [props] los que empiezan por `on` son eventos; `aria-*` y `role`, atributos
 * @param {...(Node | string | null | false | undefined)} hijos
 * @returns {any}
 */
export function h(etiqueta, props = {}, ...hijos) {
  const [n, ...clases] = etiqueta.split('.'),
    e = document.createElement(n);
  if (clases.length) e.className = clases.join(' ');
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k.startsWith('aria-') || k === 'role' || k === 'tabindex')
      e.setAttribute(k, String(v));
    else /** @type {any} */ (e)[k] = v;
  }
  e.append(
    .../** @type {any[]} */ (hijos.filter((x) => x !== null && x !== undefined && x !== false)),
  );
  return e;
}

/** @param {keyof typeof ICONO} nombre */
export function icono(nombre) {
  const s = h('span.icono');
  s.innerHTML = ICONO[nombre]; // texto fijo del propio programa
  return s;
}

/**
 * Botón con ícono y, si se da, una palabra debajo.
 * @param {keyof typeof ICONO} dibujo @param {string} etiqueta @param {() => void} alTocar @param {{clase?: string, palabra?: string}} [o]
 */
export const boton = (dibujo, etiqueta, alTocar, { clase = '', palabra = '' } = {}) =>
  h(
    'button',
    { type: 'button', className: `b ${clase}`, 'aria-label': etiqueta, onclick: alTocar },
    icono(dibujo),
    palabra && h('span.palabra', {}, palabra),
  );

/** Dibujo y color de una persona. @param {import('../core/mesh/mensaje.js').Perfil | undefined} p @param {string} [clase] */
export function ficha(p, clase = '') {
  const e = h(
    'span',
    { className: `ficha ${clase}`, 'aria-hidden': 'true' },
    DIBUJOS[(p?.dibujo ?? 0) % DIBUJOS.length],
  );
  e.style.setProperty('--c', COLORES[(p?.color ?? 0) % COLORES.length]);
  return e;
}

/** Cómo se nombra a alguien en voz: su nombre o su dibujo. @param {import('../core/mesh/mensaje.js').Perfil | undefined} p */
export const nombreDe = (p) => p?.nombre || `persona ${DIBUJOS[(p?.dibujo ?? 0) % DIBUJOS.length]}`;

/** @param {number} fecha */
export function hace(fecha) {
  const m = Math.max(0, Math.round((Date.now() - fecha) / 60_000));
  return m < 1
    ? 'ahora'
    : m < 60
      ? `${m} min`
      : m < 1440
        ? `${Math.round(m / 60)} h`
        : `${Math.round(m / 1440)} d`;
}

/** Avisos visuales sobre cualquier pantalla. */

import { h } from './dom.js';

/** @param {any[]} contenido @param {{clase?: string, alTocar?: () => void, ms?: number}} [o] */
export function avisar(contenido, { clase = '', alTocar, ms = 6000 } = {}) {
  const e = h(
    alTocar ? 'button' : 'p',
    {
      className: clase,
      onclick:
        alTocar &&
        (() => {
          e.remove();
          alTocar();
        }),
    },
    ...contenido,
  );
  document.getElementById('avisos')?.replaceChildren(e);
  setTimeout(() => e.remove(), ms);
}

/** @param {string} texto */
export const problema = (texto) => avisar([texto], { ms: 7000 });

/** Enciende el borde de la pantalla: rojo en emergencias, amarillo en lo demás. */
export function destello(suave = false) {
  const d = h('div', { className: `destello ${suave ? 'suave' : ''}` });
  d.addEventListener('animationend', () => d.remove());
  document.body.append(d);
}

/** @param {any} e */
export function motivoCamara(e) {
  if (e?.name === 'NotAllowedError') return 'Permite el uso de la cámara para poder señar.';
  if (e?.name === 'NotFoundError') return 'Este teléfono no tiene cámara disponible.';
  if (e?.name === 'NotReadableError')
    return 'Otra aplicación está usando la cámara. Ciérrala e intenta otra vez.';
  return `No se pudo abrir la cámara: ${e?.message ?? e}`;
}

/** Arranque de la app y avisos que valen en cualquier pantalla. */

import { destello, avisar } from './avisos.js';
import { ficha, h, icono } from './dom.js';
import { avisarFuerte } from './enlaces.js';
import { Nucleo } from './nucleo.js';
import { actual, atras, estoyEnInicio, ir, irDesdeInicio, empezarEn } from './pantallas.js';
import { inicio } from './inicio.js';
import { llamada } from './llamada.js';
import { perfil, verPersona } from './personas.js';
import { ver } from './ver.js';

const telefono = new URLSearchParams(location.search).get('telefono');
/** @type {Nucleo} */
let nucleo;
try {
  nucleo = await Nucleo.abrir(
    telefono ? `red-de-manos-${telefono.replace(/\W/g, '').slice(0, 12)}` : 'red-de-manos',
  );
} catch (e) {
  document
    .getElementById('app')
    ?.replaceChildren(
      h(
        'section.pantalla',
        {},
        h(
          'div.centro',
          {},
          h(
            'p.explica',
            {},
            `La app no pudo abrir su memoria en este teléfono: ${/** @type {any} */ (e)?.message ?? e}`,
          ),
        ),
      ),
    );
  throw e;
}

for (const t of ['mensajes', 'red', 'medio', 'llamada-estado', 'unida'])
  nucleo.addEventListener(t, (/** @type {any} */ e) => actual()?.al?.(t, e.detail));

nucleo.addEventListener('mensaje', (/** @type {any} */ e) => {
  const m = /** @type {import('./nucleo.js').Mensaje} */ (e.detail),
    sos = m.emergencia;
  avisarFuerte(sos ? 'emergencia' : 'mensaje');
  destello(!sos);
  if (estoyEnInicio() || nucleo.nodo.llamadas.actual) return;
  avisar([icono(sos ? 'todos' : 'mano'), ficha(nucleo.perfilDe(m.de)), sos && 'Emergencia'], {
    clase: sos ? 'sos' : '',
    alTocar: () => irDesdeInicio(() => ver(nucleo, m.id)),
    ms: 9000,
  });
});

nucleo.addEventListener('unida', (/** @type {any} */ e) => {
  // Desde la pantalla de invitar ya se pasó a ver a la persona.
  if (actual()?.con === e.detail) return;
  avisar([icono('internet'), ficha(nucleo.perfilDe(e.detail)), 'Ya pueden hablar'], {
    alTocar: () => irDesdeInicio(() => verPersona(nucleo, e.detail)),
    ms: 9000,
  });
});

nucleo.addEventListener('llamada', (/** @type {any} */ e) => {
  avisarFuerte('llamada');
  destello(true);
  ir(() => llamada(nucleo, e.detail.con));
});
nucleo.addEventListener('llamada-estado', (/** @type {any} */ e) => {
  if (e.detail.estado !== 'llamando') avisarFuerte(null);
});

// El botón «atrás» de Android llega por aquí.
/** @type {any} */ (globalThis).rdmAtras = atras;
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') atras();
});

empezarEn(() => inicio(nucleo));
if (nucleo.nuevo) ir(() => perfil(nucleo));

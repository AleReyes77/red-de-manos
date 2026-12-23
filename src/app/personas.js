/** Otra persona y el perfil propio. */

import { DIBUJOS, simbolos } from '../core/crypto.js';
import { COLORES, TONOS, boton, ficha, h, icono } from './dom.js';
import { pedirBluetooth } from './enlaces.js';
import { grabar } from './grabar.js';
import { llamar } from './llamada.js';
import { ir, volver } from './pantallas.js';

/** @typedef {import('./nucleo.js').Nucleo} Nucleo */
/** @typedef {import('./pantallas.js').Pantalla} Pantalla */

/** @param {Uint8Array} publica */
function cuatroSimbolos(publica) {
  const e = h('div.simbolos', { role: 'img', 'aria-label': 'Símbolos de seguridad' });
  void simbolos(publica).then((xs) => {
    e.setAttribute('aria-label', `Símbolos de seguridad: ${xs.map((x) => x.dibujo).join(' ')}`);
    e.replaceChildren(
      ...xs.map((x) => {
        const s = h('span', {}, x.dibujo);
        s.style.setProperty('--c', TONOS[x.tono]);
        return s;
      }),
    );
  });
  return e;
}

/** @param {Nucleo} nucleo @param {string} id @returns {Pantalla} */
export function verPersona(nucleo, id) {
  const p = nucleo.nodo.personas.get(id),
    barra = h('header.barra', {}, boton('volver', 'Volver', volver));
  if (!p) return { el: h('section.pantalla', {}, barra) };
  const camino = h('p.camino', { role: 'status' });
  const pintar = () => {
    const m = nucleo.nodo.medioDe(id);
    camino.replaceChildren(
      ...(m === 'cerca'
        ? [icono('todos'), 'Cerca']
        : m === 'internet'
          ? [icono('internet'), 'Por internet']
          : [icono('espera'), 'Le llegará cuando haya camino']),
    );
  };
  pintar();
  return {
    con: id,
    al: (t) => {
      if (t === 'red') pintar();
    },
    el: h(
      'section.pantalla',
      {},
      barra,
      h(
        'div.cuerpo',
        {},
        ficha(p.perfil, 'enorme'),
        p.perfil.nombre && h('h1', {}, p.perfil.nombre),
        camino,
        h(
          'div.tecla',
          {},
          boton('mano', 'Enviar una seña', () => ir(() => grabar(nucleo, id)), {
            clase: 'grande maiz',
          }),
          boton('llamar', 'Llamar', () => llamar(nucleo, id), { clase: 'grande hoja' }),
        ),
        cuatroSimbolos(p.publica),
        h(
          'p.nota',
          {},
          'Si en su teléfono salen estos mismos cuatro dibujos, los mensajes son solo de ustedes dos.',
        ),
      ),
    ),
  };
}

/** @param {Nucleo} nucleo @returns {Pantalla} */
export function perfil(nucleo) {
  const p = { ...nucleo.nodo.perfil },
    muestra = h('div'),
    nuevo = nucleo.nuevo;
  const pinta = () => muestra.replaceChildren(ficha(p, 'enorme'));
  const elegir = (/** @type {HTMLElement} */ caja, /** @type {number} */ i) =>
    [...caja.children].forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
  const dibujos = h(
    'div.dibujos',
    {},
    ...DIBUJOS.map((d, i) =>
      h(
        'button',
        {
          type: 'button',
          'aria-label': `Dibujo ${d}`,
          onclick: () => {
            p.dibujo = i;
            elegir(dibujos, i);
            pinta();
          },
        },
        d,
      ),
    ),
  );
  const colores = h(
    'div.colores',
    {},
    ...COLORES.map((c, i) => {
      const b = h('button', {
        type: 'button',
        'aria-label': `Color ${i + 1}`,
        onclick: () => {
          p.color = i;
          elegir(colores, i);
          pinta();
        },
      });
      b.style.setProperty('--c', c);
      return b;
    }),
  );
  const nombre = h('input.nombre', {
    value: p.nombre,
    maxLength: 24,
    placeholder: 'Nombre, si quieres',
    'aria-label': 'Nombre',
    autocomplete: 'off',
  });
  const net = nucleo.internet.estado,
    usar = h(
      'button.interruptor',
      {
        type: 'button',
        role: 'switch',
        'aria-checked': String(net !== 'apagado'),
        onclick: () => {
          const si = usar.getAttribute('aria-checked') !== 'true';
          usar.setAttribute('aria-checked', String(si));
          void nucleo.usarInternet(si);
        },
      },
      icono('internet'),
      h('span', {}, 'Usar internet cuando haya'),
      h('i', {}),
    );
  elegir(dibujos, p.dibujo);
  elegir(colores, p.color);
  pinta();
  const guardar = async () => {
    p.nombre = nombre.value.trim();
    const a = nucleo.nodo.perfil;
    if (nuevo || p.dibujo !== a.dibujo || p.color !== a.color || p.nombre !== a.nombre)
      await nucleo.cambiarPerfil(p);
    volver();
    if (nuevo) pedirBluetooth();
  };
  return {
    atras: guardar,
    el: h(
      'section.pantalla',
      {},
      h('header.barra', {}, h('span.estira'), boton('listo', 'Listo', guardar, { clase: 'maiz' })),
      h(
        'div.cuerpo',
        {},
        muestra,
        colores,
        dibujos,
        nombre,
        !nuevo && cuatroSimbolos(nucleo.nodo.yo.publica),
        !nuevo &&
          h(
            'p.nota',
            {},
            'Estos son tus cuatro dibujos. Compáralos en persona con quien te escribe.',
          ),
        !nuevo && net !== 'sin-servicio' && usar,
        !nuevo &&
          net !== 'sin-servicio' &&
          h(
            'p.nota',
            {},
            'Las señas pasan cifradas por un relevo. El relevo ve tu dirección de internet y a qué hora la usas; no ve las señas ni quién eres.',
          ),
      ),
    ),
  };
}

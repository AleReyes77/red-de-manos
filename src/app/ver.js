/** Ver una seña recibida o enviada. */

import { boton, ficha, h, hace, icono } from './dom.js';
import { mantenerDespierta } from './enlaces.js';
import { grabar } from './grabar.js';
import { llamar } from './llamada.js';
import { ir, volver } from './pantallas.js';
import { abrirMensaje, reproducir } from './reproductor.js';

/** @param {import('./nucleo.js').Nucleo} nucleo @param {string} id @returns {import('./pantallas.js').Pantalla} */
export function ver(nucleo, id) {
  const m = nucleo.mensajes.get(id),
    g = m && abrirMensaje(m);
  if (!m || !g) {
    if (m) nucleo.borrar(id);
    return {
      el: h(
        'section.pantalla',
        {},
        h('header.barra', {}, boton('volver', 'Volver', volver)),
        h('div.centro', {}, h('p.explica', {}, 'Este mensaje llegó dañado y se borró.')),
      ),
    };
  }
  const lienzo = h('canvas.lleno', {
    role: 'img',
    'aria-label': 'Avatar que repite la seña. Arrastra para verlo de lado.',
  });
  let r = reproducir(lienzo, g, { girable: true }),
    conDetalle = !!m.detalle,
    despacio = false;
  nucleo.ver(m);

  const estados = h('div.estados'),
    avance = h('div.avance'),
    quien = m.mio ? m.para : m.de;
  const pintarEstados = () => {
    const xs = Object.entries(m.estados);
    estados.replaceChildren(
      ...(!m.mio
        ? []
        : xs.length
          ? xs
              .slice(0, 8)
              .flatMap(([q, e]) => [
                ficha(nucleo.perfilDe(q), 'chica'),
                icono(e === 2 ? 'ojo' : 'llego'),
              ])
          : [icono(m.emergencia ? 'todos' : 'espera')]),
    );
  };
  pintarEstados();

  const lento = boton('lento', 'Más lento', () => {
    despacio = !despacio;
    lento.setAttribute('aria-pressed', String(despacio));
    r.velocidad(despacio ? 0.4 : 1);
  });
  const mueve = setInterval(() => {
    avance.style.transform = `scaleX(${r.avance})`;
  }, 60);
  const el = h(
    'section.pantalla',
    {},
    lienzo,
    m.emergencia && h('div.marco-sos'),
    h(
      'div.sobre-video',
      {},
      h(
        'header.barra',
        {},
        boton('volver', 'Volver', volver),
        quien ? ficha(nucleo.perfilDe(quien)) : icono('todos'),
        h('span', {}, hace(m.fecha)),
        h('span.estira'),
        boton('borrar', 'Borrar', () => {
          nucleo.borrar(id);
          volver();
        }),
      ),
      h('span.estira'),
      estados,
      h(
        'div.tecla',
        {},
        lento,
        !m.mio &&
          quien &&
          boton('mano', 'Responder con una seña', () => ir(() => grabar(nucleo, quien)), {
            clase: 'grande maiz',
          }),
        !m.mio && quien && boton('llamar', 'Llamar', () => llamar(nucleo, quien)),
      ),
    ),
    avance,
  );
  mantenerDespierta(true);
  return {
    el,
    salir: () => {
      r.parar();
      clearInterval(mueve);
      mantenerDespierta(false);
    },
    al: (t) => {
      if (t !== 'mensajes') return;
      pintarEstados();
      // Llegó la capa de detalle mientras se veía la base: se cambia sin salir.
      const fino = !conDetalle && m.detalle && abrirMensaje(m);
      if (fino) {
        conDetalle = true;
        r.cambiar(fino);
      }
    },
  };
}

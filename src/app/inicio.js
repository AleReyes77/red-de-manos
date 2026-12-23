/** Pantalla de inicio: a quién se alcanza, las señas recibidas y el botón de emergencia. */

import { ajustar, dibujarPose } from '../avatar/avatar.js';
import { poseEn } from '../core/skeleton.js';
import { boton, ficha, h, hace, icono, nombreDe } from './dom.js';
import { pedirBluetooth } from './enlaces.js';
import { grabar } from './grabar.js';
import { invitar } from './invitar.js';
import { ir } from './pantallas.js';
import { perfil, verPersona } from './personas.js';
import { abrirMensaje, portada, reproducir } from './reproductor.js';
import { ver } from './ver.js';

/** @typedef {import('./nucleo.js').Mensaje} Mensaje */
/** @typedef {import('./nucleo.js').Nucleo} Nucleo */

/** @param {Nucleo} nucleo @returns {import('./pantallas.js').Pantalla} */
export function inicio(nucleo) {
  /** @type {{parar: () => void}[]} */
  let moviendo = [];
  const yo = boton('persona', 'Mi dibujo y mi nombre', () => ir(() => perfil(nucleo)), {
    clase: 'liso yo',
  });
  const cerca = h('div.cerca'),
    mundo = h('div.cerca.mundo'),
    lista = h('ul.lista'),
    gente = h('div.gente'),
    franja = h('div');
  const el = h(
    'section.pantalla',
    {},
    h('header.barra', {}, cerca, mundo, h('span.estira'), yo),
    franja,
    lista,
    h(
      'footer.abajo',
      {},
      gente,
      h(
        'button.sos-boton',
        { type: 'button', onclick: () => ir(() => grabar(nucleo, null)) },
        icono('mano'),
        'Emergencia',
      ),
    ),
  );

  // Las miniaturas se dibujan cuando se asoman.
  const ojo = new IntersectionObserver(
    (xs) => {
      for (const x of xs) {
        if (!x.isIntersecting) continue;
        ojo.unobserve(x.target);
        const c = /** @type {any} */ (x.target),
          m = /** @type {Mensaje} */ (c.mensaje),
          g = abrirMensaje(m);
        if (!g) continue;
        // Solo lo nuevo se mueve, y nunca más de dos a la vez.
        if (!m.mio && !m.visto && moviendo.length < 2) moviendo.push(reproducir(c, g, { fps: 15 }));
        else {
          ajustar(c, 1.5);
          dibujarPose(c, poseEn(g, portada(g)));
        }
      }
    },
    { root: lista, rootMargin: '80px' },
  );

  const quieto = () => {
    moviendo.forEach((r) => r.parar());
    moviendo = [];
  };

  const vacia = () =>
    h(
      'li',
      { className: 'vacio' },
      ...(nucleo.nodo.vecinos.length
        ? [icono('mano'), 'Toca a alguien aquí abajo para enviarle una seña.']
        : [
            icono('todos'),
            nucleo.internet.estado === 'conectado'
              ? 'Acerca otro teléfono que tenga la app, o invita a alguien que está lejos.'
              : 'Acerca otro teléfono que tenga la app. Se encuentran solos.',
          ]),
    );

  function mensajes() {
    quieto();
    const xs = nucleo.lista();
    lista.replaceChildren(
      ...(xs.length ? xs.map((m) => h('li', {}, tarjeta(nucleo, m, ojo))) : [vacia()]),
    );
  }

  function red() {
    const { nodo, estado } = nucleo,
      enlace = new Set(nodo.vecinos),
      vs = new Set(nodo.cercanos),
      lejos = enlace.size - vs.size,
      net = nucleo.internet.estado;
    yo.replaceChildren(ficha(nodo.perfil));
    cerca.className = `cerca ${vs.size ? '' : 'nadie'}`;
    cerca.setAttribute('role', 'img');
    cerca.setAttribute(
      'aria-label',
      vs.size === 1
        ? '1 teléfono cerca'
        : vs.size
          ? `${vs.size} teléfonos cerca`
          : 'Buscando teléfonos cerca',
    );
    cerca.replaceChildren(icono('todos'), h('b', {}, vs.size ? String(vs.size) : ''));
    // Sin relevo configurado, internet no existe para la app y no se menciona.
    mundo.hidden = net === 'sin-servicio';
    mundo.classList.toggle('sin', net !== 'conectado');
    mundo.setAttribute('role', 'img');
    mundo.setAttribute(
      'aria-label',
      net === 'conectado'
        ? `Con internet: ${lejos === 1 ? '1 persona' : `${lejos} personas`}`
        : net === 'apagado'
          ? 'Internet apagado'
          : 'Sin internet',
    );
    mundo.replaceChildren(
      icono(net === 'conectado' ? 'internet' : 'sinInternet'),
      h('b', {}, lejos ? String(lejos) : ''),
    );
    franja.replaceChildren(
      ...(estado.permisos && estado.bluetooth
        ? []
        : [
            h(
              'button.franja',
              { type: 'button', onclick: pedirBluetooth },
              icono('bluetooth'),
              estado.permisos ? 'Encender Bluetooth' : 'Permitir Bluetooth',
            ),
          ]),
    );
    /** 2 cerca, 1 por internet, 0 sin enlace. */
    const alcance = (p) => (vs.has(p.id) ? 2 : enlace.has(p.id) ? 1 : 0);
    const ps = [...nodo.personas.values()]
      .sort((a, b) => alcance(b) - alcance(a) || b.vista - a.vista)
      .slice(0, 40);
    const conInvitar = net === 'conectado' || net === 'buscando';
    gente.hidden = !ps.length && !conInvitar;
    gente.replaceChildren(
      ...(conInvitar
        ? [
            h(
              'button.invita',
              { type: 'button', onclick: () => ir(() => invitar(nucleo)) },
              icono('invitar'),
              h('span', {}, 'Invitar'),
            ),
          ]
        : []),
      ...ps.map((p) => {
        const a = alcance(p);
        return h(
          'button',
          {
            type: 'button',
            className: ['', 'lejana', 'cercana'][a],
            'aria-label': `${nombreDe(p.perfil)}${['', ', por internet', ', cerca'][a]}`,
            onclick: () => ir(() => verPersona(nucleo, p.id)),
          },
          ficha(p.perfil),
          a === 1 && icono('internet'),
          p.perfil.nombre && h('span', {}, p.perfil.nombre),
        );
      }),
    );
  }

  mensajes();
  red();
  const reloj = setInterval(mensajes, 60_000);
  return {
    el,
    salir: () => {
      quieto();
      ojo.disconnect();
      clearInterval(reloj);
    },
    al: (t) => {
      if (t === 'mensajes') mensajes();
      else if (t === 'red') {
        red();
        if (!nucleo.mensajes.size) mensajes();
      }
    },
  };
}

/** @param {Nucleo} nucleo @param {Mensaje} m @param {IntersectionObserver} ojo */
function tarjeta(nucleo, m, ojo) {
  const nueva = !m.mio && !m.visto,
    c = h('canvas');
  c.mensaje = m;
  ojo.observe(c);
  const n = Object.values(m.estados),
    marca = !m.mio
      ? null
      : n.includes(2)
        ? 'ojo'
        : n.length
          ? 'llego'
          : m.emergencia
            ? 'todos'
            : 'espera';
  const estado =
    { ojo: ', visto', llego: ', entregado', espera: ', en camino', todos: ', para todos' }[
      /** @type {string} */ (marca)
    ] ?? (nueva ? ', sin ver' : '');
  const otro = nombreDe(nucleo.perfilDe(m.mio ? m.para : m.de)),
    titulo = `${m.emergencia ? 'Emergencia' : 'Seña'}${m.mio ? (m.para ? ` para ${otro}` : '') : ` de ${otro}`}`;
  return h(
    'button',
    {
      type: 'button',
      className: `seña ${m.emergencia ? 'sos' : ''} ${nueva ? 'nueva' : ''}`,
      'aria-label': `${titulo}, ${hace(m.fecha)}${estado}`,
      onclick: () => ir(() => ver(nucleo, m.id)),
    },
    c,
    ficha(m.mio ? nucleo.nodo.perfil : nucleo.perfilDe(m.de)),
    marca &&
      h(
        'span',
        { className: `marca ${marca === 'ojo' ? 'vista' : ''}` },
        icono(/** @type {any} */ (marca)),
      ),
    h('span.cuando', {}, hace(m.fecha)),
  );
}

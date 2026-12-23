/** Grabar una seña, revisarla y enviarla. */

import { Captura } from '../capture/capture.js';
import { Grabadora, abrirCamara, cerrarCamara } from '../capture/grabadora.js';
import { codificarMensaje, decodificarMensaje } from '../core/codec/codec.js';
import { motivoCamara, problema } from './avisos.js';
import { boton, ficha, h, icono } from './dom.js';
import { mantenerDespierta } from './enlaces.js';
import { alInicio, cambiar, volver } from './pantallas.js';
import { reproducir } from './reproductor.js';

/** @typedef {import('./nucleo.js').Nucleo} Nucleo */
/** @typedef {import('./pantallas.js').Pantalla} Pantalla */

const SEG_MAX = 10;
const NS = 'http://www.w3.org/2000/svg';
const SILUETA =
  '<path d="M150 62c24 0 40 20 40 48s-17 53-40 53-40-25-40-53 16-48 40-48zM128 160v18c-46 8-72 22-80 62l-12 160M172 160v18c46 8 72 22 80 62l12 160"/>';
const ARO =
  '<circle class="fondo" cx="56" cy="56" r="50"/><circle class="va" cx="56" cy="56" r="50" pathLength="100" stroke-dasharray="0 100"/>';

/* ---------- captura compartida ---------- */

/** @type {Captura | null} */
let captura = null;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let apagado;

/** El modelo tarda en cargar y ocupa memoria: se reutiliza y se libera tras un minuto sin uso. */
export function tomarCaptura() {
  clearTimeout(apagado);
  if (!captura) {
    const c = (captura = new Captura());
    c.lista = c.preparar();
    c.lista.catch(() => {
      if (captura === c) captura = null;
    });
  }
  return captura;
}

export function soltarCaptura() {
  captura?.descartar();
  clearTimeout(apagado);
  apagado = setTimeout(() => {
    captura?.cerrar();
    captura = null;
  }, 60_000);
}

/** @param {string} clase @param {string} caja @param {string} dentro dibujo fijo del programa */
function dibujo(clase, caja, dentro) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', clase);
  s.setAttribute('viewBox', caja);
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = dentro;
  return s;
}

/* ---------- grabar ---------- */

/** @param {Nucleo} nucleo @param {string | null} para null envía una emergencia a todos @returns {Pantalla} */
export function grabar(nucleo, para) {
  let vivo = true,
    fase = /** @type {'encuadre' | 'cuenta' | 'graba' | 'lee'} */ ('encuadre');
  let alSoltar = () => {};
  const otraVez = () => cambiar(() => grabar(nucleo, para));
  const video = h('video', { className: 'lleno espejo', muted: true, playsInline: true }),
    centro = h('div.centro');
  const silueta = dibujo('silueta', '0 0 300 400', SILUETA),
    aro = dibujo('aro', '0 0 112 112', ARO),
    punto = h('span.punto');
  const tecla = h('button.anillo', {
    type: 'button',
    'aria-label': 'Grabar',
    disabled: true,
    onclick: () => {
      if (fase === 'encuadre') void tomar();
      else if (fase === 'graba') alSoltar();
    },
  });
  tecla.append(aro, punto);
  const el = h(
    'section.pantalla',
    {},
    video,
    silueta,
    !para && h('div.marco-sos'),
    h(
      'div.sobre-video',
      {},
      h(
        'header.barra',
        {},
        boton('cerrar', 'Cancelar', volver),
        h('span.estira'),
        para ? ficha(nucleo.perfilDe(para)) : icono('todos'),
      ),
      centro,
      h('div.tecla', {}, tecla),
    ),
  );

  const cap = tomarCaptura(),
    g = new Grabadora(cap, video);
  mantenerDespierta(true);

  // Mientras se encuadra, la silueta se enciende cuando el teléfono ve a la persona.
  const mira = (/** @type {any} */ e) => {
    if (fase === 'encuadre') silueta.classList.toggle('bien', !!e.detail.cuadro);
  };
  cap.addEventListener('cuadro', mira);
  const ojeada = setInterval(() => {
    if (fase === 'encuadre' && cap.hilos && video.videoWidth)
      void cap.cuadro(video, performance.now(), { descartarSiOcupado: true });
  }, 250);

  async function tomar() {
    fase = 'cuenta';
    tecla.disabled = true;
    silueta.classList.remove('bien');
    for (const n of ['3', '2', '1']) {
      centro.replaceChildren(h('div.numero', {}, n));
      await new Promise((ok) => setTimeout(ok, 900));
      if (!vivo) return;
    }
    centro.replaceChildren();
    silueta.remove();
    cap.descartar();
    await cap.terminar();
    if (!vivo) return;

    fase = 'graba';
    tecla.disabled = false;
    tecla.classList.add('graba');
    tecla.setAttribute('aria-label', 'Terminar');
    punto.replaceChildren(icono('parar'));
    const t0 = performance.now(),
      va = /** @type {SVGElement} */ (aro.querySelector('.va'));
    g.empezar();
    await new Promise((ok) => {
      alSoltar = () => ok(null);
      g.alBajarManos = alSoltar;
      const paso = () => {
        const f = (performance.now() - t0) / (SEG_MAX * 1000);
        va.setAttribute('stroke-dasharray', `${Math.min(100, f * 100)} 100`);
        if (!vivo || f >= 1) ok(null);
        else if (fase === 'graba') requestAnimationFrame(paso);
      };
      paso();
    });
    if (!vivo) return;

    fase = 'lee';
    tecla.disabled = true;
    const p = h('progress.barra-carga', { max: 1, 'aria-label': 'Leyendo el movimiento' });
    centro.replaceChildren(p);
    video.pause();
    const r = await g.terminar((f) => {
      p.value = f;
    });
    if (!vivo) return;
    const { grabacion } = r;
    if (!grabacion) {
      problema('No se te ve de la cintura a la cabeza. Aleja un poco el teléfono.');
      otraVez();
      return;
    }
    const m = codificarMensaje(grabacion);
    cambiar(() => previa(nucleo, para, m, r.manos));
  }

  (async () => {
    try {
      await abrirCamara(video);
    } catch (e) {
      if (vivo)
        centro.replaceChildren(
          h('p.explica', {}, motivoCamara(e)),
          boton('otra', 'Intentar otra vez', otraVez, { clase: 'maiz' }),
        );
      return;
    }
    if (!vivo) {
      cerrarCamara(video);
      return;
    }
    // Se puede grabar aunque el modelo siga cargando: los cuadros esperan en memoria.
    tecla.disabled = false;
    try {
      await cap.lista;
    } catch (e) {
      if (vivo) {
        tecla.disabled = true;
        centro.replaceChildren(
          h(
            'p.explica',
            {},
            `No se pudo iniciar la captura: ${/** @type {any} */ (e)?.message ?? e}`,
          ),
        );
      }
    }
  })();

  return {
    el,
    salir: () => {
      vivo = false;
      clearInterval(ojeada);
      cap.removeEventListener('cuadro', mira);
      if (fase === 'graba' || fase === 'lee') g.cancelar();
      cerrarCamara(video);
      soltarCaptura();
      mantenerDespierta(false);
    },
  };
}

/**
 * Muestra lo mismo que verá quien lo reciba, antes de enviarlo.
 * @param {Nucleo} nucleo @param {string | null} para @param {{base: Uint8Array, detalle: Uint8Array | null}} m
 * @param {number} manos fracción de la seña en que se vio alguna mano
 * @returns {Pantalla}
 */
function previa(nucleo, para, m, manos) {
  const lienzo = h('canvas.lleno', { role: 'img', 'aria-label': 'Así se verá tu seña' }),
    r = reproducir(lienzo, decodificarMensaje(m.base, m.detalle), { girable: true });
  const enviar = boton(
    'enviar',
    para ? 'Enviar' : 'Enviar a todos',
    async () => {
      enviar.disabled = true;
      try {
        await nucleo.enviar(para, m);
        alInicio();
      } catch (e) {
        enviar.disabled = false;
        problema(`No se pudo enviar: ${/** @type {any} */ (e)?.message ?? e}`);
      }
    },
    { clase: `grande ${para ? 'maiz' : 'rojo'}` },
  );
  return {
    el: h(
      'section.pantalla',
      {},
      lienzo,
      !para && h('div.marco-sos'),
      h(
        'div.sobre-video',
        {},
        h(
          'header.barra',
          {},
          boton('cerrar', 'Descartar', volver),
          h('span.estira'),
          para ? ficha(nucleo.perfilDe(para)) : icono('todos'),
        ),
        h(
          'div.centro',
          {},
          manos < 0.35 &&
            h('p.explica', {}, 'Tus manos casi no se ven. Graba con más luz o aléjate un poco.'),
        ),
        h(
          'div.tecla',
          {},
          boton('otra', 'Grabar otra vez', () => cambiar(() => grabar(nucleo, para))),
          enviar,
          h('span.hueco'),
        ),
      ),
    ),
    salir: () => r.parar(),
  };
}

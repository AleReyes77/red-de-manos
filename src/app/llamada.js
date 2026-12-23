/** Llamadas: cada quien ve el avatar de la otra persona moverse en vivo. */

import { ajustar, dibujarPose } from '../avatar/avatar.js';
import { abrirCamara, cerrarCamara } from '../capture/grabadora.js';
import { EmisorVivo, ReceptorVivo } from '../core/vivo.js';
import { motivoCamara, problema } from './avisos.js';
import { boton, ficha, h, icono } from './dom.js';
import { mantenerDespierta } from './enlaces.js';
import { soltarCaptura, tomarCaptura } from './grabar.js';
import { ir, volver } from './pantallas.js';

/** Sin movimiento nuevo durante este tiempo se avisa que la señal está floja. */
const FLOJA_MS = 4000;
const FIN = /** @type {Record<string, string>} */ ({
  'sin respuesta': 'No contestó. Puedes dejarle una seña.',
  rechazada: 'Ahora no puede contestar. Puedes dejarle una seña.',
  perdida: 'Se perdió la conexión y la llamada se cortó.',
});

/** @param {import('./nucleo.js').Nucleo} nucleo @param {string} con */
export async function llamar(nucleo, con) {
  if (nucleo.nodo.llamadas.actual) return;
  try {
    await nucleo.nodo.llamadas.llamar(con);
  } catch (e) {
    problema(String(/** @type {any} */ (e)?.message ?? e));
    return;
  }
  ir(() => llamada(nucleo, con));
}

/** @param {import('./nucleo.js').Nucleo} nucleo @param {string} con @returns {import('./pantallas.js').Pantalla} */
export function llamada(nucleo, con) {
  const ll = nucleo.nodo.llamadas,
    p = nucleo.perfilDe(con),
    el = h('section', { className: 'pantalla llamada' });
  const receptor = new ReceptorVivo(),
    colgar = () => {
      void ll.colgar();
    };
  let vivo = true,
    activa = false,
    ultimo = performance.now();
  let cortar = () => {};

  function timbre() {
    const entra = ll.actual && !ll.actual.llamo;
    el.replaceChildren(
      h('div.centro', {}, ficha(p, 'enorme timbra'), p?.nombre && h('h1', {}, p.nombre)),
      h(
        'div.tecla',
        {},
        boton('colgar', entra ? 'Rechazar' : 'Cancelar', colgar, { clase: 'grande rojo' }),
        entra && boton('llamar', 'Contestar', () => void ll.contestar(), { clase: 'grande hoja' }),
      ),
    );
  }

  async function empezar() {
    if (activa) return;
    activa = true;
    ultimo = performance.now();
    const grande = h('canvas.lleno', { role: 'img', 'aria-label': 'Avatar de la otra persona' }),
      propio = h('canvas', { className: 'propio espejo', role: 'img', 'aria-label': 'Tu avatar' });
    const video = h('video.oculto', { muted: true, playsInline: true }),
      senal = h('div.centro', {}, ficha(p, 'media timbra'));
    el.replaceChildren(
      grande,
      propio,
      video,
      h(
        'div.sobre-video',
        {},
        senal,
        h('div.tecla', {}, boton('colgar', 'Colgar', colgar, { clase: 'grande rojo' })),
      ),
    );

    const cap = tomarCaptura(),
      emisor = new EmisorVivo();
    const alCuadro = (/** @type {any} */ e) => {
      const { pose, paquetes } = emisor.agregar(e.detail.cuadro);
      for (const b of paquetes) void ll.medio(b);
      if (pose) {
        ajustar(propio, 1.5);
        dibujarPose(propio, pose);
      }
    };
    cap.addEventListener('cuadro', alCuadro);
    /** @type {ReturnType<typeof setInterval> | undefined} */
    let reloj;
    cortar = () => {
      clearInterval(reloj);
      cap.removeEventListener('cuadro', alCuadro);
      cerrarCamara(video);
      soltarCaptura();
    };

    const anima = () => {
      if (!vivo) return;
      requestAnimationFrame(anima);
      const pose = receptor.pose(performance.now());
      if (pose) {
        ajustar(grande);
        dibujarPose(grande, pose);
      }
      senal.hidden = !!pose && performance.now() - ultimo < FLOJA_MS;
      if (pose && !senal.hidden && !senal.dataset.floja) {
        senal.dataset.floja = 'si';
        senal.replaceChildren(
          h('span.timbra', { role: 'img', 'aria-label': 'Señal débil' }, icono('todos')),
        );
      }
    };
    requestAnimationFrame(anima);

    // Si falla la cámara propia, la llamada sigue: todavía se puede ver a la otra persona.
    try {
      await abrirCamara(video);
      await cap.lista;
    } catch (e) {
      if (vivo) problema(motivoCamara(e));
      return;
    }
    if (!vivo) {
      cerrarCamara(video);
      return;
    }
    reloj = setInterval(
      () => void cap.cuadro(video, performance.now(), { descartarSiOcupado: true }),
      66,
    );
  }

  if (ll.actual?.estado === 'activa') void empezar();
  else timbre();
  mantenerDespierta(true);
  return {
    el,
    atras: colgar,
    salir: () => {
      vivo = false;
      cortar();
      mantenerDespierta(false);
    },
    al: (t, d) => {
      if (t === 'medio') {
        ultimo = performance.now();
        receptor.recibir(d.datos, ultimo);
      } else if (t === 'llamada-estado' && d.estado === 'activa') void empezar();
      else if (t === 'llamada-estado' && d.estado === 'fin') {
        volver();
        if (FIN[d.motivo]) problema(FIN[d.motivo]);
      }
    },
  };
}

/** Unirse por internet con alguien que está lejos, con un código de seis dibujos. */

import { DIBUJOS } from '../core/crypto.js';
import { LARGO_CODIGO } from '../core/mesh/internet.js';
import { problema } from './avisos.js';
import { boton, h, icono } from './dom.js';
import { cambiar, volver } from './pantallas.js';
import { verPersona } from './personas.js';

/** Si en este tiempo nadie contesta, conviene revisar los dibujos. */
const DUDA_MS = 12_000;

/** @param {import('./nucleo.js').Nucleo} nucleo @returns {import('./pantallas.js').Pantalla} */
export function invitar(nucleo) {
  const red = nucleo.internet,
    aviso = h('div'),
    cuerpo = h('div.cuerpo');
  /** @type {number[]} */
  let puesto = [];
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let duda;
  let vivo = true;

  const casillas = (
    /** @type {number[]} */ xs,
    /** @type {((i: number) => void) | null} */ quitar,
  ) =>
    h(
      'ol.codigo',
      { 'aria-label': 'Código' },
      ...Array.from({ length: LARGO_CODIGO }, (_, i) => {
        const d = xs[i] === undefined ? '' : DIBUJOS[xs[i]];
        return h(
          'li',
          { className: d ? 'puesta' : '' },
          d && quitar
            ? h(
                'button',
                { type: 'button', 'aria-label': `Quitar ${d}`, onclick: () => quitar(i) },
                d,
              )
            : d,
        );
      }),
    );

  async function mostrar() {
    elegir(0);
    clearTimeout(duda);
    cuerpo.replaceChildren(casillas([], null));
    const codigo = red.codigo ?? (await red.invitar());
    if (!vivo || elegida !== 0) return;
    const texto = codigo.map((i) => DIBUJOS[i]).join(' ');
    cuerpo.replaceChildren(
      casillas(codigo, null),
      h(
        'p.explica',
        {},
        'La otra persona pone estos seis dibujos, en este orden, en su teléfono. Sirven durante 10 minutos.',
      ),
      boton(
        'copiar',
        'Copiar el código',
        () => {
          const no = () => problema('Este teléfono no dejó copiar. Envíale una foto del código.');
          if (navigator.clipboard) navigator.clipboard.writeText(texto).then(copiado, no);
          else no();
        },
        { palabra: 'Copiar', clase: 'maiz ancho' },
      ),
    );
    const copiado = () => {
      const b = cuerpo.querySelector('.ancho .palabra');
      if (b) b.textContent = 'Copiado';
    };
  }

  function poner() {
    elegir(1);
    clearTimeout(duda);
    const lleno = puesto.length === LARGO_CODIGO,
      nota = h(
        'p.explica',
        { role: 'status' },
        lleno ? 'Buscando…' : 'Toca los seis dibujos en orden.',
      );
    cuerpo.replaceChildren(
      casillas(puesto, (i) => {
        puesto.splice(i, 1);
        red.cancelarInvitacion();
        poner();
      }),
      nota,
      h(
        'div.dibujos',
        {},
        ...DIBUJOS.map((d, i) =>
          h(
            'button',
            {
              type: 'button',
              'aria-label': `Dibujo ${d}`,
              disabled: lleno,
              onclick: () => {
                puesto.push(i);
                poner();
                if (puesto.length === LARGO_CODIGO) void red.aceptar([...puesto]);
              },
            },
            d,
          ),
        ),
      ),
    );
    if (lleno)
      duda = setTimeout(() => {
        nota.textContent =
          'Nadie contesta con ese código. Revisa los dibujos y que la otra persona tenga el suyo a la vista.';
      }, DUDA_MS);
  }

  let elegida = 0;
  const modos = h(
    'div.modos',
    { role: 'group', 'aria-label': 'Código' },
    h('button', { type: 'button', onclick: () => void mostrar() }, 'Mostrar mi código'),
    h(
      'button',
      {
        type: 'button',
        onclick: () => {
          puesto = [];
          red.cancelarInvitacion();
          poner();
        },
      },
      'Poner un código',
    ),
  );
  const elegir = (/** @type {number} */ i) => {
    elegida = i;
    [...modos.children].forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
  };
  const pintarAviso = () =>
    aviso.replaceChildren(
      ...(red.estado === 'conectado'
        ? []
        : [
            h(
              'div.franja',
              { role: 'status' },
              icono('sinInternet'),
              'No hay internet. El código servirá cuando vuelva.',
            ),
          ]),
    );

  pintarAviso();
  void mostrar();
  return {
    el: h(
      'section.pantalla',
      {},
      h('header.barra', {}, boton('volver', 'Volver', volver)),
      aviso,
      modos,
      cuerpo,
    ),
    salir: () => {
      vivo = false;
      clearTimeout(duda);
      // El código que se mostró sigue sirviendo: pudo haberlo enviado ya.
      if (elegida === 1) red.cancelarInvitacion();
    },
    al: (t, d) => {
      if (t === 'red') pintarAviso();
      else if (t === 'unida') cambiar(() => verPersona(nucleo, d));
    },
  };
}

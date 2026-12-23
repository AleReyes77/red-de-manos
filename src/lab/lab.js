/** Laboratorio: compara el video con el avatar y muestra lo que pesa cada uno. */

import { FPS, poseEn } from '../core/skeleton.js';
import { codificarMensaje, decodificarMensaje } from '../core/codec/codec.js';
import { desempacar } from '../core/archivo.js';
import { BYTES_CRUDO_CUADRO, error } from '../core/metrics.js';
import { EmisorVivo } from '../core/vivo.js';
import { Captura } from '../capture/capture.js';
import { Grabadora, abrirCamara, analizarArchivo, cerrarCamara } from '../capture/grabadora.js';
import { abrirCable } from '../app/enlaces.js';
import { direccionRele } from '../app/rele.js';
import { ajustar, dibujarPose } from '../avatar/avatar.js';
import { crearMapa } from './mapa.js';

/** @typedef {import('../core/skeleton.js').Grabacion} Grabacion */

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const video = /** @type {HTMLVideoElement} */ ($('video')),
  lienzo = /** @type {HTMLCanvasElement} */ ($('avatar'));
const SEG_MAX = 10;

const est = {
  modo: /** @type {'ejemplo' | 'camara' | 'archivo'} */ ('ejemplo'),
  original: /** @type {Grabacion | null} */ (null),
  recibida: /** @type {Grabacion | null} */ (null),
  mensaje: /** @type {{base: Uint8Array, detalle: Uint8Array | null} | null} */ (null),
  bytesVideo: 0,
  poseViva: /** @type {any} */ (null),
  giro: 0,
};
/** @type {Captura | null} */
let captura = null;

const kb = (n) =>
  n < 10_000
    ? `${(n / 1000).toLocaleString('es', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} KB`
    : `${Math.round(n / 1000).toLocaleString('es')} KB`;

/* ---------- avisos ---------- */

/** @param {string | null} texto @param {number} [fraccion] */
function avisar(texto, fraccion) {
  const a = $('aviso');
  a.hidden = texto === null;
  if (texto === null) return;
  if (a.dataset.texto !== texto) {
    a.dataset.texto = texto;
    a.replaceChildren(
      Object.assign(document.createElement('span'), {
        textContent: texto,
        className: /^\d$/.test(texto) ? 'conteo' : '',
      }),
    );
    if (fraccion !== undefined)
      a.append(Object.assign(document.createElement('progress'), { max: 1 }));
  }
  const p = a.querySelector('progress');
  if (p && fraccion !== undefined) p.value = fraccion;
}

/* ---------- seña actual ---------- */

function recodificar() {
  if (!est.original) return;
  const calidad = /** @type {0 | 1 | 2 | 3} */ (+$('calidad').value),
    g = est.original;
  est.mensaje = codificarMensaje(g, { calidad });
  const soloBase = $('solo-base').getAttribute('aria-pressed') === 'true';
  est.recibida = decodificarMensaje(est.mensaje.base, soloBase ? null : est.mensaje.detalle);
  const total = est.mensaje.base.length + (est.mensaje.detalle?.length ?? 0),
    e = error(g, est.recibida),
    seg = g.n / FPS;
  $('rot-avatar').textContent =
    `${kb(soloBase ? est.mensaje.base.length : total)} en ${seg.toLocaleString('es', { maximumFractionDigits: 1 })} segundos`;
  $('rot-video-2').textContent = est.bytesVideo ? kb(est.bytesVideo) : '';
  pintarPeso(total, seg);
  $('datos').replaceChildren(
    ...[
      ['Capa base, llega primero', kb(est.mensaje.base.length)],
      ['Capa de detalle', kb(est.mensaje.detalle?.length ?? 0)],
      ['Por segundo', kb(total / seg)],
      [
        'Error medio en los dedos',
        `${e.dedos.toLocaleString('es', { maximumFractionDigits: 1 })} mm`,
      ],
      ['Error medio en la cara', `${e.cara.toLocaleString('es', { maximumFractionDigits: 1 })} mm`],
    ].flatMap(([t, d]) => [
      Object.assign(document.createElement('dt'), { textContent: t }),
      Object.assign(document.createElement('dd'), { textContent: d }),
    ]),
  );
  $('emergencia').disabled = false;
}

function pintarPeso(total, seg) {
  const crudo = Math.round(seg * 25) * BYTES_CRUDO_CUADRO,
    lado = Math.min(300, ($('cuadros').clientWidth || 560) * (innerWidth < 760 ? 0.4 : 0.5));
  /** @type {[string, string, number][]} */
  const filas = [['c-crudo', 'Puntos sin comprimir', crudo]];
  if (est.bytesVideo) filas.push(['c-video', 'Video', est.bytesVideo]);
  filas.push(['c-red', 'Red de Manos', total]);
  const mayor = Math.max(...filas.map((f) => f[2]));
  if ($('cuadros').children.length !== filas.length)
    $('cuadros').replaceChildren(
      ...filas.map(() => {
        const f = document.createElement('figure');
        f.append(document.createElement('i'), document.createElement('figcaption'));
        return f;
      }),
    );
  filas.forEach(([clase, nombre, bytes], i) => {
    const f = $('cuadros').children[i],
      c = f.firstElementChild,
      px = Math.max(2, Math.sqrt(bytes / mayor) * lado);
    c.className = clase;
    c.style.width = c.style.height = `${px}px`;
    f.lastElementChild.replaceChildren(
      Object.assign(document.createElement('b'), { textContent: kb(bytes) }),
      nombre,
    );
  });
}

/** @param {Grabacion} g @param {string} url @param {number} bytes */
async function mostrar(g, url, bytes) {
  est.original = g;
  est.bytesVideo = bytes;
  est.poseViva = null;
  recodificar();
  if (video.src !== url) {
    video.srcObject = null;
    video.src = url;
  }
  video.classList.remove('espejo');
  video.loop = true;
  video.playbackRate = $('lento').getAttribute('aria-pressed') === 'true' ? 0.4 : 1;
  await video.play().catch(() => {});
}

async function ejemplo() {
  cerrarCamara(video);
  est.modo = 'ejemplo';
  botones();
  avisar(null);
  const [s, v] = await Promise.all(
    ['ejemplos/rayos.sena', 'ejemplos/rayos.mp4'].map((u) =>
      fetch(u).then((r) => {
        if (!r.ok) throw new Error(`No se pudo abrir ${u}`);
        return r.arrayBuffer();
      }),
    ),
  );
  const m = desempacar(new Uint8Array(s));
  $('rot-video').textContent = 'Video original';
  await mostrar(
    decodificarMensaje(m.base, m.detalle),
    new URL('ejemplos/rayos.mp4', location.href).href,
    v.byteLength,
  );
}

function botones() {
  $('camara').hidden = est.modo === 'camara';
  $('grabar').hidden = est.modo !== 'camara';
  $('ejemplo').hidden = est.modo === 'ejemplo';
}

async function conCaptura() {
  if (captura) return captura;
  avisar('Preparando la captura de movimiento…');
  const c = new Captura();
  await c.preparar();
  captura = c;
  return c;
}

/* ---------- cámara ---------- */

let grabando = false;

async function usarCamara() {
  const c = await conCaptura();
  await abrirCamara(video);
  est.modo = 'camara';
  botones();
  avisar(null);
  video.classList.add('espejo');
  $('rot-video').textContent = 'Tu cámara';
  $('rot-video-2').textContent = 'La imagen no se guarda ni se envía';
  $('rot-avatar').textContent = 'En vivo';
  let emisor = new EmisorVivo();
  c.addEventListener('cuadro', (/** @type {any} */ e) => {
    if (est.modo === 'camara' && !grabando && video.srcObject)
      est.poseViva = emisor.agregar(e.detail.cuadro).pose;
  });
  const paso = () => {
    if (est.modo !== 'camara' || !video.srcObject) return;
    if (!grabando) void c.cuadro(video, performance.now(), { descartarSiOcupado: true });
    setTimeout(paso, 66);
  };
  paso();
}

async function grabar() {
  const c = await conCaptura();
  if (!video.srcObject) await abrirCamara(video);
  video.classList.add('espejo');
  $('grabar').disabled = true;
  est.recibida = null;
  for (const n of ['3', '2', '1']) {
    avisar(n);
    await new Promise((ok) => setTimeout(ok, 800));
  }
  avisar(null);
  grabando = true;
  await c.terminar();
  const g = new Grabadora(c, video),
    trozos = /** @type {Blob[]} */ ([]);
  // El video se graba solo en memoria, para poder comparar pesos.
  const mr = new MediaRecorder(/** @type {MediaStream} */ (video.srcObject));
  mr.ondataavailable = (e) => trozos.push(e.data);
  const cerrado = new Promise((ok) => {
    mr.onstop = ok;
  });
  mr.start();
  g.empezar();
  $('grabando').hidden = false;
  $('grabar').disabled = false;
  $('grabar').textContent = 'Terminar';
  await new Promise((ok) => {
    const t = setTimeout(ok, SEG_MAX * 1000);
    $('grabar').onclick = () => {
      clearTimeout(t);
      ok(null);
    };
  });
  $('grabar').onclick = alGrabar;
  $('grabar').disabled = true;
  mr.stop();
  await cerrado;
  $('grabando').hidden = true;
  const r = await g.terminar((f) => avisar('Leyendo el movimiento…', f));
  grabando = false;
  $('grabar').disabled = false;
  $('grabar').textContent = 'Grabar otra';
  if (!r.grabacion) {
    avisar(
      'No se vio a nadie de la cintura a la cabeza. Aléjate un poco de la cámara y graba otra vez.',
    );
    setTimeout(() => avisar(null), 5000);
    return;
  }
  avisar(null);
  cerrarCamara(video);
  const b = new Blob(trozos, { type: mr.mimeType });
  $('rot-video').textContent = 'Tu video';
  await mostrar(r.grabacion, URL.createObjectURL(b), b.size);
}

/* ---------- archivo ---------- */

/** @param {File} f */
async function archivo(f) {
  const c = await conCaptura();
  cerrarCamara(video);
  est.modo = 'archivo';
  botones();
  est.recibida = null;
  est.poseViva = null;
  video.classList.remove('espejo');
  video.src = URL.createObjectURL(f);
  await new Promise((ok, mal) => {
    video.onloadeddata = ok;
    video.onerror = () => mal(new Error('Ese archivo no se puede abrir como video'));
  });
  video.pause();
  const dura = Math.min(video.duration, SEG_MAX),
    r = await analizarArchivo(c, video, SEG_MAX, (x) => avisar('Leyendo el movimiento…', x));
  avisar(null);
  if (!r.grabacion)
    throw new Error('En ese video no se ve a una persona de la cintura a la cabeza');
  $('rot-video').textContent = f.name;
  await mostrar(r.grabacion, video.src, Math.round((f.size * dura) / video.duration));
}

/* ---------- mandos ---------- */

/** Muestra el error donde la persona está mirando. @param {() => Promise<any>} f */
const intentar = (f) => async () => {
  try {
    await f();
  } catch (e) {
    console.error(e);
    const n = /** @type {any} */ (e)?.name;
    avisar(
      n === 'NotAllowedError'
        ? 'La cámara está bloqueada. Permítela en el candado de la barra de direcciones y vuelve a intentar.'
        : n === 'NotFoundError'
          ? 'No hay ninguna cámara conectada.'
          : n === 'NotReadableError'
            ? 'Otra aplicación está usando la cámara. Ciérrala y vuelve a intentar.'
            : String(/** @type {any} */ (e)?.message ?? e),
    );
    setTimeout(() => avisar(null), 6000);
  }
};
const alternar = (id, f) =>
  $(id).addEventListener('click', () => {
    const b = $(id);
    b.setAttribute('aria-pressed', String(b.getAttribute('aria-pressed') !== 'true'));
    f(b.getAttribute('aria-pressed') === 'true');
  });
const alGrabar = intentar(grabar);

$('camara').onclick = intentar(usarCamara);
$('grabar').onclick = alGrabar;
$('ejemplo').onclick = intentar(ejemplo);
$('abrir').onclick = () => $('archivo').click();
$('archivo').onchange = () => {
  const f = $('archivo').files[0];
  $('archivo').value = '';
  if (f) void intentar(() => archivo(f))();
};
$('calidad').onchange = recodificar;
alternar('solo-base', recodificar);
alternar('lento', (si) => {
  video.playbackRate = si ? 0.4 : 1;
});

let arrastre = /** @type {{x: number, g: number} | null} */ (null);
lienzo.addEventListener('pointerdown', (e) => {
  arrastre = { x: e.clientX, g: est.giro };
  lienzo.setPointerCapture(e.pointerId);
});
lienzo.addEventListener('pointermove', (e) => {
  if (arrastre)
    est.giro = Math.max(-1.3, Math.min(1.3, arrastre.g + (e.clientX - arrastre.x) / 160));
});
for (const f of ['pointerup', 'pointercancel'])
  lienzo.addEventListener(f, () => {
    arrastre = null;
  });

function animar() {
  requestAnimationFrame(animar);
  if (lienzo.getBoundingClientRect().bottom < 0) return;
  ajustar(lienzo);
  if (!arrastre && Math.abs(est.giro) > 0.001) est.giro *= 0.94;
  const vivo = est.modo === 'camara' && video.srcObject;
  const pose = vivo ? est.poseViva : est.recibida && poseEn(est.recibida, video.currentTime * FPS);
  if (pose) dibujarPose(lienzo, pose, { giro: est.giro });
}

/* ---------- teléfonos ---------- */

$('abrir-telefonos').onclick = () => {
  $('abrir-telefonos').hidden = true;
  $('telefonos').replaceChildren(
    ...['1', '2'].map((n) =>
      Object.assign(document.createElement('iframe'), {
        src: `app.html?telefono=${n}`,
        title: `Teléfono ${n}`,
        allow: 'camera',
      }),
    ),
  );
  $('distancia').hidden = false;
};

/** Comprueba si esta página tiene un relevo que conteste. @returns {Promise<boolean>} */
const hayRele = () =>
  new Promise((ok) => {
    const url = direccionRele();
    if (!url) {
      ok(false);
      return;
    }
    const c = abrirCable(url),
      fin = (/** @type {boolean} */ si) => {
        ok(si);
        c.cerrar();
      };
    c.alRecibir = () => fin(true);
    c.alCerrar = () => fin(false);
    setTimeout(() => fin(false), 2500);
  });

alternar('alejar', async (lejos) => {
  const dice = $('por-donde');
  if (lejos && !(await hayRele())) {
    $('alejar').setAttribute('aria-pressed', 'false');
    dice.textContent = navigator.onLine
      ? 'Go Live no trae relevo de internet. Para esta prueba, abre el laboratorio con F5 en Visual Studio Code o con npm start.'
      : 'Ahora no hay internet.';
    return;
  }
  for (const m of $('telefonos').querySelectorAll('iframe'))
    m.contentWindow?.postMessage({ t: 'cerca', si: !lejos }, location.origin);
  dice.textContent = lejos
    ? 'Ya no se alcanzan de cerca. En unos segundos se encuentran por internet: mira el círculo celeste.'
    : 'Otra vez están cerca y dejan de usar internet.';
});

const mapa = crearMapa($('mapa'), {
  alResultado: (t) => {
    $('resultado').textContent = t;
  },
});
$('emergencia').onclick = () => {
  if (est.mensaje) void mapa.enviar(est.mensaje);
};
$('reiniciar').onclick = () => void mapa.reiniciar();
alternar('caminar', (si) => mapa.caminar(si));
addEventListener('resize', () => {
  if (est.mensaje && est.original)
    pintarPeso(est.mensaje.base.length + (est.mensaje.detalle?.length ?? 0), est.original.n / FPS);
});

animar();
void intentar(ejemplo)();

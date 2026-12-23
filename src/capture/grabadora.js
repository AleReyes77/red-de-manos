/**
 * Graba una seña desde un video en pantalla (cámara o archivo): alimenta la
 * captura a ritmo fijo y al final entrega la grabación lista para codificar.
 */

import { armarGrabacion } from '../core/skeleton.js';

/** @typedef {import('../core/skeleton.js').Cuadro} Cuadro */

/** Cuadros por segundo que se toman de la cámara. */
const RITMO = 15;
/** Cuadros que pueden esperar en memoria; si el teléfono no alcanza, se saltan algunos. */
const ESPERA_MAX = 90;
/** Con las manos abajo este tiempo, la seña terminó. */
const REPOSO_MS = 1500;

/** Si las dos manos están por debajo de la cintura. @param {Cuadro} c */
export function manosAbajo(c) {
  const b = c.brazos,
    ancho = Math.max(Math.hypot(b[0] - b[3], b[1] - b[4]), c.ojos / 0.38),
    y = (b[1] + b[4]) / 2;
  return b[13] < y - ancho * 1.12 && b[16] < y - ancho * 1.12;
}

export class Grabadora {
  #captura;
  #video;
  /** @type {(Cuadro | null)[]} */
  #cuadros = [];
  #dejar = () => {};
  #activa = false;
  #enviados = 0;
  #reposo = NaN;
  #movio = false;
  /** Se llama cuando la persona baja las manos después de señar. @type {(() => void) | null} */
  alBajarManos = null;

  /** @param {import('./capture.js').Captura} captura @param {HTMLVideoElement} video */
  constructor(captura, video) {
    this.#captura = captura;
    this.#video = video;
  }

  empezar() {
    this.#cuadros = [];
    this.#enviados = 0;
    this.#reposo = NaN;
    this.#movio = false;
    this.#activa = true;
    const oir = (/** @type {any} */ e) => {
      this.#cuadros.push(e.detail.cuadro);
      this.#vigilar(e.detail.cuadro);
    };
    this.#captura.addEventListener('cuadro', oir);
    const inicio = performance.now();
    let sig = 0;
    const paso = () => {
      if (!this.#activa) return;
      const t = performance.now() - inicio;
      if (t >= sig) {
        sig = Math.max(sig + 1000 / RITMO, t - 1000 / RITMO);
        if (this.#captura.pendientes < ESPERA_MAX) {
          this.#enviados++;
          void this.#captura.cuadro(this.#video, t);
        }
      }
      requestAnimationFrame(paso);
    };
    paso();
    this.#dejar = () => this.#captura.removeEventListener('cuadro', oir);
  }

  /** @param {Cuadro | null} c */
  #vigilar(c) {
    if (!c) return;
    if (!manosAbajo(c)) {
      this.#movio = true;
      this.#reposo = NaN;
      return;
    }
    if (Number.isNaN(this.#reposo)) this.#reposo = c.t;
    if (this.#movio && this.#activa && c.t - this.#reposo > REPOSO_MS) this.alBajarManos?.();
  }

  /** @param {(fraccion: number) => void} [avance] */
  async terminar(avance) {
    this.#activa = false;
    const reloj = setInterval(
      () => avance?.(this.#enviados ? this.#cuadros.length / this.#enviados : 1),
      100,
    );
    // Un cuadro puede estar todavía convirtiéndose en imagen.
    await new Promise((ok) => setTimeout(ok, 60));
    await this.#captura.terminar();
    clearInterval(reloj);
    this.#dejar();
    // Se recorta la espera con las manos abajo, antes y después de la seña.
    const arriba = this.#cuadros.map((c) => !!c && !manosAbajo(c)),
      a = arriba.indexOf(true),
      b = arriba.lastIndexOf(true);
    return resumir(
      a < 0 || b - a < 5 ? this.#cuadros : this.#cuadros.slice(Math.max(0, a - 3), b + 5),
    );
  }

  cancelar() {
    this.#activa = false;
    this.#captura.descartar();
    this.#dejar();
  }
}

/**
 * Analiza un archivo de video completo, cuadro por cuadro.
 * @param {import('./capture.js').Captura} captura @param {HTMLVideoElement} video
 * @param {number} maximo segundos @param {(fraccion: number) => void} [avance]
 */
export async function analizarArchivo(captura, video, maximo, avance) {
  const dura = Math.min(video.duration, maximo),
    n = Math.floor(dura * RITMO),
    cuadros = [];
  const oir = (/** @type {any} */ e) => {
    cuadros.push(e.detail.cuadro);
    avance?.(cuadros.length / n);
  };
  captura.addEventListener('cuadro', oir);
  try {
    for (let i = 0; i < n; i++) {
      const listo = new Promise((ok) => video.addEventListener('seeked', ok, { once: true }));
      video.currentTime = i / RITMO;
      await listo;
      await captura.cuadro(video, (i * 1000) / RITMO);
      while (captura.pendientes > 6) await new Promise((ok) => setTimeout(ok, 8));
    }
    await captura.terminar();
  } finally {
    captura.removeEventListener('cuadro', oir);
  }
  return resumir(cuadros);
}

/** @param {(Cuadro | null)[]} cuadros */
function resumir(cuadros) {
  const vistos = cuadros.filter(Boolean).length,
    conMano = cuadros.filter((c) => c && (c.manoI || c.manoD)).length;
  return {
    grabacion: vistos >= Math.max(4, cuadros.length * 0.3) ? armarGrabacion(cuadros) : null,
    /** Fracción de cuadros en que se vio a la persona y alguna mano. */
    persona: cuadros.length ? vistos / cuadros.length : 0,
    manos: vistos ? conMano / vistos : 0,
  };
}

/** Abre la cámara frontal. @param {HTMLVideoElement} video */
export async function abrirCamara(video) {
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error('Este navegador no da acceso a la cámara');
  const f = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: 'user',
      width: { ideal: 640 },
      height: { ideal: 480 },
      frameRate: { ideal: 30 },
    },
  });
  video.srcObject = f;
  video.removeAttribute('src');
  await video.play();
  return f;
}

/** @param {HTMLVideoElement} video */
export function cerrarCamara(video) {
  const f = /** @type {MediaStream | null} */ (video.srcObject);
  f?.getTracks().forEach((t) => t.stop());
  video.srcObject = null;
}

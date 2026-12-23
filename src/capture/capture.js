/**
 * Captura de señas: reparte los cuadros entre varios hilos y devuelve los
 * esqueletos en orden. Un teléfono lento no pierde cuadros al grabar un
 * mensaje: los que faltan esperan en memoria y se terminan al soltar el botón.
 */

/** @typedef {import('../core/skeleton.js').Cuadro} Cuadro */

const LADO_MAX = 512;
/** Un cuadro descartado: ocupa su turno, pero no se entrega. */
const SALTADO = null;

export class Captura extends EventTarget {
  /** @type {{w: Worker, libre: boolean}[]} */
  #hilos = [];
  /** @type {{id: number, t: number, imagen: ImageBitmap}[]} */
  #cola = [];
  /** @type {Map<number, {cuadro: Cuadro | null, t: number} | null>} */
  #hechos = new Map();
  #sigId = 0;
  #sigSalida = 0;
  #tiempos = /** @type {number[]} */ ([]);
  /** @type {(() => void)[]} */
  #esperan = [];
  /** La carga en curso, para quien comparte esta captura. @type {Promise<void> | undefined} */
  lista;

  /** Milisegundos que tarda un hilo en analizar un cuadro. */
  get msPorCuadro() {
    return this.#tiempos.length
      ? this.#tiempos.reduce((a, b) => a + b, 0) / this.#tiempos.length
      : 0;
  }

  get hilos() {
    return this.#hilos.length;
  }
  get pendientes() {
    return this.#cola.length + this.#hilos.filter((h) => !h.libre).length;
  }

  /**
   * Carga el modelo. Prueba con la GPU si se pide y, si falla, sigue con la CPU.
   * @param {{hilos?: number, delegado?: 'CPU' | 'GPU'}} [o]
   */
  async preparar({ hilos = hilosRecomendados(), delegado = 'CPU' } = {}) {
    try {
      this.#hilos = await Promise.all(Array.from({ length: hilos }, () => this.#crear(delegado)));
    } catch (e) {
      if (delegado === 'CPU') throw e;
      this.#hilos = await Promise.all(Array.from({ length: hilos }, () => this.#crear('CPU')));
    }
    // Lo que se grabó mientras cargaba el modelo.
    this.#repartir();
  }

  #crear(delegado) {
    return new Promise((ok, mal) => {
      const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      const h = { w, libre: true };
      w.onerror = (e) => mal(new Error(e.message || 'No se pudo abrir el hilo de captura'));
      w.onmessage = ({ data }) => {
        if (data.tipo === 'listo') ok(h);
        else if (data.tipo === 'error') {
          w.terminate();
          mal(new Error(data.mensaje));
        } else if (data.tipo === 'aviso') console.warn('Captura:', data.mensaje);
        else if (data.tipo === 'cuadro') this.#recibir(h, data);
      };
      w.postMessage({ tipo: 'iniciar', delegado });
    });
  }

  /**
   * Encola un cuadro.
   * @param {CanvasImageSource & {videoWidth?: number, videoHeight?: number, width?: any, height?: any}} fuente
   * @param {number} t milisegundos
   * @param {{descartarSiOcupado?: boolean}} [o] en vivo conviene saltar cuadros antes que atrasarse
   * @returns {Promise<boolean>} si el cuadro se aceptó
   */
  async cuadro(fuente, t, { descartarSiOcupado = false } = {}) {
    if (descartarSiOcupado && this.#cola.length > 0) return false;
    const w = fuente.videoWidth || fuente.width,
      h = fuente.videoHeight || fuente.height;
    if (!w || !h) return false;
    const k = Math.min(1, LADO_MAX / Math.max(w, h));
    const id = this.#sigId++;
    const imagen = await createImageBitmap(/** @type {any} */ (fuente), {
      resizeWidth: Math.round(w * k),
      resizeHeight: Math.round(h * k),
    });
    this.#cola.push({ id, t, imagen });
    this.#cola.sort((a, b) => a.id - b.id);
    this.#repartir();
    return true;
  }

  #repartir() {
    for (const h of this.#hilos) {
      if (!h.libre) continue;
      const c = this.#cola.shift();
      if (!c) return;
      h.libre = false;
      h.w.postMessage({ tipo: 'cuadro', ...c }, [c.imagen]);
    }
  }

  #recibir(h, { id, ms, cuadro, t }) {
    h.libre = true;
    this.#tiempos.push(ms);
    if (this.#tiempos.length > 30) this.#tiempos.shift();
    this.#hechos.set(id, { cuadro, t });
    this.#repartir();
    this.#soltar();
  }

  /** Entrega en orden lo que ya está analizado. */
  #soltar() {
    while (this.#hechos.has(this.#sigSalida)) {
      const detail = this.#hechos.get(this.#sigSalida);
      this.#hechos.delete(this.#sigSalida++);
      if (detail !== SALTADO) this.dispatchEvent(new CustomEvent('cuadro', { detail }));
    }
    if (this.pendientes === 0) for (const f of this.#esperan.splice(0)) f();
  }

  /** Espera a que se analicen todos los cuadros pendientes. */
  terminar() {
    return this.pendientes === 0
      ? Promise.resolve()
      : new Promise((/** @type {(v?: any) => void} */ ok) => this.#esperan.push(ok));
  }

  /** Olvida lo que esté en cola (al cancelar una grabación). */
  descartar() {
    for (const c of this.#cola.splice(0)) {
      c.imagen.close();
      this.#hechos.set(c.id, SALTADO);
    }
    this.#soltar();
  }

  cerrar() {
    this.descartar();
    for (const h of this.#hilos) h.w.terminate();
    this.#hilos = [];
  }
}

/** Dos hilos casi duplican la velocidad; más de tres calientan el teléfono. */
export function hilosRecomendados() {
  const n = navigator.hardwareConcurrency || 4,
    memoria = /** @type {any} */ (navigator).deviceMemory ?? 8;
  if (memoria <= 3) return 1;
  return n >= 8 ? 3 : n >= 4 ? 2 : 1;
}

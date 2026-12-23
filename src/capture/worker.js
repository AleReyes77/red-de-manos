/**
 * Hilo de captura: recibe cuadros de la cámara y devuelve solo el esqueleto.
 * La imagen se descarta aquí mismo; nunca se guarda ni se envía.
 */

// La librería de MediaPipe intenta enviar métricas de uso a Google. Red de
// Manos no habla con internet: aquí se corta todo lo que no sea del propio origen.
const pedir = self.fetch.bind(self);
self.fetch = (que, opciones) => {
  const url = new URL(
    typeof que === 'string' ? que : 'url' in que ? que.url : que.href,
    self.location.href,
  );
  if (url.origin !== self.location.origin)
    return Promise.reject(new TypeError('Conexión externa bloqueada'));
  return pedir(que, opciones);
};

/** @type {import('../../vendor/mediapipe/vision_bundle.mjs').HolisticLandmarker | null} */
let modelo = null;
/** @type {typeof import('../core/skeleton.js').desdePuntos} */
let desdePuntos;
let ultimo = 0;

self.onmessage = async ({ data }) => {
  if (data.tipo === 'iniciar') {
    try {
      const [{ FilesetResolver, HolisticLandmarker }, esqueleto] = await Promise.all([
        import('../../vendor/mediapipe/vision_bundle.mjs'),
        import('../core/skeleton.js'),
      ]);
      desdePuntos = esqueleto.desdePuntos;
      const raiz = new URL('../../', import.meta.url);
      const archivos = await FilesetResolver.forVisionTasks(
        new URL('vendor/mediapipe/wasm', raiz).href,
        true,
      );
      modelo = await HolisticLandmarker.createFromOptions(archivos, {
        baseOptions: {
          modelAssetPath: new URL('models/holistic_landmarker.task', raiz).href,
          delegate: data.delegado,
        },
        runningMode: 'VIDEO',
        // Una mano en movimiento sale borrosa; con el valor normal (0,5) se pierde.
        minHandLandmarksConfidence: 0.08,
      });
      self.postMessage({ tipo: 'listo' });
    } catch (e) {
      self.postMessage({ tipo: 'error', mensaje: String(/** @type {any} */ (e)?.message ?? e) });
    }
    return;
  }
  if (data.tipo === 'cuadro') {
    const { id, t, imagen } = data;
    let cuadro = null,
      ms = 0;
    try {
      const inicio = performance.now();
      // MediaPipe exige marcas de tiempo estrictamente crecientes.
      ultimo = Math.max(ultimo + 1, Math.round(t));
      const r = modelo && modelo.detectForVideo(imagen, ultimo);
      ms = performance.now() - inicio;
      if (r) cuadro = desdePuntos(r, imagen.width, imagen.height, t);
    } catch (e) {
      self.postMessage({ tipo: 'aviso', mensaje: String(/** @type {any} */ (e)?.message ?? e) });
    } finally {
      imagen.close();
    }
    self.postMessage({ tipo: 'cuadro', id, t, ms, cuadro });
  }
};

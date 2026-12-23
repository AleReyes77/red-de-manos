/** Medidas de calidad y tamaño que muestra el laboratorio. */

import { C, HAY, N_CANALES, N_CARA } from './skeleton.js';

/** Ancho de hombros de referencia para expresar errores en milímetros. */
export const HOMBROS_MM = 380;
/** Bytes por cuadro de los 543 puntos de MediaPipe sin comprimir (x, y, z de 4 bytes). */
export const BYTES_CRUDO_CUADRO = 543 * 3 * 4;

/**
 * Error medio de posición, en milímetros aproximados.
 * @param {import('./skeleton.js').Grabacion} a original
 * @param {import('./skeleton.js').Grabacion} b reconstruida
 */
export function error(a, b) {
  let dedos = 0,
    nd = 0,
    muneca = 0,
    nm = 0,
    cara = 0,
    nc = 0;
  const n = Math.min(a.n, b.n),
    dif = (i, c, k) => {
      let s = 0;
      for (let j = 0; j < k; j++)
        s += (a.datos[i * N_CANALES + c + j] - b.datos[i * N_CANALES + c + j]) ** 2;
      return Math.sqrt(s);
    };
  for (let i = 0; i < n; i++) {
    for (const w of [12, 15]) {
      muneca += dif(i, w, 3);
      nm++;
    }
    for (const [ini, bit] of [
      [C.manoI, HAY.manoI],
      [C.manoD, HAY.manoD],
    ])
      if (a.hay[i] & b.hay[i] & bit)
        for (let p = 0; p < 20; p++) {
          dedos += dif(i, ini + p * 3, 3);
          nd++;
        }
    if (a.hay[i] & b.hay[i] & HAY.cara)
      for (let p = 0; p < N_CARA; p++) {
        cara += dif(i, C.cara + p * 2, 2);
        nc++;
      }
  }
  const mm = (s, k, u) => (k ? (s / k) * u * HOMBROS_MM : 0);
  return { dedos: mm(dedos, nd, 1), muneca: mm(muneca, nm, 1), cara: mm(cara, nc, a.ojos || 0.25) };
}

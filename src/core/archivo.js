/** Contenedor de una seña guardada: las dos capas en un solo archivo. */

import { Escritura, Lectura, TramaInvalida } from './bytes.js';

const MARCA = [0x52, 0x44, 0x4d, 0x31]; // "RDM1"

/** @param {{base: Uint8Array, detalle: Uint8Array | null}} m */
export function empacar(m) {
  return new Escritura()
    .crudo(Uint8Array.from(MARCA))
    .u24(m.base.length)
    .crudo(m.base)
    .crudo(m.detalle ?? new Uint8Array(0))
    .fin();
}

/** @param {Uint8Array} b @returns {{base: Uint8Array, detalle: Uint8Array | null}} */
export function desempacar(b) {
  const l = new Lectura(b);
  if (l.crudo(4).some((v, i) => v !== MARCA[i]))
    throw new TramaInvalida('No es una seña de Red de Manos');
  const base = l.crudo(l.u24()),
    detalle = l.resto();
  return { base, detalle: detalle.length ? detalle : null };
}

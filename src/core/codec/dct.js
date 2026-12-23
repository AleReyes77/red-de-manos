/** Transformada coseno ortonormal: junta el movimiento suave en pocos números. */

/** @type {Map<number, Float64Array>} */
const matrices = new Map();

function matriz(n) {
  let m = matrices.get(n);
  if (!m) {
    m = new Float64Array(n * n);
    for (let k = 0; k < n; k++) {
      const a = Math.sqrt((k === 0 ? 1 : 2) / n);
      for (let i = 0; i < n; i++)
        m[k * n + i] = a * Math.cos((Math.PI * (2 * i + 1) * k) / (2 * n));
    }
    matrices.set(n, m);
  }
  return m;
}

/** @param {ArrayLike<number>} x @returns {Float64Array} */
export function directa(x) {
  const n = x.length,
    m = matriz(n),
    y = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += m[k * n + i] * x[i];
    y[k] = s;
  }
  return y;
}

/** @param {ArrayLike<number>} y @returns {Float64Array} */
export function inversa(y) {
  const n = y.length,
    m = matriz(n),
    x = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = 0; k < n; k++) s += m[k * n + i] * y[k];
    x[i] = s;
  }
  return x;
}

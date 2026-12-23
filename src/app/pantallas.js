/** Pila de pantallas: ir, volver y reemplazar. */

/**
 * @typedef {object} Pantalla
 * @property {HTMLElement} el
 * @property {() => void} [salir] se llama al dejar la pantalla
 * @property {(tipo: string, d?: any) => void} [al] recibe los eventos de la red
 * @property {() => void} [atras] reemplaza lo que hace el botón «atrás»
 * @property {string} [con] de quién trata
 */

/** @type {(() => Pantalla)[]} */
const pila = [];
/** @type {Pantalla | null} */
let visible = null;

function pintar() {
  visible?.salir?.();
  visible = null;
  const p = pila[pila.length - 1]();
  visible = p;
  document.getElementById('app')?.replaceChildren(p.el);
}

export const actual = () => visible;
export const estoyEnInicio = () => pila.length === 1;

/** @param {() => Pantalla} f */
export function ir(f) {
  pila.push(f);
  pintar();
}
/** Reemplaza la pantalla actual. @param {() => Pantalla} f */
export function cambiar(f) {
  pila[pila.length - 1] = f;
  pintar();
}
export function volver() {
  if (pila.length < 2) return false;
  pila.pop();
  pintar();
  return true;
}
/** Lo que hace el botón «atrás». Devuelve false si ya no hay a dónde volver. */
export function atras() {
  if (visible?.atras) {
    visible.atras();
    return true;
  }
  return volver();
}
export function alInicio() {
  pila.length = 1;
  pintar();
}
/** @param {() => Pantalla} f */
export function irDesdeInicio(f) {
  pila.length = 1;
  ir(f);
}
/** @param {() => Pantalla} f */
export function empezarEn(f) {
  pila.splice(0, pila.length, f);
  pintar();
}

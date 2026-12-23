/**
 * El sobre de cada mensaje: una cabecera firmada que cualquiera puede
 * comprobar y dos capas de contenido (base y detalle) que viajan por separado.
 */

import { Escritura, Lectura, TramaInvalida, aHex, iguales } from '../bytes.js';
import {
  LARGO_FIRMA,
  LARGO_PUBLICA,
  azarBytes,
  firmar,
  idDe,
  sha256,
  verificar,
} from '../crypto.js';

export const TIPO = /** @type {const} */ ({ emergencia: 0, privado: 1, acuse: 2, presencia: 3 });
export const TODOS = '0000000000000000';
/** Cabecera sin firma: versión, tipo, azar, origen, destino, vida, clave, largos y huellas. */
export const LARGO_CABECERA = 1 + 1 + 8 + 8 + 8 + 4 + LARGO_PUBLICA + 3 + 3 + 16 + 16;
export const MAX_BASE = 64 * 1024;
export const MAX_DETALLE = 128 * 1024;
/** Vida de cada tipo en segundos. Nadie puede pedir más que esto. */
export const VIDA = [24 * 3600, 72 * 3600, 72 * 3600, 6 * 3600];

/**
 * @typedef {object} Sobre
 * @property {string} id huella de la cabecera
 * @property {number} tipo
 * @property {string} de
 * @property {string} para
 * @property {number} vida segundos
 * @property {Uint8Array} publica clave de quien lo envía
 * @property {number} largoBase
 * @property {number} largoDetalle
 * @property {Uint8Array} huellaBase
 * @property {Uint8Array} huellaDetalle
 * @property {Uint8Array} cabecera
 * @property {Uint8Array} firma
 */

const huella = async (d) => (await sha256(d)).slice(0, 16);

/**
 * @param {import('../crypto.js').Identidad} yo
 * @param {{tipo: number, para?: string, base: Uint8Array, detalle?: Uint8Array | null}} m
 * @returns {Promise<Sobre>}
 */
export async function crearSobre(yo, { tipo, para = TODOS, base, detalle = null }) {
  const det = detalle ?? new Uint8Array(0);
  if (base.length > MAX_BASE || det.length > MAX_DETALLE)
    throw new RangeError('Mensaje demasiado grande');
  const cabecera = new Escritura()
    .u8(1)
    .u8(tipo)
    .crudo(azarBytes(8))
    .hex(yo.id)
    .hex(para)
    .u32(VIDA[tipo])
    .crudo(yo.publica)
    .u24(base.length)
    .u24(det.length)
    .crudo(await huella(base))
    .crudo(await huella(det))
    .fin();
  return leerCabecera(cabecera, await firmar(yo, cabecera));
}

/** Interpreta una cabecera sin comprobar la firma. @returns {Promise<Sobre>} */
export async function leerCabecera(cabecera, firma) {
  const l = new Lectura(cabecera);
  if (l.u8() !== 1) throw new TramaInvalida('Versión desconocida');
  const tipo = l.u8();
  if (tipo > 3) throw new TramaInvalida('Tipo desconocido');
  l.crudo(8);
  const de = l.hex(8),
    para = l.hex(8),
    vida = l.u32(),
    publica = l.crudo(LARGO_PUBLICA);
  const largoBase = l.u24(),
    largoDetalle = l.u24(),
    huellaBase = l.crudo(16),
    huellaDetalle = l.crudo(16);
  if (l.quedan) throw new TramaInvalida();
  if (vida > VIDA[tipo] || largoBase > MAX_BASE || largoDetalle > MAX_DETALLE || !largoBase)
    throw new TramaInvalida('Límites');
  return {
    id: aHex((await sha256(cabecera)).slice(0, 8)),
    tipo,
    de,
    para,
    vida,
    publica,
    largoBase,
    largoDetalle,
    huellaBase,
    huellaDetalle,
    cabecera,
    firma,
  };
}

/** Comprueba que la firma es de quien dice ser. @param {Sobre} s */
export async function sobreValido(s) {
  return (
    s.firma.length === LARGO_FIRMA &&
    (await idDe(s.publica)) === s.de &&
    verificar(s.publica, s.firma, s.cabecera)
  );
}

/** @param {Sobre} s @param {1 | 2} capa @param {Uint8Array} datos */
export const capaValida = async (s, capa, datos) =>
  iguales(await huella(datos), capa === 1 ? s.huellaBase : s.huellaDetalle);

/* ---------- perfil y acuses ---------- */

/** @typedef {{dibujo: number, color: number, nombre: string}} Perfil */

const NOMBRE_MAX = 48;

/** @param {Perfil} p @param {number} serie aumenta cada vez que se publica */
export function escribirPerfil(p, serie = 0) {
  let n = new TextEncoder().encode(p.nombre);
  // Cortar sin partir un carácter por la mitad.
  if (n.length > NOMBRE_MAX) {
    let k = NOMBRE_MAX;
    while ((n[k] & 0xc0) === 0x80) k--;
    n = n.slice(0, k);
  }
  return new Escritura().u32(serie).u8(p.dibujo).u8(p.color).bloque(n).fin();
}

/** @param {Uint8Array} b @returns {{serie: number, perfil: Perfil}} */
export function leerPerfil(b) {
  const l = new Lectura(b),
    serie = l.u32(),
    dibujo = l.u8(),
    color = l.u8();
  // El nombre viene de otra persona: fuera controles y marcas de dirección.
  const nombre = new TextDecoder()
    .decode(l.bloque(NOMBRE_MAX))
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim();
  return { serie, perfil: { dibujo, color, nombre } };
}

/** Un acuse confirma mensajes: 1 = llegó, 2 = alguien lo vio. */
export const ACUSE = /** @type {const} */ ({ llego: 1, visto: 2 });

/** @param {{id: string, estado: number}[]} xs */
export function escribirAcuse(xs) {
  const e = new Escritura().u8(xs.length);
  for (const x of xs) e.hex(x.id).u8(x.estado);
  return e.fin();
}

/** @param {Uint8Array} b */
export function leerAcuse(b) {
  const l = new Lectura(b),
    n = l.u8(),
    r = [];
  for (let i = 0; i < n; i++) r.push({ id: l.hex(8), estado: l.u8() });
  return r;
}

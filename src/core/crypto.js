/**
 * Identidad y cifrado con WebCrypto: P-256 para firmar y acordar claves,
 * HKDF-SHA-256 y AES-256-GCM para el contenido. No hay cuentas ni servidores.
 */

import { aHex, iguales, unir } from './bytes.js';

const S = globalThis.crypto.subtle;
const CURVA = 'P-256';
const texto = (t) => new TextEncoder().encode(t);

/** Bytes de una clave pública completa: firma (65) y acuerdo (65). */
export const LARGO_PUBLICA = 130;
export const LARGO_FIRMA = 64;

/**
 * @typedef {object} Identidad
 * @property {string} id 16 caracteres hexadecimales
 * @property {Uint8Array} publica 130 bytes
 * @property {CryptoKey} firma
 * @property {CryptoKey} acuerdo
 */

export const azarBytes = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

/** @param {...Uint8Array} p @returns {Promise<Uint8Array<ArrayBuffer>>} */
export const sha256 = async (...p) => new Uint8Array(await S.digest('SHA-256', unir(...p)));

/** El identificador es la huella de la clave: nadie puede usar el de otra persona. */
export const idDe = async (publica) => aHex((await sha256(publica)).slice(0, 8));

/** @returns {Promise<Identidad>} */
export async function crearIdentidad() {
  // Las claves privadas no se pueden extraer: se guardan como objetos opacos.
  const f = /** @type {CryptoKeyPair} */ (
    await S.generateKey({ name: 'ECDSA', namedCurve: CURVA }, false, ['sign', 'verify'])
  );
  const a = /** @type {CryptoKeyPair} */ (
    await S.generateKey({ name: 'ECDH', namedCurve: CURVA }, false, ['deriveBits'])
  );
  const publica = unir(await cruda(f.publicKey), await cruda(a.publicKey));
  return { id: await idDe(publica), publica, firma: f.privateKey, acuerdo: a.privateKey };
}

const cruda = async (k) => new Uint8Array(await S.exportKey('raw', k));

/** @param {Identidad} yo @param {Uint8Array} datos */
export const firmar = async (yo, datos) =>
  new Uint8Array(await S.sign({ name: 'ECDSA', hash: 'SHA-256' }, yo.firma, unir(datos)));

/** @param {Uint8Array} publica @param {Uint8Array} firma @param {Uint8Array} datos */
export async function verificar(publica, firma, datos) {
  try {
    const k = await S.importKey(
      'raw',
      unir(publica.subarray(0, 65)),
      { name: 'ECDSA', namedCurve: CURVA },
      false,
      ['verify'],
    );
    return await S.verify({ name: 'ECDSA', hash: 'SHA-256' }, k, unir(firma), unir(datos));
  } catch {
    return false;
  }
}

/* ---------- sellos ---------- */

const importarAcuerdo = (p) =>
  S.importKey('raw', unir(p), { name: 'ECDH', namedCurve: CURVA }, false, []);

/** Secreto común entre una clave privada y la pública del otro lado. */
const acuerdo = async (privada, publica) =>
  new Uint8Array(
    await S.deriveBits({ name: 'ECDH', public: await importarAcuerdo(publica) }, privada, 256),
  );

const hkdf = (sal, uso) => ({ name: 'HKDF', hash: 'SHA-256', salt: unir(sal), info: texto(uso) });

async function claveDe(secreto, sal, uso) {
  const h = await S.importKey('raw', secreto, 'HKDF', false, ['deriveKey']);
  return S.deriveKey(hkdf(sal, uso), h, { name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
}

async function bytesDe(secreto, uso, n) {
  const h = await S.importKey('raw', secreto, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await S.deriveBits(hkdf(new Uint8Array(0), uso), h, n * 8));
}

const claveAES = async (privada, publica, sal, uso) =>
  claveDe(await acuerdo(privada, publica), sal, uso);

const vez = (n) => {
  const v = new Uint8Array(12);
  new DataView(v.buffer).setUint32(8, n);
  return v;
};

/**
 * Sella varias capas para una persona con una clave de un solo uso.
 * @param {Uint8Array} publica destinatario
 * @param {Uint8Array[]} capas
 * @param {Uint8Array} atado datos que se autentican sin cifrar
 * @returns {Promise<Uint8Array[]>} la primera capa lleva la clave efímera
 */
export async function sellar(publica, capas, atado) {
  const e = /** @type {CryptoKeyPair} */ (
    await S.generateKey({ name: 'ECDH', namedCurve: CURVA }, false, ['deriveBits'])
  );
  const ef = await cruda(e.publicKey),
    k = await claveAES(e.privateKey, publica.subarray(65), ef, 'red-de-manos/1 mensaje');
  const r = [];
  for (let i = 0; i < capas.length; i++)
    r.push(
      new Uint8Array(
        await S.encrypt(
          { name: 'AES-GCM', iv: vez(i), additionalData: unir(atado) },
          k,
          unir(capas[i]),
        ),
      ),
    );
  r[0] = unir(ef, r[0]);
  return r;
}

/**
 * Abre un sello. Devuelve una función para abrir cada capa cuando llegue.
 * @param {Identidad} yo @param {Uint8Array} primera @param {Uint8Array} atado
 */
export async function abrir(yo, primera, atado) {
  const ef = primera.subarray(0, 65),
    k = await claveAES(yo.acuerdo, ef, ef, 'red-de-manos/1 mensaje');
  /** @param {number} i @param {Uint8Array} capa @returns {Promise<Uint8Array>} */
  return async (i, capa) =>
    new Uint8Array(
      await S.decrypt(
        { name: 'AES-GCM', iv: vez(i), additionalData: unir(atado) },
        k,
        unir(i === 0 ? capa.subarray(65) : capa),
      ),
    );
}

/* ---------- llamadas ---------- */

/** Claves de una llamada: solo existen mientras dura. */
export async function claveEfimera() {
  const e = /** @type {CryptoKeyPair} */ (
    await S.generateKey({ name: 'ECDH', namedCurve: CURVA }, false, ['deriveBits'])
  );
  return { privada: e.privateKey, publica: await cruda(e.publicKey) };
}

/**
 * @param {CryptoKey} privada @param {Uint8Array} publica la del otro lado
 * @param {Uint8Array} sal identificador de la llamada @param {boolean} llamo
 */
export async function sesion(privada, publica, sal, llamo) {
  const ida = await claveAES(privada, publica, sal, 'red-de-manos/1 ida'),
    vuelta = await claveAES(privada, publica, sal, 'red-de-manos/1 vuelta');
  return dosSentidos(ida, vuelta, llamo);
}

/** Una clave para cada sentido; cada paquete lleva su número. */
function dosSentidos(ida, vuelta, primero) {
  const [mia, suya] = primero ? [ida, vuelta] : [vuelta, ida];
  return {
    /** @param {number} n @param {Uint8Array} d */
    cifrar: async (n, d) =>
      new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv: vez(n) }, mia, unir(d))),
    /** @param {number} n @param {Uint8Array} d */
    descifrar: async (n, d) =>
      new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: vez(n) }, suya, unir(d))),
  };
}

/* ---------- encuentros por internet ---------- */

/**
 * Una cita: la ficha se enseña al relevo; la base no sale del teléfono.
 * @typedef {{ficha: Uint8Array, base: Uint8Array}} Encuentro
 */

/** @param {Uint8Array} secreto @returns {Promise<Encuentro>} */
const encuentro = async (secreto) => ({
  ficha: await bytesDe(unir(secreto), 'red-de-manos/1 ficha', 16),
  base: await bytesDe(unir(secreto), 'red-de-manos/1 enlace', 32),
});

/**
 * Lo que dos personas que tienen la clave de la otra pueden calcular sin
 * hablarse. Nadie más llega al mismo resultado.
 * @param {Identidad} yo @param {Uint8Array} publica
 */
export const citaCon = async (yo, publica) =>
  encuentro(await acuerdo(yo.acuerdo, publica.subarray(65)));

/** Encuentro a partir de un código corto. Es lento a propósito, contra quien pruebe códigos. @param {Uint8Array} codigo */
export async function citaDeCodigo(codigo) {
  const k = await S.importKey('raw', unir(codigo), 'PBKDF2', false, ['deriveBits']);
  return encuentro(
    new Uint8Array(
      await S.deriveBits(
        {
          name: 'PBKDF2',
          hash: 'SHA-256',
          salt: texto('red-de-manos/1 invitacion'),
          iterations: 600_000,
        },
        k,
        256,
      ),
    ),
  );
}

/**
 * Claves de un enlace: hacen falta la base de la cita y las claves de un solo
 * uso, así que lo grabado hoy no se abre aunque mañana se robe un teléfono.
 * @param {Uint8Array} base @param {{privada: CryptoKey, publica: Uint8Array}} mia @param {Uint8Array} suya @param {boolean} primero
 */
export async function sesionDeCita(base, mia, suya, primero) {
  const secreto = unir(base, await acuerdo(mia.privada, suya)),
    sal = primero ? unir(mia.publica, suya) : unir(suya, mia.publica);
  return dosSentidos(
    await claveDe(secreto, sal, 'red-de-manos/1 internet ida'),
    await claveDe(secreto, sal, 'red-de-manos/1 internet vuelta'),
    primero,
  );
}

/* ---------- verificación en persona ---------- */

/** Dibujos fáciles de distinguir; ninguno depende de saber leer. */
export const DIBUJOS = [
  ...'🐢🦜🐎🐬🦋🐝🐓🐄🦎🐒🦉🐟🌋🌊🌙⭐🌵🌴🌽🍍🥭🍌🍉🥥🌻🍄🔥💧⚡🌈❄️☀️🏠⛵🚲🚌✈️🎸🥁⚽🎈🔑🔔✂️🧭🪁🧢👢👓⌚🕯️🪑🥄🏺🧺🪵🪨🐚🦀🐸🦆🐇🐖🐕'.matchAll(
    /\p{Extended_Pictographic}\uFE0F?/gu,
  ),
].map((m) => m[0]);
const TONOS = 4;

/**
 * Cuatro dibujos sobre cuatro colores que representan una clave (32 bits). El
 * cálculo es lento a propósito: fabricar otra clave con los mismos dibujos
 * llevaría años de cómputo.
 * @param {Uint8Array} publica
 * @returns {Promise<{dibujo: string, tono: number}[]>}
 */
export async function simbolos(publica) {
  const k = await S.importKey('raw', unir(publica), 'PBKDF2', false, ['deriveBits']);
  const b = new Uint8Array(
    await S.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: texto('red-de-manos/1 simbolos'),
        iterations: 200_000,
      },
      k,
      32,
    ),
  );
  return [...b].map((v) => ({ dibujo: DIBUJOS[(v >> 2) % DIBUJOS.length], tono: v % TONOS }));
}

export { iguales };

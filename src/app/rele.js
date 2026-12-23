/**
 * Dirección del relevo de internet, por ejemplo `wss://ejemplo.org/rele`.
 *
 * Vacía, los teléfonos solo hablan de cerca y la app de Android ni siquiera
 * pide permiso de internet: Gradle lee esta línea para decidirlo. Al ponerla
 * hay que añadir el mismo sitio a `connect-src` en app.html e index.html; una
 * prueba lo comprueba.
 */
export const RELE = '';

/** @returns {string | null} */
export function direccionRele() {
  if (RELE) return RELE;
  const { protocol, hostname, host } = location;
  // `npm start` trae su propio relevo, para probar sin depender de nadie.
  return protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(hostname)
    ? `ws://${host}/rele`
    : null;
}

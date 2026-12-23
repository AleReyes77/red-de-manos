/**
 * Dirección del relevo de internet.
 *
 * Vacía, los teléfonos solo hablan de cerca y la app de Android ni siquiera
 * pide permiso de internet: Gradle lee esta línea para decidirlo. El mismo
 * sitio tiene que estar en `connect-src` de app.html e index.html; una prueba
 * lo comprueba. Quien publique su propia versión debe alojar su propio relevo.
 */
export const RELE = 'wss://red-de-manos-relevo.onrender.com/rele';

/** @returns {string | null} */
export function direccionRele() {
  const { protocol, hostname, host } = location;
  // En la laptop se prueba primero con el relevo de `npm start`, sin depender de nadie.
  return protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(hostname)
    ? `ws://${host}/rele`
    : RELE || null;
}

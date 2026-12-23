/** Íconos propios: trazo grueso y una sola idea cada uno, legibles sin texto. */

const svg = (d, extra = '') =>
  `<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}${extra}</svg>`;

export const ICONO = {
  mano: svg(
    '<path d="M14 26V13a3 3 0 0 1 6 0v9V8a3 3 0 0 1 6 0v13V10a3 3 0 0 1 6 0v13V15a3 3 0 0 1 6 0v14c0 8-5 13-12 13-6 0-9-2-12-7l-6-10a3 3 0 0 1 5-3l4 5"/>',
  ),
  llamar: svg('<rect x="5" y="13" width="26" height="22" rx="5"/><path d="m31 22 11-6v16l-11-6"/>'),
  colgar: svg(
    '<path d="M7 30c9-9 25-9 34 0l-5 6-7-4v-5c-3-1-7-1-10 0v5l-7 4z" fill="currentColor"/>',
  ),
  enviar: svg('<path d="M6 24h34M27 10l14 14-14 14"/>'),
  otra: svg('<path d="M40 24a16 16 0 1 1-5-11.500M36 5v9h-9"/>'),
  cerrar: svg('<path d="m11 11 26 26M37 11 11 37"/>'),
  volver: svg('<path d="M29 9 14 24l15 15"/>'),
  parar: svg('<rect x="13" y="13" width="22" height="22" rx="4" fill="currentColor"/>'),
  lento: svg(
    '<path d="M7 33c0-11 7-18 16-18s16 7 16 18zM39 29c4-1 5-4 4-7-3-1-6 1-6 4M12 33v5M33 33v5M15 26h16M23 15v18"/>',
  ),
  borrar: svg('<path d="M9 13h30M19 13V8h10v5M13 13l2 27h18l2-27M21 21v11M27 21v11"/>'),
  ojo: svg(
    '<path d="M4 24s7-13 20-13 20 13 20 13-7 13-20 13S4 24 4 24z"/><circle cx="24" cy="24" r="6" fill="currentColor"/>',
  ),
  llego: svg('<path d="m8 25 10 10 22-22"/>'),
  espera: svg('<circle cx="24" cy="24" r="17"/><path d="M24 14v11l7 4"/>'),
  todos: svg(
    '<circle cx="24" cy="24" r="4" fill="currentColor"/><path d="M15 33a13 13 0 0 1 0-18M33 15a13 13 0 0 1 0 18M9 39A21 21 0 0 1 9 9M39 9a21 21 0 0 1 0 30"/>',
  ),
  listo: svg('<path d="m8 25 10 10 22-22"/>'),
  bluetooth: svg('<path d="m14 15 20 18-10 9V6l10 9-20 18"/>'),
  internet: svg(
    '<circle cx="24" cy="24" r="18"/><path d="M6 24h36M24 6c6 5 9 11 9 18s-3 13-9 18c-6-5-9-11-9-18s3-13 9-18z"/>',
  ),
  sinInternet: svg(
    '<path d="M12 11A18 18 0 0 0 37 36M18 7a18 18 0 0 1 23 23M6 24h18M34 24h8M6 6l36 36M15 24c0 7 3 13 9 18M24 6c4 3 7 7 8 12"/>',
  ),
  invitar: svg(
    '<circle cx="19" cy="16" r="8"/><path d="M4 42c1-10 7-15 15-15 4 0 8 1 11 4M37 27v14M30 34h14"/>',
  ),
  copiar: svg(
    '<rect x="17" y="17" width="24" height="24" rx="4"/><path d="M31 9a4 4 0 0 0-3-2H11a4 4 0 0 0-4 4v17a4 4 0 0 0 2 3"/>',
  ),
  persona: svg('<circle cx="24" cy="15" r="8"/><path d="M8 42c1-10 7-15 16-15s15 5 16 15"/>'),
};

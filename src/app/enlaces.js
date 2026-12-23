/**
 * De dónde salen los enlaces con otros teléfonos: Bluetooth en Android, un canal
 * entre ventanas del mismo navegador en la laptop y, si hay internet, un relevo.
 */

import { RELE } from './rele.js';

/** @typedef {import('../core/mesh/nodo.js').Enlace} Enlace */

/** @returns {Enlace} */
const vacio = (iniciado) => ({
  iniciado,
  pendiente: 0,
  enviar: () => {},
  cerrar: () => {},
  alRecibir: null,
  alVaciar: null,
  alCerrar: null,
});

/* ---------- Android ---------- */

/** Funciones que la app Android ofrece a esta página. */
const puente = /** @type {any} */ (globalThis).Android;
export const enAndroid = !!puente;

/** Reloj que no retrocede. En Android cuenta también mientras el teléfono duerme. */
export const ahora = enAndroid ? () => Number(puente.reloj()) : () => performance.now();

/** @param {Uint8Array} b */
const aBase64 = (b) => {
  let s = '';
  for (const v of b) s += String.fromCharCode(v);
  return btoa(s);
};
const deBase64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));

/** @param {string} yo @param {Oyente} o */
function porBluetooth(yo, { alConectar, alCambiar, alTic, alPausar }) {
  /** @type {Map<number, Enlace>} */
  const m = new Map();
  /** @type {any} */ (globalThis).RDM = {
    abierto(id, iniciado) {
      const e = vacio(iniciado);
      e.enviar = (trama) => {
        e.pendiente += trama.length;
        puente.enviar(id, aBase64(trama));
      };
      e.cerrar = () => puente.cerrar(id);
      m.set(id, e);
      alConectar(e);
    },
    recibido(id, texto) {
      m.get(id)?.alRecibir?.(deBase64(texto));
    },
    salio(id, bytes) {
      const e = m.get(id);
      if (e) {
        e.pendiente = Math.max(0, e.pendiente - bytes);
        e.alVaciar?.();
      }
    },
    cerrado(id) {
      const e = m.get(id);
      m.delete(id);
      e?.alCerrar?.();
    },
    estado(bluetooth, permisos) {
      alCambiar({ bluetooth, permisos });
    },
    /** La persona apagó la app desde la notificación, o la volvió a abrir. */
    pausa(si) {
      alPausar(si);
    },
    tic() {
      alTic();
    },
  };
  puente.iniciar(yo);
}

/* ---------- entre ventanas ---------- */

/** @param {string} yo @param {(e: Enlace) => void} alConectar */
function porVentanas(yo, alConectar) {
  const canal = new BroadcastChannel('red-de-manos');
  /** @type {Map<string, {e: Enlace, oido: number, sesion: string}>} */
  const m = new Map();
  const mia = crypto.randomUUID();
  /** El laboratorio puede «alejar» los teléfonos. */
  let cerca = true;
  const cerrar = (de) => {
    const x = m.get(de);
    if (x) {
      m.delete(de);
      x.e.alCerrar?.();
    }
  };
  const abrir = (de, sesion) => {
    const e = vacio(yo < de);
    e.enviar = (trama) => {
      e.pendiente += trama.length;
      canal.postMessage({ t: 'trama', de: yo, para: de, trama });
      setTimeout(() => {
        e.pendiente -= trama.length;
        e.alVaciar?.();
      }, 4);
    };
    e.cerrar = () => {
      canal.postMessage({ t: 'adios', de: yo, para: de });
      cerrar(de);
    };
    m.set(de, { e, oido: performance.now(), sesion });
    alConectar(e);
  };
  canal.onmessage = ({ data: d }) => {
    if (d.de === yo || !cerca) return;
    if (d.t === 'aqui') {
      const x = m.get(d.de);
      if (x && x.sesion === d.sesion) {
        x.oido = performance.now();
        return;
      }
      if (x) cerrar(d.de);
      // Se responde de inmediato para que los dos lados abran a la vez.
      canal.postMessage({ t: 'aqui', de: yo, sesion: mia });
      abrir(d.de, d.sesion);
    } else if (d.para === yo && d.t === 'trama') m.get(d.de)?.e.alRecibir?.(d.trama);
    else if (d.para === yo && d.t === 'adios') cerrar(d.de);
  };
  addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.data?.t !== 'cerca') return;
    cerca = !!e.data.si;
    if (!cerca) for (const de of [...m.keys()]) cerrar(de);
  });
  const saludar = () => {
    if (!cerca) return;
    canal.postMessage({ t: 'aqui', de: yo, sesion: mia });
    for (const [de, x] of m) if (performance.now() - x.oido > 6000) cerrar(de);
  };
  saludar();
  setInterval(saludar, 1000);
  addEventListener('pagehide', () => {
    for (const de of m.keys()) canal.postMessage({ t: 'adios', de: yo, para: de });
  });
}

/* ---------- internet ---------- */

/**
 * ¿El servidor de esta página trae relevo? Hay que preguntarlo antes de abrir un
 * WebSocket: Go Live se cae si recibe uno que no espera.
 * @returns {Promise<boolean>}
 */
const servidorConRele = () =>
  fetch(location.href, { method: 'HEAD', cache: 'no-store' }).then(
    (r) => r.headers.get('x-relevo') === 'si',
    () => false,
  );

/**
 * Conexión con el relevo. Si es el de esta misma página y no lo trae (Go Live), usa el de internet.
 * @param {string} url @returns {import('../core/mesh/internet.js').Cable}
 */
export function abrirCable(url) {
  /** @type {WebSocket | null} */
  let w = null;
  let cerrado = false;
  /** @type {import('../core/mesh/internet.js').Cable} */
  const c = {
    enviar: (b) => {
      if (w?.readyState === WebSocket.OPEN) w.send(/** @type {Uint8Array<ArrayBuffer>} */ (b));
    },
    cerrar: () => {
      cerrado = true;
      w?.close();
    },
    alRecibir: null,
    alCerrar: null,
  };
  const abrir = (/** @type {string} */ donde) => {
    w = new WebSocket(donde);
    w.binaryType = 'arraybuffer';
    w.onmessage = ({ data }) => {
      // Un relevo solo habla en binario: lo demás es otro servidor.
      if (data instanceof ArrayBuffer) c.alRecibir?.(new Uint8Array(data));
      else w?.close();
    };
    w.onclose = () => c.alCerrar?.();
  };
  // Se pregunta en cada intento: en el mismo puerto puede haber cambiado el servidor.
  if (new URL(url).host !== location.host) abrir(url);
  else
    void servidorConRele().then((si) => {
      if (cerrado) return;
      if (si) abrir(url);
      else if (RELE) abrir(RELE);
      else c.alCerrar?.();
    });
  return c;
}

/* ---------- todo junto ---------- */

/**
 * @typedef {object} Oyente
 * @property {(e: Enlace) => void} alConectar
 * @property {(e: {bluetooth: boolean, permisos: boolean}) => void} alCambiar
 * @property {() => void} alTic varias veces por segundo; Android lo marca él mismo porque frena los relojes de una página oculta
 * @property {(si: boolean) => void} alPausar
 */

/** @param {string} yo @param {Oyente} o */
export function abrirRed(yo, o) {
  if (enAndroid) porBluetooth(yo, o);
  else {
    porVentanas(yo, o.alConectar);
    o.alCambiar({ bluetooth: true, permisos: true });
    setInterval(o.alTic, 250);
  }
}

/* ---------- avisos del teléfono ---------- */

const PATRON = {
  emergencia: [700, 250, 700, 250, 700, 250, 700, 250, 700],
  mensaje: [250, 150, 250],
  llamada: [900, 600, 900, 600, 900, 600, 900, 600, 900, 600, 900],
};

/**
 * Vibra y, en Android, parpadea la linterna y muestra una notificación si la
 * app no está a la vista. Con null se detiene lo que esté sonando.
 * @param {'emergencia' | 'mensaje' | 'llamada' | null} tipo
 */
export function avisarFuerte(tipo) {
  if (enAndroid) puente.avisar(tipo ?? '', document.hidden);
  else if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(tipo ? PATRON[tipo] : 0);
}
/** Mantiene la pantalla encendida. @param {boolean} si */
export const mantenerDespierta = (si) => {
  if (enAndroid) puente.despierta(si);
};
/** Dice a Android con quién hay enlace, para que no intente conectarse otra vez. @param {string[]} ids */
export const avisarVecinos = (ids) => {
  if (enAndroid) puente.vecinos(ids.join(','));
};
/** Pide encender Bluetooth o dar permisos. */
export const pedirBluetooth = () => {
  if (enAndroid) puente.pedir();
};

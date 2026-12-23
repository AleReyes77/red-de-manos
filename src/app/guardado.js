/** Base de datos del teléfono (IndexedDB). Nada sale de aquí. */

export class Guardado {
  /** @type {IDBDatabase} */
  #db;
  /** @param {IDBDatabase} db */
  constructor(db) {
    this.#db = db;
  }

  /** @param {string} nombre @returns {Promise<Guardado>} */
  static abrir(nombre) {
    return new Promise((ok, mal) => {
      const p = indexedDB.open(nombre, 2);
      p.onupgradeneeded = () => {
        for (const t of ['yo', 'malla', 'mensajes', 'personas'])
          if (!p.result.objectStoreNames.contains(t)) p.result.createObjectStore(t);
      };
      p.onsuccess = () => {
        // Si otra ventana trae una versión más nueva, no se le estorba.
        p.result.onversionchange = () => p.result.close();
        ok(new Guardado(p.result));
      };
      p.onerror = () => mal(p.error);
    });
  }

  /** @template T @param {string} tabla @param {IDBTransactionMode} modo @param {(s: IDBObjectStore) => IDBRequest<T>} f @returns {Promise<T>} */
  #usar(tabla, modo, f) {
    return new Promise((ok, mal) => {
      const t = this.#db.transaction(tabla, modo),
        r = f(t.objectStore(tabla));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => mal(t.error);
    });
  }

  leer(tabla, id) {
    return this.#usar(tabla, 'readonly', (s) => s.get(id));
  }
  todos(tabla) {
    return this.#usar(tabla, 'readonly', (s) => s.getAll());
  }
  poner(tabla, id, valor) {
    return this.#usar(tabla, 'readwrite', (s) => s.put(valor, id));
  }
  quitar(tabla, id) {
    return this.#usar(tabla, 'readwrite', (s) => s.delete(id));
  }
}

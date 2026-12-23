/**
 * Codificador aritmético binario adaptativo.
 *
 * Cada decisión (0/1) usa un contexto que aprende su probabilidad sobre la
 * marcha. Codificador y decodificador hacen exactamente la misma aritmética
 * entera, así que el resultado es idéntico en cualquier teléfono.
 */

const BITS = 15;
const UNO = 1 << BITS;

/** Conjunto de contextos: probabilidad de 0 y cuántas veces se ha usado cada uno. */
export class Contextos {
  /** @param {number} n @param {Uint16Array | null} [inicial] probabilidades aprendidas */
  constructor(n, inicial = null) {
    this.p = new Uint16Array(n);
    this.usos = new Uint8Array(n);
    this.inicial = inicial;
    this.reiniciar();
  }

  reiniciar() {
    if (this.inicial) {
      this.p.set(this.inicial);
      this.usos.fill(6);
    } else {
      this.p.fill(UNO >> 1);
      this.usos.fill(0);
    }
  }

  /** @param {number} c @param {number} bit */
  aprender(c, bit) {
    // Aprende rápido al principio y se estabiliza con el uso.
    const u = this.usos[c],
      paso = u < 2 ? 2 : u < 6 ? 3 : u < 14 ? 4 : 5;
    if (u < 255) this.usos[c] = u + 1;
    if (bit) this.p[c] -= this.p[c] >> paso;
    else this.p[c] += (UNO - this.p[c]) >> paso;
    if (this.p[c] < 64) this.p[c] = 64;
    else if (this.p[c] > UNO - 64) this.p[c] = UNO - 64;
  }
}

export class Codificador {
  #bajo = 0; // hasta 33 bits: cabe en un número de JavaScript
  #rango = 0xffffffff;
  #pendiente = 0;
  #cuantos = 1;
  /** @type {number[]} */
  #bytes = [];

  /** @param {Contextos} ctx @param {number} c @param {number} bit */
  bit(ctx, c, bit) {
    const corte = (this.#rango >>> BITS) * ctx.p[c];
    if (bit) {
      this.#bajo += corte;
      this.#rango -= corte;
    } else this.#rango = corte;
    ctx.aprender(c, bit);
    this.#normalizar();
  }

  /** Bits sin contexto, del más alto al más bajo. */
  directos(valor, n) {
    for (let i = n - 1; i >= 0; i--) {
      this.#rango = this.#rango >>> 1;
      if ((valor >>> i) & 1) this.#bajo += this.#rango;
      this.#normalizar();
    }
  }

  #normalizar() {
    while (this.#rango < 0x1000000) {
      this.#rango = (this.#rango << 8) >>> 0;
      this.#sacar();
    }
  }

  #sacar() {
    if (this.#bajo < 0xff000000 || this.#bajo > 0xffffffff) {
      const acarreo = this.#bajo > 0xffffffff ? 1 : 0;
      let b = this.#pendiente;
      do {
        this.#bytes.push((b + acarreo) & 255);
        b = 255;
      } while (--this.#cuantos);
      this.#pendiente = Math.floor(this.#bajo / 0x1000000) & 255;
    }
    this.#cuantos++;
    this.#bajo = (this.#bajo % 0x1000000) * 256;
  }

  terminar() {
    for (let i = 0; i < 5; i++) this.#sacar();
    // El primer byte siempre es 0 y los ceros finales se sobreentienden.
    let fin = this.#bytes.length;
    while (fin > 1 && this.#bytes[fin - 1] === 0) fin--;
    return Uint8Array.from(this.#bytes.slice(1, fin));
  }
}

export class Decodificador {
  #datos;
  #i = 0;
  #rango = 0xffffffff;
  #codigo = 0;

  /** @param {Uint8Array} datos */
  constructor(datos) {
    this.#datos = datos;
    for (let i = 0; i < 4; i++) this.#codigo = ((this.#codigo << 8) | this.#byte()) >>> 0;
  }

  /** Cuántos bytes se han pedido más allá del final: señal de datos dañados. */
  get deMas() {
    return Math.max(0, this.#i - this.#datos.length);
  }

  #byte() {
    return this.#datos[this.#i++] ?? 0;
  }

  /** @param {Contextos} ctx @param {number} c */
  bit(ctx, c) {
    const corte = (this.#rango >>> BITS) * ctx.p[c];
    let bit = 0;
    if (this.#codigo >= corte) {
      bit = 1;
      this.#codigo = (this.#codigo - corte) >>> 0;
      this.#rango -= corte;
    } else this.#rango = corte;
    ctx.aprender(c, bit);
    this.#normalizar();
    return bit;
  }

  directos(n) {
    let v = 0;
    for (let i = 0; i < n; i++) {
      this.#rango = this.#rango >>> 1;
      let b = 0;
      if (this.#codigo >= this.#rango) {
        this.#codigo = (this.#codigo - this.#rango) >>> 0;
        b = 1;
      }
      v = v * 2 + b;
      this.#normalizar();
    }
    return v;
  }

  #normalizar() {
    while (this.#rango < 0x1000000) {
      this.#rango = (this.#rango << 8) >>> 0;
      this.#codigo = ((this.#codigo << 8) | this.#byte()) >>> 0;
    }
  }
}

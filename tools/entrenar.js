/**
 * Aprende las probabilidades iniciales y la pose típica del códec a partir de
 * grabaciones crudas, y escribe src/core/codec/priors.js.
 *
 *   node tools/entrenar.js cuadros1.json cuadros2.json …
 *
 * Cada archivo es la lista de cuadros que entrega la captura. Solo se guardan
 * estadísticas: ninguna seña ni persona queda dentro del códec.
 *
 * Cambiar este archivo cambia el formato: sube VERSION en codec.js al hacerlo.
 */

import fs from 'node:fs';
import { armarGrabacion } from '../src/core/skeleton.js';
import { N_CONTEXTOS, _N_REF, _contar, _promedio } from '../src/core/codec/codec.js';

const F = (a) => a && Float32Array.from(a);
const TRAMO = 125;

/** @param {string} ruta */
export function leerTramos(ruta, cuadros = TRAMO) {
  const todo = JSON.parse(fs.readFileSync(ruta, 'utf8')).map(
    (q) =>
      q && {
        ...q,
        brazos: F(q.brazos),
        manoI: F(q.manoI),
        manoD: F(q.manoD),
        cabeza: F(q.cabeza),
        cara: F(q.cara),
      },
  );
  const r = [];
  for (let i = 0; i + cuadros <= todo.length; i += cuadros) {
    const g = armarGrabacion(todo.slice(i, i + cuadros));
    if (g && g.n > 40) r.push(g);
  }
  return r;
}

const rutas = process.argv.slice(2);
if (!rutas.length) {
  console.error('Uso: node tools/entrenar.js cuadros.json …');
  process.exit(1);
}
const g = rutas.flatMap((r) => leerTramos(r));

const pose = new Float64Array(_N_REF),
  veces = new Float64Array(_N_REF);
for (const x of g) {
  const { ref } = _promedio(x, 0, x.n);
  ref.forEach((v, i) => {
    if (v !== 0) {
      pose[i] += v;
      veces[i]++;
    }
  });
}
const poseBase = Array.from(pose, (v, i) =>
  veces[i] ? Math.round((v / veces[i]) * 1000) / 1000 : 0,
);

const escribir = (p) =>
  fs.writeFileSync(
    new URL('../src/core/codec/priors.js', import.meta.url),
    `/** Generado por tools/entrenar.js. No editar a mano: cambia el formato de los mensajes. */

/** Probabilidad inicial de 0 en cada contexto (sobre 32768). */
export const probabilidades = ${p ? `Uint16Array.of(\n  ${enLineas(p)},\n)` : '/** @type {Uint16Array | null} */ (null)'};

/** Pose típica: solo se transmite la diferencia con ella. */
export const poseBase = Float32Array.of(
  ${enLineas(poseBase)},
);
`,
  );
const enLineas = (a) =>
  Array.from({ length: Math.ceil(a.length / 20) }, (_, i) =>
    a.slice(i * 20, i * 20 + 20).join(', '),
  ).join(',\n  ');

if (process.env.PASO !== '2') {
  // La pose base influye en las probabilidades de la referencia: primero se
  // escribe la pose y después se cuentan las decisiones con ella puesta.
  escribir(null);
  const { spawnSync } = await import('node:child_process');
  process.exit(
    spawnSync(
      process.execPath,
      [new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), ...rutas],
      { stdio: 'inherit', env: { ...process.env, PASO: '2' } },
    ).status ?? 1,
  );
}

const uno = new Float64Array(N_CONTEXTOS),
  total = new Float64Array(N_CONTEXTOS);
for (const x of g)
  for (const [cal, vivo] of /** @type {[number, boolean][]} */ ([
    [0, false],
    [1, false],
    [2, false],
    [0, true],
    [1, true],
  ])) {
    const c = _contar(x, cal, vivo);
    c.uno.forEach((v, i) => {
      uno[i] += v;
      total[i] += c.total[i];
    });
  }
escribir(
  Array.from(total, (t, i) =>
    Math.max(300, Math.min(32468, Math.round((32768 * (t - uno[i] + 1)) / (t + 2)))),
  ),
);
console.log(
  `${g.length} tramos, ${N_CONTEXTOS} contextos (${total.filter((t) => t > 0).length} usados)`,
);

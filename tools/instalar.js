/** Instala el APK en todos los teléfonos conectados por USB: npm run instalar */

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const APK = ['../dist/red-de-manos.apk', '../android/app/build/outputs/apk/debug/app-debug.apk']
  .map((x) => fileURLToPath(new URL(x, import.meta.url)))
  .find(existsSync);
const sdk = [
  process.env.ANDROID_HOME,
  join(homedir(), 'Android', 'Sdk'),
  join(homedir(), 'AppData', 'Local', 'Android', 'Sdk'),
].filter(Boolean);
const adb =
  sdk
    .flatMap((d) =>
      ['adb.exe', 'adb'].map((n) => join(/** @type {string} */ (d), 'platform-tools', n)),
    )
    .find(existsSync) ?? 'adb';
const correr = (...a) => {
  const r = spawnSync(adb, a, { encoding: 'utf8' });
  return `${r.stdout ?? ''}${r.stderr ?? ''}${r.error?.message ?? ''}`.trim();
};

if (!APK) {
  console.error('No hay APK. Compílalo primero (ver README).');
  process.exit(1);
}
const filas = correr('devices', '-l')
  .split(/\r?\n/)
  .slice(1)
  .filter((l) => /\s(device|unauthorized|offline)\b/.test(l));
if (!filas.length) {
  console.error('No hay teléfonos conectados con depuración USB. Ver docs/telefonos.md');
  process.exit(1);
}

let bien = true;
for (const f of filas) {
  const [serie, estado] = f.split(/\s+/),
    modelo = /model:(\S+)/.exec(f)?.[1]?.replaceAll('_', ' ') ?? serie;
  if (estado !== 'device') {
    console.log(`${modelo}: acepta la depuración USB en la pantalla del teléfono y repite`);
    bien = false;
    continue;
  }
  const r = correr('-s', serie, 'install', '-r', APK),
    ok = /Success/.test(r);
  console.log(
    `${modelo} (Android ${correr('-s', serie, 'shell', 'getprop', 'ro.build.version.release')}): ${ok ? 'instalada' : r}`,
  );
  bien &&= ok;
}
process.exit(bien ? 0 : 1);

/**
 * El relevo por sí solo, para alojarlo: node tools/rele.js
 *
 * No guarda archivos ni registros. Los teléfonos exigen conexión segura, así
 * que delante debe haber algo que ponga TLS (casi todo alojamiento lo trae).
 *
 *   PORT    puerto (8080)
 *   HOST    dirección donde escucha (0.0.0.0)
 *   POR_IP  conexiones por dirección; 0 = sin límite, para usarlo tras un proxy
 */

import { createServer } from 'node:http';
import { atenderRele } from './rele-ws.js';

const PUERTO = Number(process.env.PORT) || 8080,
  SITIO = process.env.HOST || '0.0.0.0',
  POR_IP = Number(process.env.POR_IP ?? 40);

const servidor = createServer((q, r) => {
  const bien = q.url === '/' || q.url === '/salud';
  r.writeHead(bien ? 200 : 404, { 'content-type': 'text/plain; charset=utf-8' });
  r.end(bien ? 'Relevo de Red de Manos\n' : '');
});
atenderRele(servidor, { porIp: Number.isFinite(POR_IP) ? POR_IP : 40 });
servidor.listen(PUERTO, SITIO, () => console.log(`Relevo en ws://${SITIO}:${PUERTO}/rele`));
for (const s of ['SIGTERM', 'SIGINT'])
  process.on(s, () => {
    servidor.close();
    servidor.closeAllConnections();
    process.exit(0);
  });

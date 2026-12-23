# Red de Manos

[English](README.md)

Mensajes y llamadas en lengua de señas **sin internet ni señal de celular**. El teléfono convierte
la seña en movimiento, lo comprime a unos pocos kilobytes y lo pasa de teléfono en teléfono por
Bluetooth. Quien lo recibe ve la seña repetida por un avatar 3D. Si además hay internet, también lo usa
para llegar a quien está lejos.

![El avatar repitiendo tres momentos de una seña](docs/avatar.png)

El video de una seña de 5 segundos pesa cientos de kilobytes. El mismo mensaje en Red de Manos
pesa menos de 10 KB, manos y cara incluidas.

> **Es un prototipo.** No sustituye a los servicios de emergencia. Antes de confiar en él hace
> falta que lo prueben personas sordas, y no se ha validado todavía con la comunidad de Idioma de
> Señas de Nicaragua (ISN), que es para quien se diseñó primero.

## Verlo en la computadora

Abre `index.html` con Go Live, o:

```
npm start
```

No hay que instalar ni compilar nada. El laboratorio tiene tres partes:

1. **Captura.** Un video de ejemplo, tu cámara o un archivo, al lado del avatar y con el peso real
   de cada uno.
2. **Malla.** Doce teléfonos simulados que usan el mismo motor que la app. Se pueden mover y apagar.
3. **La app.** Dos teléfonos dentro de la página que se escriben y se llaman entre sí. Con «Alejar los
   teléfonos» se ve cómo pasan a internet; si se abre con `npm start` o F5, no necesita
   internet de verdad.

## En el teléfono

Android 10 o más nuevo. Los pasos para instalar y probar con dos teléfonos están en
[docs/telefonos.md](docs/telefonos.md).

- **Emergencia:** una seña para todos los teléfonos que alcance la red. Vibra, enciende la linterna
  y se pone primero en la lista.
- **Seña privada:** cifrada; solo la abre su destinatario.
- **Llamada:** en vivo, hasta tres saltos de distancia.
- **Llevar mensajes de otros:** cada teléfono guarda y reenvía, también con la pantalla apagada.
- **Internet, si hay:** llega a personas lejanas a través de un relevo que no puede leer nada. Basta que un
  teléfono del grupo tenga señal. El relevo está en un plan gratuito que se duerme si nadie lo usa y tarda
  cerca de un minuto en despertar: sirve para probar, no para una emergencia. Ver
  [docs/internet.md](docs/internet.md).

## Cómo funciona

```
cámara → puntos del cuerpo → esqueleto → compresión → cifrado y firma → Bluetooth
                                                                            ↓
                 avatar 3D ← esqueleto ← descompresión ← teléfonos intermedios
```

| Medido con señas reales (calidad normal, 5 segundos) |                    |
| ---------------------------------------------------- | ------------------ |
| Puntos sin comprimir                                 | 814 KB             |
| Mensaje completo, promedio                           | 7,3 KB             |
| Mensaje completo, el mayor                           | 8,2 KB             |
| Capa base, que basta para verlo                      | 3,6 KB             |
| Error medio en los dedos                             | 2,5 mm             |
| Llamada en vivo                                      | 0,7 KB por segundo |

Son 12 tramos de un video que no se usó para ajustar el compresor. El error compara lo recibido con
lo que vio la cámara, no con la mano real. La velocidad por Bluetooth depende de los teléfonos y
aún no está medida.

Las decisiones están en [docs/diseno.md](docs/diseno.md).

## Privacidad

- El video se procesa en memoria: no se guarda ni se envía.
- La app solo puede conectarse al relevo, y se puede apagar en el perfil. Si se compila sin dirección de
  relevo, ni siquiera pide permiso de internet.
- El relevo pasa bytes cifrados y no guarda nada. Ve direcciones de internet, horas y tamaños; no ve las
  señas ni quiénes son.
- La librería de captura intenta enviar estadísticas a Google; aquí ese envío está bloqueado.
- Sin cuentas ni número de teléfono. La identidad se crea en el teléfono y no sale de él.
- Los teléfonos intermedios pueden ver quién le escribe a quién, como identificadores, pero no el
  contenido. Las emergencias son públicas a propósito.

## Lo que no hace

- **No traduce.** Transmite lo que la persona seña; por eso sirve con cualquier lengua de señas.
- **No trae señas de ejemplo en ISN.** Inventarlas sería un error: deben grabarlas personas sordas.
- No captura la lengua, y con una sola cámara la profundidad es aproximada.
- No funciona en iPhone.

## Desarrollo

```
npm install        # solo TypeScript, para revisar tipos
npm test
npm run check
```

| Carpeta             | Contenido                                                                                 |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `src/core`          | Esqueleto, compresión, cifrado, malla y relevo. Sin pantalla: corre igual en todas partes |
| `src/capture`       | Cámara y detección, en hilos aparte                                                       |
| `src/avatar`        | Avatar 3D                                                                                 |
| `src/app`           | Pantallas del teléfono                                                                    |
| `src/lab`           | Laboratorio                                                                               |
| `android`           | Bluetooth, servicio en segundo plano y avisos                                             |
| `tools/rele.js`     | Relevo de internet para alojar                                                            |
| `tools/entrenar.js` | Vuelve a ajustar el compresor con más señas                                               |

Para compilar la app hacen falta Java 21 y el SDK de Android 36:

```
cd android
./gradlew assembleDebug
```

## Licencia

Copyright (C) 2026 Alejandro Reyes. Código abierto bajo [AGPL-3.0-or-later](LICENSE): puedes usarlo,
estudiarlo y modificarlo, pero si distribuyes una versión tuya, o la ofreces como servicio, debes
publicar su código con la misma licencia. Las librerías y el modelo incluidos conservan sus propias
licencias, en [CREDITOS.md](CREDITOS.md).

## Créditos

Ver [CREDITOS.md](CREDITOS.md).

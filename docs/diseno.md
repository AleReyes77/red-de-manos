# Red de Manos: diseño

Fecha: 2026-12-22. Estado: aprobado.

## Para qué

Que una persona sorda pueda enviar mensajes y hacer llamadas en lengua de señas cuando no hay
internet ni señal de celular: un huracán, un apagón, una comunidad rural. El video pesa demasiado
para viajar de teléfono en teléfono, y escribir en español no es opción para todas las personas
sordas. Red de Manos envía el **movimiento**, no el video, y el teléfono que recibe lo reproduce
con un avatar 3D.

El primer público es Nicaragua y su Idioma de Señas (ISN).

## Metas

1. Un mensaje de 5 segundos ocupa menos de 10 KB. La cifra que se muestra es siempre la medida.
2. El mensaje llega aunque los teléfonos no estén conectados al mismo tiempo: cada uno guarda y
   reenvía lo que recibe.
3. Llamada en vivo entre teléfonos cercanos (hasta 3 saltos).
4. Todo funciona sin internet. Si lo hay, se aprovecha como un enlace más, cifrado y a través de un
   relevo que no puede leer nada. Las páginas bloquean cualquier otra conexión externa, incluida la
   telemetría de la librería de captura.
5. La interfaz se entiende sin leer.

## Lo que no hace

- **No traduce.** Transmite lo que la persona seña; por eso sirve para cualquier lengua de señas.
- **No trae señas inventadas.** Las frases de emergencia en ISN las graban personas sordas.
- **No es un sistema de rescate.** Es un prototipo hasta que la comunidad sorda lo valide.
- No funciona en iPhone en esta versión.

## Formas de construirlo

| Camino                                                     | A favor                           | En contra                                                                 |
| ---------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------- |
| Solo web                                                   | Rápido de ver                     | Un navegador no puede anunciarse por Bluetooth: la malla nunca sería real |
| Solo Android                                               | Malla real                        | Se tarda más en ver y corregir el avatar                                  |
| **Laboratorio web + Android con el mismo motor** (elegido) | Se ve hoy y funciona en teléfonos | Hay que cuidar que el motor no dependa de la plataforma                   |

## Cómo funciona

```
cámara → puntos (MediaPipe, local) → esqueleto normalizado → códec → paquetes → malla
                                                                              ↓
             avatar 3D ← esqueleto ← decodificador ← mensaje completo ← teléfonos intermedios
```

### Esqueleto

La captura da 543 puntos o más por cuadro. Se conservan los que llevan significado:

- **Brazos:** hombros y codos.
- **Manos:** muñeca y 20 puntos por mano, relativos a la muñeca.
- **Cabeza:** posición y giro.
- **Cara:** 52 puntos de cejas, párpados, mirada, boca, nariz, mejillas y mandíbula, en
  coordenadas de la cabeza. La cara es gramática: distingue, por ejemplo, una pregunta.

Todo se mide en anchos de hombro, con origen entre los hombros, así que no importa la distancia a
la cámara. La posición de la mano respecto a la cara se conserva porque cambia el significado.

### Códec

1. Remuestreo a 20 cuadros por segundo.
2. Pose de referencia al inicio; después solo se codifica la diferencia.
3. Bloques de 16 cuadros (8 en llamadas) con transformada coseno en el tiempo.
4. Cuantización según lo que importa: dedos y cara más finos que codos.
5. Codificador aritmético adaptativo, con probabilidades iniciales aprendidas de señas reales.

Hay dos capas. La **base** (brazos, manos y cara) basta para entender y viaja primero; el
**detalle** afina el movimiento y viaja si hay tiempo.

### Malla

- Cada teléfono se anuncia y busca a otros por Bluetooth LE, y abre canales L2CAP (Android 10+).
- Al encontrarse, dos teléfonos comparan qué mensajes tienen y se pasan lo que falta, por
  fragmentos que se pueden retomar.
- Los mensajes de emergencia van primero y a todo el mundo. Los privados, después.
- Un acuse de recibo viaja de vuelta y borra las copias que ya no hacen falta.
- **La vida del mensaje se mide por su edad acumulada, no por la hora del reloj:** un teléfono que
  se apagó puede tener la hora mal.

### Internet

La malla no distingue de dónde sale un enlace, así que internet entra como uno más
(`src/core/mesh/internet.js`). Entre dos caminos a la misma persona se conserva el que no depende de
internet. El detalle, lo que ve el relevo y cómo alojarlo están en [internet.md](internet.md).

Se descartó la conexión directa entre teléfonos (WebRTC): también necesita un servidor para encontrarse,
en redes móviles suele acabar pasando por otro, y enseña a cada persona la dirección de la otra.

### Avatar

La cara es una malla de 468 puntos con párpados, labios, nariz y mandíbula. Los 52 puntos que viajan la
deforman; el resto acompaña por interpolación, así que el mensaje no pesa más. Si en un momento no se vio la
cara, la cabeza se queda en su sitio **sin gesto**: repetir uno viejo podría cambiar el significado.

### Llamadas

La solicitud de llamada descubre el camino y la respuesta lo confirma. Cada paquete lleva un
bloque que se entiende solo: si se pierde, el avatar sigue con el siguiente. No se reenvía lo
viejo.

### Privacidad

- El video se procesa en memoria y nunca se guarda ni se envía.
- Identidad local, sin cuenta ni número de teléfono.
- Los mensajes privados y las llamadas van cifrados de extremo a extremo (P-256, HKDF,
  AES-256-GCM) y todos van firmados.
- Los teléfonos intermedios ven quién escribe a quién (identificadores), no el contenido.
- La primera vez se confía en la clave recibida; dos personas pueden comparar cuatro símbolos en
  persona para confirmar que son ellas.

### Interfaz

Botón grande de emergencia, personas cercanas como círculos de color con símbolo, mensajes como
avatares en movimiento. Los avisos son visuales y con vibración, nunca solo sonido.

## Decisiones técnicas

- JavaScript en módulos, sin paso de compilación: Go Live y la app cargan los mismos archivos.
- `three` y `@mediapipe/tasks-vision` copiados en `vendor/`; no hay CDN.
- Android en Java con las API del sistema, sin librerías externas: APK pequeño y fácil de revisar.
- Bluetooth detrás de una interfaz de enlace, para poder sumar Wi-Fi Direct o radio LoRa después.

## Límites conocidos

- Una sola cámara calcula mal la profundidad; dedos ocultos detrás de la otra mano se adivinan.
- La lengua no se captura.
- La malla sigue con la pantalla apagada mientras exista su notificación. Si la persona la apaga, o
  el teléfono cierra la app para ahorrar batería, ese teléfono deja de reenviar.
- Bluetooth alcanza unos 10 a 30 metros entre edificios. Lejos de eso, el mensaje avanza solo
  cuando alguien se mueve.

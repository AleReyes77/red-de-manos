# Probar en dos teléfonos

Hacen falta dos teléfonos con Android 10 o más nuevo y el archivo `red-de-manos.apk`.

## Instalar

**Con cable y sin configurar nada.** Conecta el teléfono, elige «Transferir archivos», copia el APK a
la carpeta Descargas y ábrelo desde la app Archivos. Android pedirá permiso para instalar apps de esa
fuente. Play Protect puede avisar que no conoce la app: es normal en una app que no viene de Play Store.

**Con depuración USB**, más cómodo si se va a actualizar varias veces. En el teléfono: Ajustes,
Información del teléfono, tocar siete veces «Número de compilación»; después, Opciones de
desarrollador, «Depuración por USB». Con uno o los dos teléfonos conectados:

```
npm run instalar
```

## Primera vez

1. Elige un dibujo y un color. El nombre es opcional. Toca el visto bueno.
2. Permite «Dispositivos cercanos» y las notificaciones. En Android 10 y 11 pide la ubicación, porque
   esas versiones no dejan buscar por Bluetooth sin ella; la app no la lee.
3. La cámara se pide al grabar la primera seña.

## Qué probar

Pon los dos teléfonos **en modo avión y vuelve a encender solo el Bluetooth**. Así queda claro que nada
pasa por internet.

| Prueba                                          | Qué debe pasar                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| Acercar los teléfonos con la app abierta        | En menos de medio minuto aparece «1» arriba y el dibujo de la otra persona            |
| Grabar una emergencia                           | El otro teléfono vibra, enciende la linterna y muestra la seña                        |
| Tocar a la persona y enviarle una seña          | Aparece un visto bueno al llegar y un ojo cuando la ve                                |
| Apagar la pantalla del que recibe y enviar otra | Llega igual, con notificación                                                         |
| Alejarse unos 50 metros, enviar y volver        | El mensaje llega solo al acercarse                                                    |
| Llamar                                          | Cada quien ve el avatar de la otra persona moverse, con cerca de un segundo de atraso |
| Comparar los cuatro dibujos de seguridad        | Son iguales en los dos teléfonos                                                      |

Conviene anotar: modelo y versión de Android de cada teléfono, cuánto tarda «leyendo el movimiento»
tras grabar, cuánto tarda en llegar una seña y a cuántos metros se pierde el enlace.

## Por internet

Los teléfonos solo usan internet si la app se compiló con la dirección de un relevo
([internet.md](internet.md)). Sin ella no aparece nada de internet en la app. Con ella:

| Prueba                                                   | Qué debe pasar                                           |
| -------------------------------------------------------- | -------------------------------------------------------- |
| Acercar los teléfonos y luego apagar el Bluetooth de uno | En unos segundos el círculo de la persona pasa a celeste |
| Enviar una seña y llamar así                             | Igual que de cerca                                       |
| Volver a encender el Bluetooth                           | El círculo vuelve a amarillo                             |
| «Invitar» en uno y poner los seis dibujos en el otro     | Se unen sin haberse acercado nunca                       |

## Si algo falla

- **No se encuentran.** Revisa que la franja blanca de Bluetooth no aparezca en ninguno. En Android 10
  y 11, la ubicación debe estar encendida. Apagar y encender el Bluetooth de los dos suele bastar.
- **Deja de recibir con la pantalla apagada.** Algunas marcas cierran las apps para ahorrar batería. En
  los ajustes de batería de la app, elige «Sin restricciones».
- **Ver el registro** con depuración USB:

```
adb logcat -s RedDeManos
```

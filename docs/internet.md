# Internet, cuando lo hay

Red de Manos funciona sin internet. Si además hay internet, lo usa para llegar a personas que están
lejos. Es la misma malla con un enlace más: los mensajes, los acuses y las llamadas no cambian.

- **De cerca siempre gana.** Si dos teléfonos se alcanzan por Bluetooth, no usan internet entre ellos.
  Al alejarse pasan a internet y al acercarse vuelven, sin tocar nada.
- **Basta un teléfono con internet.** Los demás del grupo salen por él, de teléfono en teléfono.
- **Se puede apagar** en la pantalla del perfil.

## El relevo

Dos teléfonos con internet casi nunca pueden conectarse directo: sus redes no lo permiten. Hace falta un
punto en medio. Aquí es un **relevo**: junta a dos teléfonos que presentan la misma ficha y pasa bytes
de uno a otro. No tiene cuentas, ni base de datos, ni registros.

1. Dos personas que ya se conocen tienen la clave pública de la otra. Cada una calcula por su cuenta el
   mismo secreto (ECDH), y de él salen una **ficha** de 16 bytes y una **base** que nunca se envía.
2. Las dos presentan la ficha. El relevo ve que coincide y abre un canal.
3. Por el canal intercambian claves de un solo uso. Con ellas y con la base se cifra todo el enlace
   (AES-256-GCM), con un número por trama: alterar, repetir o cambiar el orden corta el enlace.

Dentro de ese cifrado viaja la malla de siempre, donde los mensajes privados y las llamadas ya van
cifrados de extremo a extremo.

| El relevo puede ver                          | El relevo no puede ver              |
| -------------------------------------------- | ----------------------------------- |
| La dirección de internet de cada teléfono    | Las señas, tampoco las emergencias  |
| Qué dos conexiones se juntaron, y a qué hora | Nombres, dibujos ni identificadores |
| Cuántos bytes pasan                          | Las claves                          |

La ficha de una pareja es siempre la misma, así que el relevo podría notar que «las mismas dos
personas» volvieron a hablar, sin saber quiénes son.

## Personas que nunca se han acercado

Una abre «Invitar» y muestra seis dibujos. La otra los pone en su teléfono. El código sirve diez minutos
y para una sola persona. Después de esa vez ya se conocen y no necesitan código.

Son 64 dibujos en 6 lugares (36 bits) y probar cada código es lento a propósito. Quien quiera estar
seguro puede comparar los cuatro símbolos de seguridad en una llamada.

## Probarlo en la computadora

Con F5 en Visual Studio Code o con `npm start`, el servidor local trae su propio relevo. En el
laboratorio, enciende los dos teléfonos y toca **Alejar los teléfonos**. Go Live no trae relevo y usa el
de internet.

## Ponerlo en teléfonos reales

La app de este repositorio usa `wss://red-de-manos-relevo.onrender.com/rele`, alojado en Render. Quien
publique su propia versión debe alojar el suyo. Es Node, sin dependencias:

```
npm run rele
```

| Variable | Para qué                                                                 |
| -------- | ------------------------------------------------------------------------ |
| `PORT`   | Puerto; 8080 si no se indica                                             |
| `HOST`   | Dirección donde escucha; `0.0.0.0` si no se indica                       |
| `POR_IP` | Conexiones por dirección (40). Detrás de un proxy hay que ponerlo en `0` |

Condiciones del alojamiento: conexión segura (`wss://`), WebSocket y **una sola instancia**, porque las
fichas se juntan en memoria.

### En Render, gratis

`render.yaml` ya trae la configuración. Con una cuenta de Render, se abre
[este enlace](https://render.com/deploy?repo=https://github.com/AleReyes77/red-de-manos), se revisa y se
aprueba. Lo que hay que saber del plan gratis:

- Se duerme tras 15 minutos sin nadie conectado y tarda cerca de un minuto en despertar. La app insiste
  hasta que contesta, pero en una emergencia real ese minuto cuenta.
- Render puede reiniciarlo en cualquier momento. Las llamadas por internet se cortan y los teléfonos vuelven
  a conectarse solos.
- Da 750 horas al mes, que se reparten entre todos los servicios gratis de la cuenta.
- Los cambios del relevo no se despliegan solos: hay que pedirlo en Render.

### Conectar la app

Para usar otro relevo:

1. Ponla en `src/app/rele.js`: `export const RELE = 'wss://sitio/rele';`
2. Añade `wss://sitio` a `connect-src` en `app.html` e `index.html`. Una prueba avisa si no coinciden.
3. Vuelve a compilar la app. Gradle añade el permiso de internet solo si esa dirección existe.

## Límites

- Si el relevo se cae, los teléfonos siguen de cerca y lo reintentan cada vez con más calma, hasta una vez
  por minuto.
- Se esperan hasta 32 personas a la vez: primero a quienes se les debe un mensaje y luego a quienes ya se
  les ha escrito.
- Con el Bluetooth apagado, Android puede cerrar la app al ocultarla; por internet se recibe mientras esté
  abierta.
- El gasto de batería y de datos en teléfonos reales no está medido.

# Créditos

El código de Red de Manos es de Alejandro Reyes, bajo [AGPL-3.0-or-later](LICENSE). Lo que sigue es de
terceros y conserva su propia licencia.

## Incluido en este repositorio

| Qué                                                                                                                                     | De quién                                          | Licencia                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------- |
| `vendor/mediapipe` (MediaPipe Tasks Vision 1.5.0) y `models/holistic_landmarker.task`                                                   | Google                                            | [Apache 2.0](vendor/mediapipe/LICENSE), con su [aviso](vendor/mediapipe/NOTICE) |
| `vendor/three` (three.js 0.188)                                                                                                         | autores de three.js                               | [MIT](vendor/three/LICENSE)                                                     |
| `ejemplos/rayos.mp4` y `ejemplos/rayos.sena`: segundos 18 a 24 de «Lightning Safety for the Deaf and Hard of Hearing Community», en ASL | Servicio Meteorológico Nacional de EE. UU. (NOAA) | Dominio público                                                                 |

## Usado para ajustar el compresor

De estos videos de Wikimedia Commons solo quedan estadísticas de movimiento en
`src/core/codec/priors.js`; ninguna imagen ni seña.

| Video                                                                                                                                                    | Licencia     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| [Alphabets - Ghanaian Sign Language](https://commons.wikimedia.org/wiki/File:Alphabets_-_Ghanaian_Sign_Language.webm)                                    | CC0          |
| [WIKITONGUES: Mónica signing Spanish Sign Language](https://commons.wikimedia.org/wiki/File:WIKITONGUES-_M%C3%B3nica_signing_Spanish_Sign_Language.webm) | CC BY-SA 4.0 |

La forma del rostro del avatar (`src/avatar/rostro.js`) es el promedio simétrico de las tres personas que
aparecen en esos dos videos y en el ejemplo del Servicio Meteorológico. No es la cara de ninguna.

# Red de Manos

[Español](README.es.md)

Sign language messages and calls **with no internet and no cell signal**. The phone turns signing
into motion, compresses it to a few kilobytes and hands it from phone to phone over Bluetooth. The
person who receives it sees the signing performed by a 3D avatar. When there is internet, it is used too,
to reach people who are far away.

![The avatar performing three moments of a sign](docs/avatar.png)

Five seconds of signing on video takes hundreds of kilobytes. The same message in Red de Manos
(“Network of Hands”) takes less than 10 KB, hands and face included.

> **This is a prototype.** It does not replace emergency services. Deaf people need to test it
> before anyone relies on it, and it has not yet been validated with the Nicaraguan Sign Language
> (ISN) community it was designed for first.

## See it on a computer

Open `index.html` with Live Server, or run:

```
npm start
```

There is nothing to install or build. The lab has three parts:

1. **Capture.** A sample video, your camera or a file, next to the avatar, with the measured size of
   each.
2. **Mesh.** Twelve simulated phones running the same engine as the app. Drag them or turn them off.
3. **The app.** Two phones inside the page that can message and call each other. “Alejar los teléfonos”
   moves them apart so they switch to the internet; when opened with `npm start` or F5 it
   does not need a real internet connection.

## On a phone

Android 10 or newer. Installation and a two-phone test script are in
[docs/telefonos.md](docs/telefonos.md) (Spanish).

- **Emergency:** one sign for every phone the network can reach. It vibrates, flashes the torch and
  goes to the top of the list.
- **Private sign:** encrypted; only the recipient can open it.
- **Call:** live, up to three hops away.
- **Carrying messages for others:** every phone stores and forwards, even with the screen off.
- **Internet, when available:** reaches distant people through a relay that cannot read anything. One phone
  with a signal is enough for the whole group. The relay runs on a free plan that sleeps when nobody uses it
  and takes about a minute to wake up: fine for testing, not for an emergency. See
  [docs/internet.md](docs/internet.md) (Spanish).

## How it works

```
camera → body landmarks → skeleton → compression → encryption and signature → Bluetooth
                                                                                  ↓
                        3D avatar ← skeleton ← decompression ← phones in between
```

| Measured on real signing (normal quality, 5 seconds) |                   |
| ---------------------------------------------------- | ----------------- |
| Uncompressed landmarks                               | 814 KB            |
| Whole message, average                               | 7.3 KB            |
| Whole message, largest                               | 8.2 KB            |
| Base layer, enough to watch it                       | 3.6 KB            |
| Mean finger error                                    | 2.5 mm            |
| Live call                                            | 0.7 KB per second |

These are 12 clips from a video that was not used to tune the codec. The error compares what arrives
with what the camera saw, not with the real hand. Bluetooth throughput depends on the phones and has
not been measured yet.

Design decisions are in [docs/diseno.md](docs/diseno.md) (Spanish).

## Privacy

- Video is processed in memory. It is never stored or sent.
- The app can only connect to the relay, and that can be turned off in the profile. Built without a relay
  address, it does not even request the internet permission.
- The relay passes encrypted bytes and stores nothing. It sees internet addresses, times and sizes, not the
  signing or who the people are.
- The capture library tries to send usage statistics to Google; that request is blocked here.
- No accounts and no phone number. Your identity is created on the phone and never leaves it.
- Phones in between can see who writes to whom, as identifiers, but not the content. Emergencies are
  public on purpose.

## What it does not do

- **It does not translate.** It carries what the person signs, so it works with any sign language.
- **It ships no ISN samples.** Making them up would be wrong: Deaf people should record them.
- It does not capture the tongue, and depth from a single camera is approximate.
- It does not run on iPhone.

## Development

```
npm install        # TypeScript only, for type checking
npm test
npm run check
```

| Folder              | Contents                                                                     |
| ------------------- | ---------------------------------------------------------------------------- |
| `src/core`          | Skeleton, codec, crypto, mesh and relay. No screen: runs the same everywhere |
| `src/capture`       | Camera and landmark detection, in worker threads                             |
| `src/avatar`        | 3D avatar                                                                    |
| `src/app`           | Phone screens                                                                |
| `src/lab`           | Lab                                                                          |
| `android`           | Bluetooth, background service and alerts                                     |
| `tools/rele.js`     | Internet relay, ready to host                                                |
| `tools/entrenar.js` | Re-tunes the codec with more signing                                         |

Building the app needs Java 21 and Android SDK 36:

```
cd android
./gradlew assembleDebug
```

## License

Copyright (C) 2026 Alejandro Reyes. Open source under [AGPL-3.0-or-later](LICENSE): you may use, study
and modify it, but if you distribute your own version, or offer it as a service, you must publish its
source under the same license. The bundled libraries and model keep their own licenses, listed in
[CREDITOS.md](CREDITOS.md).

## Credits

See [CREDITOS.md](CREDITOS.md).

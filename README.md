# text to midi

Add-on para [LUNA](https://www.uaudio.com/luna) que convierte una progresión escrita en notas MIDI, permite revisarla y ajustar su duración antes de aplicarla.

## Para usarlo

1. Abrí el add-on desde **Add Ons → Windows → text to midi**.
2. Escribí una progresión y elegí cómo interpretarla.
3. Seleccioná una pista MIDI o un clip MIDI, revisá la vista previa y presioná **Apply Notes**.

### Escribir acordes

En **Chord names** se aceptan símbolos ingleses y nombres españoles. Por ejemplo:

```text
C - G - Am - F
do mayor, sol mayor, la menor, fa mayor
```

Separá los acordes con comas, puntos o guiones. Se admiten alteraciones (`C♯m`, `Bb`), acordes disminuidos y bajos indicados con barra (`G#/C`).

### Escribir grados

En **Degrees (Roman numerals)** elegí tónica y modo. La tónica determina las notas raíz; en números romanos, mayúscula significa acorde mayor y minúscula menor. `°` o `dim` indica disminuido y `6` indica primera inversión.

```text
Tonalidad: C minor
v - i - V6 - i - iv - i - V
```

También se pueden escribir los ordinales españoles del primero al séptimo. Sin especificar calidad usan el acorde diatónico de la tonalidad; `cuarto mayor` y `cuarto menor` permiten indicar la calidad explícitamente.

### Controles y destino

- **Octave** fija el registro; **Voicing** conserva la posición fundamental o acerca las voces entre acordes.
- **Velocity** y **Articulation** ajustan la fuerza y duración de las notas.
- **Strum** separa ligeramente los ataques; se puede elegir dirección y cantidad.
- **New MIDI clip at cursor** crea un clip en la posición actual del cursor de LUNA.
- **Append to MIDI clip** agrega la progresión después de la última nota del clip MIDI elegido.
- La vista previa empieza con un compás por acorde. Arrastrá el borde derecho de un acorde para cambiar su duración; los acordes posteriores se desplazan para mantener la progresión seguida.
- **Saved progressions** guarda, carga, renombra y elimina progresiones en este equipo.

## Funcionamiento programático

El add-on está separado en una capa musical pura y una capa de interfaz/SDK:

- [`logic.js`](logic.js) implementa el parseo de nombres de acordes y grados, calidad e inversión, duración, voicing, strum, dinámica, resumen y conversión a eventos MIDI. Sus funciones trabajan con datos simples y no dependen del DOM.
- [`main.js`](main.js) conecta con LUNA usando `Luna.connect()`, sigue la sesión activa, carga pistas y clips MIDI, mantiene la previsualización y aplica las notas al destino elegido.
- [`index.html`](index.html) define la interfaz y carga el bundle local del SDK, `logic.js` y `main.js`.
- [`manifest.json`](manifest.json) declara el Add-on, su icono, la ventana y su comportamiento dentro de LUNA.
- [`tests/add-on.test.js`](tests/add-on.test.js) verifica parser, grados, inversiones, duraciones, notas, destinos y helpers con `Luna.MockEngine`.

Las posiciones se expresan en beats durante la previsualización y se convierten a ticks MIDI con `Luna.TICKS_PER_BEAT` al aplicar. Para crear un clip usa la playlist de la pista y su operación `createNotes`; para anexar escribe con `clip.addNotes()` y extiende el clip si hace falta. El selector de destino limita las pistas a instrumentos/MIDI y los clips a clips MIDI.

## Desarrollo y pruebas

Este checkout usa el SDK hermano por medio de la dependencia `file:..`. Para desarrollar desde el código fuente, cloná este repositorio dentro de una copia de `luna-builder-sdk` como `my-add-on`, construí el SDK y luego ejecutá:

```sh
npm install
npm test
npm run pack
```

`npm test` usa `Luna.MockEngine` y no requiere abrir LUNA. `npm run pack` genera un `.lunaaddon`; para validar cambios en la sesión, abrilo en LUNA y probá la vista previa y ambos modos de aplicación.

## Instalación

Descargá [`text-to-midi.lunaaddon`](https://github.com/fabriziotq/text-to-midi/releases/latest/download/text-to-midi.lunaaddon) y abrilo con LUNA. Para instalar desde el código fuente con el SDK disponible:

```sh
node ../dist/cli.js install my-add-on
```

## Requisitos

- LUNA 3.1.2 o posterior.
- Para compilar, empaquetar o correr pruebas: Node.js, npm y `@uaudio/luna-builder-sdk` 3.1.3 en el checkout hermano.


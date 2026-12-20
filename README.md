# Flashcards Leitner (Anki Web)

Aplicación web estática de repetición espaciada (sistema Leitner) publicada en `chokeco.com`.

## Funcionalidades

- **Mazo por defecto (`anki.txt`)**: al abrir la web carga automáticamente `anki.txt` con tarjetas de chino, pronunciación TTS (`zh-CN`) y modo de edición en línea.
- **Soporte para paquetes Anki (`.apkg`)**: compatible con Anki 2.0 (`.anki2`), 2.1 (`.anki21`) y 23.10+ (`.anki21b` con Zstd), incluyendo imágenes, audios `[sound:...]`, estilos CSS del mazo y filtro por submazos/lecciones.
- **Subida local en el navegador**: puedes subir cualquier `.apkg` o `.txt` con el botón **📤 Subir .apkg / .txt** o arrastrándolo a la ventana. Todo se procesa localmente en tu navegador (no se sube a ningún servidor).
- **Lectura de la carpeta `ankis/`**: en ejecución local detecta automáticamente los archivos `.apkg` dentro de `ankis/`.

## Uso en local con mazos `.apkg`

Los archivos `.apkg` están excluidos en `.gitignore` porque suelen ser pesados (decenas de MB en audios e imágenes). Para practicar con mazos guardados en la carpeta `ankis/`:

1. Coloca tus archivos `.apkg` dentro de la carpeta `ankis/` (opcionalmente puedes registrarlos con un nombre personalizado en `ankis/index.json`).
2. Inicia un servidor HTTP local en la raíz del proyecto:

```bash
python -m http.server 8000
```

3. Abre `http://localhost:8000/` y elige tu mazo en el selector **📂 Mazo**.

> En la versión publicada (`chokeco.com`), los `.apkg` que no estén subidos al repositorio se ocultan automáticamente del selector; para practicar con ellos en la web publicada usa **📤 Subir .apkg / .txt** o arrastra el archivo a la pantalla.

## Formato de `anki.txt`

Cada tarjeta consta de dos columnas separadas por un tabulador (`\t`), con una línea en blanco entre tarjetas:

```text
Hola	你好 (nǐ hǎo)

Adiós	再见 (zàijiàn)
```

## Atajos de teclado

| Tecla | Acción |
| :--- | :--- |
| `Espacio` / `Enter` | Voltear tarjeta |
| `1` | No lo sabía |
| `2` | Dudé |
| `3` | Lo sabía |
| `A` | Reproducir audio de la tarjeta |
| `C` | Revelar notas ocultas (en mazos Anki compatibles) |

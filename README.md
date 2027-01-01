# Flashcards Leitner — Chino, Japonés y Coreano

Aplicación web estática de repetición espaciada (sistema Leitner) publicada en `chokeco.com`.

## Mazos incluidos

| Idioma                 | Archivo        | Pronunciación TTS |
| :--------------------- | :------------- | :---------------- |
| 🇨🇳 Chino (por defecto) | `anki.txt`     | `zh-CN`           |
| 🇯🇵 Japonés             | `japanese.txt` | `ja-JP`           |
| 🇰🇷 Coreano             | `korean.txt`   | `ko-KR`           |

También puedes cargar cualquier archivo `.txt` / `.tsv` propio con **📤 Subir .txt** o arrastrándolo a la ventana.

## Formatos soportados

El parser soporta simultáneamente:

- **Formato `anki.txt` (actual y futuro)**: tarjetas separadas por línea en blanco, `Frente [Tab] Reverso`, etiquetas `##id##`, y `\n` para saltos de línea dentro de una tarjeta.
- **Tags al inicio de cada línea**: puedes agregar uno o varios `#tags` al comienzo de cualquier tarjeta para filtrar por categoría (ej. `#sustantivos hermano mayor	哥哥 (gē gē)` o `#sustantivos #familia hermano mayor	哥哥 (gē gē)`).
- **Formato TSV exportado (una tarjeta por línea)**: campos con o sin comillas dobles (`"..."`), comillas escapadas (`""`) y tabuladores internos dentro de campos entrecomillados.
- **Archivos mixtos**: puedes migrar `japanese.txt` o `korean.txt` progresivamente al formato de `anki.txt` sin romper ninguna tarjeta.

## Funcionalidades

- **Filtro por tags (1 o varios)**: al detectar `#tags` en el mazo aparece la barra de filtros con chips interactivos, modo **Cualquiera (OR)** o **Todos (AND)** y opción **Sin tags**.
- **Progreso independiente por idioma**: tu progreso Leitner se guarda en `localStorage` por mazo para que puedas alternar entre Chino, Japonés y Coreano sin perder avances.
- **Modo claro / oscuro** y paleta de color por idioma.
- **Invertir caras (`⇄`)**: practica Frente → Reverso o Reverso → Frente en cualquier mazo.
- **Editor integrado**: edita el mazo activo en el navegador y descárgalo con su nombre de archivo correspondiente.

## Atajos de teclado

| Tecla               | Acción                                          |
| :------------------ | :---------------------------------------------- |
| `Espacio` / `Enter` | Voltear tarjeta                                 |
| `1` / `2` / `3`     | Calificar (`No lo sabía` / `Dudé` / `Lo sabía`) |
| `A`                 | Escuchar pronunciación                          |
| `I`                 | Invertir frente y reverso                       |

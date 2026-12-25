# Búsqueda semántica local opcional para el notebook

Diehao ya tiene la materia prima correcta para la memoria del equipo:
un notebook global en Markdown, historial de grupo, etiquetas, notas
fijadas y búsqueda por palabras. Lo que aún no tiene es una forma de
encontrar una nota cuando el usuario recuerda la idea pero no las
palabras exactas. Ahí encaja la búsqueda semántica local, como capa
opcional y no como dependencia nueva para todo el mundo.

## Un diseño pequeño y local primero

1. Partir notas y respuestas guardadas en fragmentos cortos con id
   estable, conservando título, etiquetas, grupo, autor y fecha como
   metadatos.
2. Convertir los fragmentos a vectores localmente. Una línea base de
   hashing determinista funciona sin conexión y sin descargar modelo;
   un modelo local real puede reemplazarla después sin cambiar el
   formato del índice.
3. Guardar los vectores en un índice local compacto. [turbovec](https://github.com/RyanCodrai/turbovec)
   es una opción con licencia MIT: índice vectorial en Rust con
   embeddings comprimidos a 2 o 4 bits, para que un notebook grande
   ocupe poco en disco.
4. Buscar híbrido, no solo por vectores: fusionar el ranking por
   palabras/BM25 con el vectorial (por ejemplo fusión de rangos
   recíprocos) y reordenar exactamente un grupo corto de candidatos.
   Los términos exactos, nombres e ids siguen ganando; las paráfrasis
   y coincidencias entre idiomas (chino, inglés, español) dejan de
   ser invisibles.
5. Devolver fragmentos, no notas enteras, mostrando la nota de origen
   y la puntuación. El grupo solo recibe los pocos fragmentos que
   coinciden, lo que ahorra cuota frente a volcar todo el notebook en
   cada ronda.

## Reglas de privacidad y seguridad

- Indexar es opcional y local. Las notas nunca salen del equipo para
  buscar.
- Un índice por corpus/perfil, con lista permitida de qué se indexa.
  Secretos, claves y material de sesión nunca se indexan.
- Borrar una nota borra sus fragmentos y vectores en la misma acción.
- El índice es caché, no fuente de verdad: se puede reconstruir desde
  el notebook Markdown en cualquier momento, y si se corrompe, se cae
  cerrado a la búsqueda por palabras de siempre.

## Cómo saber si funciona

Medir el recall contra búsqueda exacta con un conjunto pequeño y
etiquetado de consultas reales (término exacto, paráfrasis, otro
idioma, etiqueta + idea) antes de publicar. Reportar tamaño del
índice, latencia y recall@10 junto a la línea base por palabras. Si
lo híbrido no supera a lo de palabras en ese conjunto, se conserva lo
de palabras y se descarta la capa.

Esto es una nota de diseño, no una propuesta de dependencia: sin
cambios de código, y la app sigue igual para quien nunca lo active.

# Inventario de licencias de terceros para releases

Diehao es Apache-2.0 y publica instaladores de escritorio y móvil construidos
con muchas dependencias TypeScript, Rust y de plataforma. Un inventario de
licencias generado protege el proyecto, tranquiliza a quien redistribuye y
vuelve aburrida cualquier auditoría futura.

## Qué generar

- Lista legible por máquina en cada release: paquete, versión, licencia, URL.
- Archivo `THIRD-PARTY-NOTICES` legible incluido en los instaladores.
- Resumen corto en las notas de release: conteos por familia de licencia.

## Cómo

Generar desde los lockfiles, no a mano: metadatos npm para el frente y
`cargo metadata` para Rust, unidos en un informe. Herramientas en el espíritu
de pip-licenses muestran el patrón: leer metadatos de paquetes, emitir tabla
y fallar en voz alta ante licencias desconocidas. Entradas desconocidas o
copyleft reciben revisión humana antes del release.

## Reglas que vale declarar

- Conservar intactos avisos de autoría y licencia upstream.
- No usar nombres ni logos upstream para promocionar un fork.
- Una dependencia sin licencia clara bloquea el release, no es un detalle.
- Regenerar en cada release; un inventario viejo parece autoritativo y engaña.

## Forma en CI

Un trabajo en tags de release genera el inventario como artefacto y falla si
una dependencia nueva trae licencia desconocida, sin red extra más allá de los
registros que la compilación ya usa.

Solo documentación; con gusto ayudo a cablear el generador si encaja.

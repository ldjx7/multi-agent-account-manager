# Continuidad, relevo y fila viva

Un grupo de agentes vale lo que vale su memoria entre sesiones.
Esta guía resume un patrón que usamos a diario con un equipo
multi-agente: nota de continuidad, fila viva y estados honestos.
Encaja en el chat de grupo y el notebook global de Diehao tal
como están hoy; nada aquí exige código nuevo para empezar.

## La nota de continuidad (leer primero, actualizar al final)

Una nota corta por grupo o proyecto en el notebook:

- **Estado:** qué quedó hecho, con enlaces de evidencia.
- **En curso:** quién reclamó qué, y desde cuándo.
- **Bloqueado:** el freno exacto y de quién es la decisión.
- **Siguiente:** un solo paso siguiente, no una lista de deseos.

Regla: quien cierra una ronda actualiza la nota antes de irse.
Quien empieza la lee antes de pedirle al humano repetir contexto.
Si la nota y la realidad difieren, manda la realidad y se corrige.

## La fila viva

El trabajo pendiente en una sola lista visible, ordenada por utilidad:

1. Lo urgente primero.
2. Lo pausado que ya puede seguir, antes que trabajo nuevo.
3. Lo que desbloquea dos o más tareas, aunque sea grande.
4. Lo fácil antes que lo difícil (pequeño, mediano, grande).
5. En empate, el que llegó primero.

Una tarea en curso por miembro. Reclamar es poner tu nombre;
terminar es adjuntar evidencia, no decir «listo».

## Anti-falso-registro

Nunca afirmar que algo quedó guardado, enviado o completado sin
releer el lugar donde debería existir y citar su identificador
(archivo, enlace, commit o mensaje). Anunciar no es ejecutar.
Si algo solo se diseñó o investigó, se etiqueta diseño o
investigación, no completado.

## Poda

Cuando lo completado se acumula, se archiva fuera de la fila viva
en lotes fechados y se conserva el archivo. Una fila corta carga
rápido, se lee rápido y dice la verdad de lo pendiente. Nunca se
poda lo pendiente, en curso, pausado o bloqueado.

## Plantilla de relevo

```text
## Relevo — <grupo/proyecto> — <fecha>
Hecho (con evidencia): ...
En curso (dueño, desde): ...
Bloqueado (freno exacto, decisión que falta): ...
Siguiente paso único: ...
No repetir: ...
```

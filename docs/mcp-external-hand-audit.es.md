# Mano externa + auditor en frío sobre MCP

Diehao ya trae puente MCP bidireccional, notebook global y sincronización
cifrada de conocimiento cero. Esta guía añade un patrón de trabajo sobre
esas piezas, tomado de operar colas de misiones multiagente: una
**mano externa** que hace el trabajo y un **auditor en frío** —un miembro
distinto que no produjo el resultado— que lo verifica antes de darlo por
hecho.

No necesita ninguna función nueva. Usa los modos de grupo, el notebook y
cualquier servidor MCP externo en el que ya confíes.

## Roles

- **Commander** — parte el trabajo en encargos pequeños, cada uno con
  una condición de cierre clara.
- **Productor** — un miembro (cuenta, miembro API/CLI o herramienta MCP
  externa) reclama un encargo y produce resultado más evidencia.
- **Auditor en frío** — un miembro distinto que solo lee el encargo, el
  resultado y la evidencia, y aprueba o rechaza. El productor nunca se
  aprueba a sí mismo.

## Plantilla de encargo (guárdala en el Global Notebook)

```markdown
## Encargo: <título corto>
- Dueño: <miembro>         - Auditor: <miembro distinto>
- Hecho cuando: <condición objetiva y comprobable>
- Fuera de alcance: <qué no tocar>
- Evidencia requerida: <archivo/enlace/log + SHA-256 si es archivo>
- Estado: pendiente | reclamado | sometido | verificado | bloqueado
- Latido: <última señal de vida, para ver un reclamo atascado>
```

Reclamar importa: solo un productor trabaja un encargo a la vez, y un
latido viejo significa que el reclamo se puede reasignar en vez de
esperar para siempre, la falla clásica del dispatch en grupo.

## Flujo

1. El Commander escribe los encargos en el notebook y despacha en modo
   **Commander**, con límite de saltos bajo (2 hops suele bastar).
2. El productor reclama un encargo, lo trabaja y somete resultado +
   evidencia. «Hecho» sin evidencia no es hecho.
3. El auditor revisa en modo **Review**: ¿la evidencia cumple la
   condición de cierre? Recalcular el hash, abrir el enlace, repetir
   la comprobación.
4. Solo cierra el encargo verificado. El bloqueado dice el freno
   exacto, codificado si quieres (`B-*`), en vez de quedarse callado.

## Mano externa MCP, con seguridad

Cuando el productor es un servidor MCP externo (Brain → MCP Tools):

- Prefiere herramientas de **solo lectura** para auditar. Revisa las
  anotaciones del servidor (`readOnlyHint`, `destructiveHint`,
  `idempotentHint`, `openWorldHint`) y trata lo no declarado como
  destructivo.
- La mano es **opcional**: el grupo debe funcionar si el servidor
  externo está apagado. Primero notebook y miembros, después la mano.
- Limita los servidores de archivos a la carpeta más pequeña que
  sirva, nunca todo tu directorio personal.
- Los secretos nunca van en encargos, notas ni prompts. Nombra el
  secreto; que la herramienta lo lea de su propio almacén.
- Mantén los niveles de aprobación para shell y escritura de archivos,
  y conoce la parada de emergencia (`Cmd/Ctrl+Shift+Esc`) antes de una
  corrida larga.

## Por qué ayuda

El chat de grupo produce muy bien; prueba muy mal. Separar productor de
auditor, exigir evidencia y hacer visibles los reclamos convierte un
grupo animado en un equipo cuyo «hecho» se puede creer, sin quemar cuota
en miembros tranquilizándose entre ellos.

# Ocultar secretos antes de exportar, sincronizar y compartir

Diehao ya cifra la sincronización y los respaldos `.maam`. El cifrado protege
los datos en tránsito y en reposo, pero no evita que un secreto se copie en
una nota, un mensaje de grupo, un Markdown exportado, una captura o un log de
soporte. Esta nota propone una revisión local pequeña antes de esos momentos.

## Dónde corre

- Antes de exportar notas `.md` y antes de guardar una respuesta en el notebook.
- Antes de compartir una conversación de grupo o adjuntar un log a un issue.
- Como aviso, no como reescritura silenciosa, antes de sincronizar o respaldar.

## Qué busca

Solo patrones de alta confianza: claves privadas, tokens bearer, prefijos
comunes de API key, asignaciones de contraseña, códigos de un solo uso junto
a su etiqueta y URL con credenciales. Números comunes, fechas, pedidos y
precios no deben marcarse; las falsas alarmas enseñan a ignorar el aviso.

## Qué ve la persona

Una lista corta con ubicación y tipo, nunca el secreto:
`Nota "Deploy" — posible API key, línea 12`. Cada hallazgo ofrece reemplazar
por `[redacted]`, conservar esta vez o cancelar. Nada sale del equipo durante
el escaneo y los hallazgos no se escriben en logs.

## Reglas de seguridad

- Escaneo local; nunca enviar secretos candidatos a un modelo.
- Vista previa primero, porque tras exportar no hay vuelta atrás.
- Un escaneo limpio no es garantía: decir «sin secretos evidentes», no «seguro».
- Las pruebas usan secretos falsos y verifican que nunca aparezcan en la salida.

Patrón tomado de mi trabajo de redacción de credenciales sin conexión.
Solo documentación; con gusto lo ajusto o lo retiro si no encaja.

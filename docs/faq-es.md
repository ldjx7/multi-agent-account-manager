# Preguntas frecuentes

## El código del autenticador (TOTP) no se acepta, ¿qué reviso?

El código TOTP es el código temporal de **6 dígitos** que genera tu aplicación autenticadora (por ejemplo, la que escaneó el código QR al activar la verificación en dos pasos). **No es un código SMS**: no llega por mensaje de texto ni hay que esperar a que llegue; se lee directamente en la aplicación autenticadora.

Si el servicio lo rechaza, revisa en este orden:

1. **Hora sincronizada.** TOTP depende de la hora. Activa la hora automática en el teléfono donde está el autenticador y también en el computador o teléfono donde inicias sesión. Una diferencia de más de unos segundos puede hacer que todos los códigos fallen.
2. **Código correcto y vigente.** Escribe los 6 dígitos sin espacios, de la cuenta y el servicio correctos (revisa el nombre del emisor en la aplicación autenticadora). Si el código está a punto de cambiar, espera a que aparezca el siguiente e introduce ese.
3. **No reutilices un código ya usado.** Muchos servicios aceptan cada código una sola vez; espera al siguiente periodo si ya lo introdujiste.
4. **Si cambiaste de teléfono**, el autenticador antiguo puede seguir siendo el válido hasta que transfieras las cuentas o vuelvas a registrar el autenticador en el servicio. Si ya no tienes acceso, usa los códigos de respaldo del servicio o su proceso oficial de recuperación de cuenta.

Nunca compartas el código TOTP, la clave secreta del autenticador ni los códigos de respaldo con nadie, y no los pegues en informes de errores.

## ¿En qué idioma está la aplicación?

La interfaz está disponible en chino simplificado (简体中文) e inglés (English), con español propuesto en un pull request. Se cambia en **Ajustes → Idioma** en escritorio, o en **Yo → Ajustes** en móvil, y el cambio se aplica de inmediato.

## ¿Dónde reporto un problema o pido una función?

- En el repositorio: [issues de GitHub](https://github.com/ldjx7/multi-agent-account-manager/issues).
- En la comunidad: [Telegram](https://t.me/+MvesIGdQFGxiODk9), grupo de QQ **`1134249277`** o [X (`@ldjx_7`)](https://x.com/ldjx_7).

Al reportar, incluye la plataforma y su versión, la versión de la aplicación, los pasos para reproducir el problema y qué esperabas que ocurriera. No incluyas contraseñas, códigos TOTP/SMS, cookies, tokens ni capturas con datos de tu cuenta.

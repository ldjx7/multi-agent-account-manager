# Gestor de cuentas multiagente (Diehao)

[简体中文](README.md) | [English](README.en.md) | **Español**

[![Website](https://img.shields.io/badge/Website-diehao.ldjx7.qzz.io-1556e8?style=flat-square)](https://diehao.ldjx7.qzz.io)
[![X](https://img.shields.io/badge/X-@ldjx__7-000000?style=flat-square&logo=x&logoColor=white)](https://x.com/ldjx_7)
[![Release](https://img.shields.io/github/v/release/ldjx7/multi-agent-account-manager?style=flat-square&label=Release)](https://github.com/ldjx7/multi-agent-account-manager/releases)
[![Platforms](https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Android%20%7C%20iOS-2ea44f?style=flat-square)](#descarga-e-instalación)
[![License](https://img.shields.io/badge/License-Apache--2.0-blue?style=flat-square)](LICENSE)
[![LINUX DO](https://img.shields.io/badge/Community-LINUX%20DO-0064e0?style=flat-square)](https://linux.do/)

> **Sitio web**: [https://diehao.ldjx7.qzz.io](https://diehao.ldjx7.qzz.io) | **X**: [@ldjx_7](https://x.com/ldjx_7) | **Telegram**: [Unirse al grupo](https://t.me/+MvesIGdQFGxiODk9) | **Grupo de QQ**: **`1134249277`**

[Funciones](#servicios-compatibles-y-funciones-principales) · [Guía de uso](#guía-de-uso-principal) · [Uso del computador y MCP](#10-cerebro-integrado-y-uso-del-computador-localremoto) · [Capturas](#capturas-de-pantalla) · [Descarga](#descarga-e-instalación) · [Desarrollo](#desarrollo-local)

## Únete a la comunidad

<p>
  <img src="public/community-qr.jpg" alt="Código QR del grupo de QQ" width="180" />
  <img src="public/community-wechat-qr.jpg" alt="Código QR del grupo de WeChat" width="180" />
</p>

> Informes de errores, solicitudes de funciones y flujos de trabajo con varias cuentas | Grupo de QQ: **`1134249277`** | QR de WeChat arriba | [Telegram](https://t.me/+MvesIGdQFGxiODk9) | [X (`@ldjx_7`)](https://x.com/ldjx_7)

## Patrocinio de tokens

Si Diehao te ahorra tiempo, puedes patrocinar unos cuantos tokens de IA ☕ (gratis y de código abierto, ¡completamente opcional!).

<p>
  <img src="public/sponsor-wechat.jpg" alt="Código QR de WeChat Pay" width="180" />
  <img src="public/sponsor-alipay.jpg" alt="Código QR de Alipay" width="180" />
  <img src="public/sponsor-binance.png" alt="Código QR de Binance Pay" width="180" />
</p>

---

Un espacio de trabajo multiplataforma (macOS / Windows / Android / iOS) para el aislamiento de varias cuentas, la orquestación de grupos multiagente y el uso del computador local/remoto, construido con Tauri 2. Nombre de la aplicación instalada: **叠号** (interfaz en inglés compatible).

## Servicios compatibles y funciones principales

| Servicio | Estado | Aspectos destacados |
| --- | --- | --- |
| **Muse · Meta** | Activado | Sesiones aisladas, protocolo directo nativo Noise/Protobuf (con entrega de contenido multimedia enriquecido), detección de correo electrónico, desglose de cuota y sincronización de cuota extra, vista previa de Space |
| **Hark** | Activado | Sesiones aisladas, mensajería nativa e inicio de sesión PKCE en el navegador del sistema (sin necesidad de copiar cookies), detección de correo electrónico, sincronización de cuota diaria/mensual |
| **Cue · Manus (`cue.im`)** | Activado | RPC nativo + transmisión Socket.IO, inicio de sesión automático con Google OAuth, compatibilidad con varios roles (agentes oficiales en la nube + roles personalizados locales aislados), sincronización de créditos diarios/extra |
| **Xiaodou · Doubao (nativo)** | Activado | Protocolo de transmisión puramente nativo para chats directos y grupales; inicia sesión mediante OTP por SMS, escaneo de QR de la aplicación o cookie, sin cargar la página web |
| **ChatGPT · Dot** | Activado | OAuth PKCE oficial de OpenAI (devolución automática en `localhost:1455`), protocolo nativo `aeon` para chat directo/grupal, sincronización en tiempo real de los límites de 5 h/semanales y de los créditos |
| **Instinct / Grok Bot** | Web aislada | Aislamiento en contenedor integrado y enrutamiento por proxy por cuenta (`app.instinct.com`, `x.com/i/chat`, con compatibilidad para importar cookies) |
| **Cerebro integrado / API externa / CLI / sitios personalizados** | Directo y grupal | Cerebro integrado con visión, uso del computador y herramientas MCP; API compatibles con OpenAI (obtención automática de modelos), agentes CLI locales y aplicaciones web personalizadas aisladas (ChatGPT, Claude, Gemini, etc.) |

- **Diseño de escritorio de tres columnas, orden personalizado e indicadores compactos de cuota**:
  - Paneles de **navegación** y **lista de cuentas** que se pueden contraer de forma independiente, contracción automática al arrastrar para cambiar el tamaño y orden personalizable de la **lista de proveedores** y de la **lista de chats grupales**.
  - **Barras de progreso de cuota y cuentas atrás de restablecimiento** compactas en las filas de las cuentas, con una tarjeta emergente no bloqueante que muestra la cuota completa, la cuota extra y los detalles de los créditos.
  - Acciones integradas en la barra de herramientas: **cambio inteligente** (salta a la cuenta con más cuota restante en la misma plataforma), **ordenar por cuota**, **actualizar cuotas**, **panel**, **+ sitio personalizado** y **directorio de descarga predeterminado** configurable.
- **Cerebro integrado y uso del computador local / remoto**:
  - Configura un modelo principal de **cerebro integrado** (ajustes preestablecidos para Magpie Local, OpenAI, OpenRouter, compatible con Gemini, DeepSeek y Ollama Local; compatibles la visión y la obtención automática de la lista de modelos). Los dispositivos móviles mantienen un cerebro local independiente sin sobrescribir el cerebro de escritorio.
  - El escritorio expone **10 herramientas nativas de uso del computador** (árbol de interfaz de accesibilidad, captura de pantalla, ratón, teclado, portapapeles, lanzador de aplicaciones, lectura/escritura de archivos, ejecución de shell, control del navegador y envío de archivos locales de vuelta al chat), utilizables por **Muse / Hark / Cue, así como por el cerebro integrado**.
  - **Aprobación de seguridad integrada de 3 niveles** (GUI automática + confirmación de shell/escritura de archivos, preguntar siempre o automática con lista de bloqueo de aplicaciones), lista de bloqueo de aplicaciones en primer plano, límite máximo de pasos por ejecución y atajo de parada de emergencia **`Cmd/Ctrl+Shift+Esc`**; compatible con el **control remoto cifrado de extremo a extremo del computador** desde teléfonos o escritorios sincronizados mediante la sincronización en tiempo real autohospedada.
- **Puente MCP bidireccional (servidor MCP local + clientes MCP externos)**:
  - **Servidor MCP local**: expone las herramientas de control de escritorio de Diehao en `127.0.0.1` mediante JSON-RPC 2.0 HTTP autenticado (`/mcp`), con copia de la configuración en un clic para **Claude Code / Codex** (regido por tu política de aprobación de uso del computador).
  - **Clientes MCP externos**: conecta servidores MCP externos **Stdio** o **HTTP (JSON / SSE + token Bearer opcional)** (ajustes preestablecidos para Playwright, sistema de archivos de escritorio y HTTP MCP) con descubrimiento de herramientas en un clic para el cerebro integrado.
- **Aislamiento de contenedores multicuenta a nivel de sistema operativo**: `WKWebsiteDataStore` con UUID separados en macOS e iOS (iOS 17+), `UserDataFolder` de WebView2 aislado en Windows y `MULTI_PROFILE` de WebView aislado en Android.
- **Chat ligero nativo y canales de protocolo directo (todas las plataformas)**:
  - **Muse**: GraphQL + WebSocket cifrado `Noise_XX_25519_AESGCM_SHA256` + canal Protobuf, con alternativa automática a WebView cuando hay restricciones.
  - **Hark**: mensajería nativa `/api/conversations/main`, `/api/sync/poll` y `/api/messages/send`, con descarga de adjuntos y OAuth PKCE + Loopback.
  - **Cue (`cue.im`)**: RPC `UserService` / `SessionService` + transmisión Socket.IO con **barra de roles** superior (**sincronizar agentes** para los agentes en la nube + **+ rol** para personajes locales aislados con historial separado).
  - **Xiaodou / ChatGPT Dot**: canales de protocolo nativo completos (Dot incluye sincronización de cuota en tiempo real con `/backend-api/wham/usage`), con mensajería ligera y cambio a WebView bajo demanda.
  - **Tarjetas de chat ligero (cambio en un clic para Hark / Muse)**: activa el chat ligero nativo desde el icono ⚡ en una fila de cuenta o en **Ajustes de la cuenta** (o cambia en lote todas las cuentas de Hark/Muse en Ajustes) para ahorrar RAM y cambiar al instante entre decenas de cuentas; vuelve a **WebView** en cualquier momento para la verificación interactiva.
- **Extensión complementaria para el navegador Chrome / Edge (escritorio)**:
  - Extensión Chromium integrada (`v0.2.7`) que te permite consultar cualquier cuenta de Diehao directamente desde el panel lateral de Chrome, adjuntar texto de la página/pestañas/capturas de pantalla o ejecutar automatización del navegador en varios pasos (exige aprobación manual antes de acciones de contraseña/pago/eliminación/envío, con una superposición de control en vivo).
  - **Ajustes → Integraciones** incluye **preparar y abrir la carpeta de la extensión** para la instalación mediante arrastrar y soltar, recarga automática en caliente cuando Diehao se actualiza, sondeo silencioso de `/health` y localización completa en inglés / chino.
- **Canales externos de mensajería instantánea: WeChat iLink y bot de QQ (escritorio)**:
  - Conecta **WeChat (vinculación por QR)** o un **bot de QQ (`AppID` / `AppSecret`)** para enviar mensajes de forma remota desde WeChat o QQ a cualquier cuenta directa o chat grupal de Diehao.
  - Compatible con listas de remitentes permitidos (con autorización en un clic desde remitentes recientes) y modos de envío **resumen inteligente** o **todas las respuestas de los miembros**.
- **Bloc de notas global con lectura/escritura por IA (todas las plataformas)**:
  - **Bloc de notas global Markdown** integrado, con sincronización cifrada, compatible con crear, editar, fijar, etiquetas, vista previa Markdown, exportación `.md`, **guardar en el bloc de notas** en un clic en cualquier respuesta de IA e inserción de notas en los chats.
  - El ajuste opcional **permitir que la IA lea/escriba el bloc de notas** permite a los chats directos, los chats grupales y el complemento del navegador buscar, crear o añadir notas; las sobrescrituras completas o eliminaciones de notas requieren confirmación explícita y son compatibles con **deshacer** en un clic.
- **Colaboración grupal multicuenta y contenido multimedia enriquecido (todas las plataformas)**:
  - Mezcla miembros WebView, de protocolo nativo y de API/CLI externa en chats grupales en escritorio (miembros de protocolo nativo + API en iOS/Android), con **vinculación de roles de Cue** y desambiguación `@member(provider)`.
  - Cuatro modos de orquestación: **paralelo**, **revisión**, **relevo A2A** y **despacho del comandante** (un comandante designado divide las tareas, despacha a los miembros en paralelo y sintetiza los resultados en `1–3` rondas), con enrutamiento `@member`, `@provider` y `@all`, además de alternativa según la cuota.
  - **Contenido multimedia enriquecido y vistas previas de archivos**: arrastra/pega/sube imágenes, videos y archivos (`≤ 20MB`) tanto en chats directos como grupales; vista previa en línea de imágenes, videos, audio, código/documentos devueltos por la IA y **renderizado de PDF** de varias páginas, con guardado en Descargas en un clic.
  - Incluye **contexto y habilidades compartidos**, instrucciones del sistema por miembro, **destilar conclusiones**, **nuevo tema** y anulaciones del selector de sitios personalizados.
- **Sincronización cifrada multidispositivo de conocimiento cero (las 4 plataformas)**:
  - Selecciona cuentas específicas para sincronizar/exportar y activa **incluir los ajustes de proxy y de grupos de proxies de la cuenta** (desactivado por defecto); sincroniza cuentas, cookies de inicio de sesión, grupos, **grupos de proxies** y notas del **bloc de notas global**.
  - **Sincronización directa por QR en LAN**: filtra automáticamente los adaptadores TUN/virtuales para detectar la IP física de la LAN con cifrado `AES-256-GCM` (caduca automáticamente después de 3 minutos o 3 descargas; escaneo de QR con la cámara nativa de iOS/Android).
  - **Relevo cifrado opcional de Cloudflare (desactivado por defecto)**: activa el relevo entre redes mediante `https://sync.ldjx7.qzz.io` o autohospeda [`relay-worker/`](relay-worker); la clave única de 256 bits permanece estrictamente en el `#fragment` del QR/URI.
  - **Sincronización en tiempo real autohospedada y WebDAV**: despliega tu propio backend de sincronización de conocimiento cero mediante **Docker** (`ghcr.io/ldjx7/diehao-sync-server:latest`, [`sync-server/`](sync-server)) o **Cloudflare Workers** ([`sync-server-cf/`](sync-server-cf), [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ldjx7/multi-agent-account-manager/tree/main/sync-server-cf)) para la sincronización en tiempo real por WebSocket en milisegundos de grupos, chats directos, notas y contenido multimedia cifrado; también son compatibles la sincronización automática **WebDAV**, el envío 3 segundos después del cambio, la descarga de recuperación en primer plano y los códigos QR de vinculación rápida `maam-cloud-cfg://`.
  - **Archivos de copia de seguridad cifrados `.maam`**: exportación/importación con fusión incremental no destructiva.
- **Controles de actividad, sondeo de cuota y grupos de proxies dinámicos multiplataforma (con sing-box móvil integrado)**:
  - Personaliza los **WebViews máximos en actividad (`2–24`)**, el **tiempo de espera de recuperación en segundo plano por inactividad**, el **intervalo de actividad en segundo plano / sondeo de cuota (`0–120` min)** y **mantener viva solo la cuenta activa por proxy**.
  - Proxies `HTTP / HTTPS / SOCKS5` por cuenta y **grupos de proxies de enrutador en las 4 plataformas** (**sing-box** nativo integrado en escritorio, iOS y Android: suscripciones Clash/Base64, `vmess/vless/ss/trojan/hysteria2/tuic/anytls`, filtro por región, prueba real de latencia del punto final, **interruptor de enrutamiento IPv6**, **omitir TUN del sistema**, **modo rotativo dinámico** con IP fija `{account}` / `{session}` + **rotar IP** en un clic y rotación por conexión `{rand}`), además de **encadenamiento global de preproxy (`Frontline → Exit IP`)** sin activar un proxy del sistema.
- **Interfaz bilingüe, escala de fuente, notificaciones y atajos**:
  - Cambio instantáneo **English / 简体中文**, **zoom de interfaz y fuente (`70%–150%`)** sincronizado sin problemas con los WebViews, notificaciones del sistema + 4 sonidos de alerta integrados o audio personalizado (`≤ 2MB`), cambio con `⌘1~9` / `Ctrl+1~9`, minimización a la bandeja del sistema y actualizaciones dentro de la aplicación verificadas con `SHA-256`.

---

## Guía de uso principal

### 1. Ajustes de la aplicación (escritorio / móvil)

Abre **Ajustes** desde la parte inferior izquierda en escritorio (5 pestañas: **General / IA y sincronización / Notificaciones / Integraciones / Red y depuración**) o **Yo → Ajustes** en móvil:

| Ajuste | Predeterminado / Opciones | Descripción |
| --- | --- | --- |
| **Idioma** | `简体中文` / `English` | Cambia toda la interfaz de inmediato. |
| **Zoom de fuente e interfaz** | `70%–150%` (`80/90/100/110/125%`) | Vista previa en vivo tanto de la interfaz como de los WebViews integrados (`Cmd/Ctrl + +/-/0`, o `Ctrl + Scroll` dentro del WebView); se cancela limpiamente. |
| **Directorio de descarga** (escritorio) | Descargas del sistema | Elige una carpeta local personalizada para los adjuntos del chat y las descargas del WebView, con restablecimiento en un clic. |
| **Cerebro integrado / Uso del computador / MCP** | Botón Cerebro de la barra lateral | Configura el modelo principal del cerebro (con visión), las políticas y la lista de bloqueo del uso del computador local/remoto, el servidor MCP local y los clientes MCP externos. |
| **Minimizar a la bandeja al cerrar** (escritorio) | Activado | Mantiene en funcionamiento el icono de la bandeja y los canales de protocolo/mensajería instantánea en segundo plano al cerrar la ventana. |
| **Aprobar automáticamente las solicitudes de permiso** | Activado | Aprueba automáticamente las llamadas seguras de herramientas de lectura/escritura, bloqueando las acciones destructivas (eliminar/cerrar sesión/pago/cambio de contraseña). |
| **Activar la aceleración de protocolo directo** | Activado | Usa canales nativos para Hark / Muse / Cue / Xiaodou (Dot siempre usa el protocolo nativo), con alternativa automática a WebView. |
| **Permitir que la IA lea/escriba el bloc de notas global** | Activado | Permite a los agentes directos/grupales/del navegador leer, crear y añadir notas; las sobrescrituras completas y eliminaciones requieren confirmación y se pueden deshacer. |
| **Mantener viva solo la cuenta activa por proxy** (escritorio) | Desactivado | Libera los WebViews anteriores en segundo plano del mismo proveedor al cambiar de cuenta cuando comparten una IP (exceptúa los proxies rotativos dinámicos). |
| **WebViews máximos en actividad / recuperación por inactividad** (escritorio) | `10` (`2–24`) / `30 min` | Limita los WebViews simultáneos en segundo plano y recupera las pestañas inactivas después del tiempo de espera (`0` desactiva la recuperación). |
| **Cambio en lote de Muse / Hark** (escritorio) | Acción rápida | Cambia todas las cuentas de Muse / Hark al modo **ligero** o de vuelta a **WebView** en un clic. |
| **Notificaciones y sonido** | Activado + `Crystal` (`85%`) | Alertas ante respuestas de IA directas/grupales con 4 sonidos integrados o `MP3/WAV/M4A/OGG` personalizado (`≤ 2MB`). |
| **Intervalo de actividad / cuota** (escritorio) | `15 min` (`0–120`) | Controla la frecuencia de actualización en segundo plano/sondeo de cuota (`0` = solo manual). |
| **Complemento de Chrome y canales de mensajería instantánea** (escritorio) | Pestaña Integraciones | Configura el puerto/token del puente, localiza la carpeta de la extensión y configura WeChat iLink / bot de QQ. |
| **Atajo global** (escritorio) | `CommandOrControl+Shift+M` | Muestra/oculta la ventana principal desde cualquier lugar. |

<p align="center">
  <img src="docs/screenshots/desktop-v05-settings-general.png" alt="Ajustes de escritorio: idioma, zoom, actividad y protocolo directo" width="49%" />
  <img src="docs/screenshots/desktop-v05-settings-notify.png" alt="Ajustes de escritorio: notificaciones, sonidos, sondeo y atajos" width="49%" />
</p>

### 2. Configuración nativa de ChatGPT Dot y Xiaodou

1. **ChatGPT · Dot**: haz clic en `+ Add` junto a `ChatGPT · Dot` y elige **Official OAuth Login** para autorizar en el navegador de tu sistema (devolución en `localhost:1455`). Los límites de 5 horas/semanales y los créditos se sincronizan automáticamente.
2. **Xiaodou**: haz clic en `+ Add` y conéctate mediante **verificación por SMS**, **escaneo de QR de la aplicación Douyin/Doubao/Xiaodou** o **importación de cookies**.

### 3. Roles múltiples de Cue y vinculación grupal

1. Abre cualquier chat de Cue para ver la **barra de roles**: **sincronizar agentes** obtiene los agentes oficiales en la nube; **+ rol** crea personajes personalizados locales con historial y temas estrictamente aislados.
2. Al configurar un chat grupal, vincula un agente en la nube o personaje personalizado específico a cualquier miembro de Cue.

<p align="center">
  <img src="docs/screenshots/desktop-v05-cue-roles.png" alt="Barra de roles múltiples de Cue" width="84%" />
</p>

### 4. Chat grupal multicuenta y contenido multimedia enriquecido

1. Haz clic en **Multi-AI Group Chat +** en la barra lateral (o **Contacts → My Groups +** en móvil) y selecciona miembros WebView, de protocolo nativo o **API/CLI**.
2. Configura **contexto y habilidades compartidos**, instrucciones de los miembros, **comandante**, **destilar conclusiones** o **nuevo tema** en la barra superior.
3. Elige **paralelo**, **revisión**, **relevo A2A** o **despacho del comandante (1–3 rondas)** debajo del cuadro de entrada. Arrastra/pega imágenes, videos o archivos (`≤ 3` archivos, `≤ 20MB` cada uno); las imágenes, videos, audio, documentos y **PDF** devueltos por la IA se previsualizan directamente en línea con guardado en Descargas.

### 5. Grupos de proxies, suscripciones y encadenamiento de preproxy

1. **Grupo de proxies de enrutador (escritorio / iOS / Android con sing-box integrado)**: abre **Proxy Pools** en la barra lateral → **+ New Pool**. Añade URL de suscripción Clash/Base64 o enlaces de nodos (`vmess/vless/ss/trojan/hysteria2/tuic/anytls`) para el filtrado por región, el **enrutamiento IPv6** y las pruebas reales de latencia del punto final, o añade reglas manuales `HTTP / HTTPS / SOCKS5` con rangos de puertos y plantillas:

   ```text
   http://{account}:TOKEN@127.0.0.1:2260
   socks5://user-session-{session}:pass@us.example.com:1000
   socks5://user-session-{rand}:pass@us.example.com:1000
   http://127.0.0.1:17891-17895
   ```

   - Activa el **modo rotativo dinámico** para pasarelas residenciales rotativas, usa `{session}` para una IP fija por cuenta (con **rotar IP** en un clic en Ajustes de la cuenta) o `{rand}` para la rotación de IP por conexión.
   - Marca **omitir TUN del sistema** para evitar bucles de doble proxy con Clash/Shadowrocket.
2. **Encadenamiento global de preproxy (`Frontline → Exit IP`)**: selecciona un grupo de tránsito de primera línea o un proxy manual en la parte superior de Proxy Pools y luego activa **mediante preproxy global** en las cuentas de destino, para que las IP residenciales de salida se alcancen a través de tu nodo de tránsito sin activar un proxy del sistema.
3. **Compatibilidad con proxies móviles**: tanto iOS como Android integran un motor **sing-box** nativo para grupos de proxies por suscripción y proxies `HTTP / HTTPS / SOCKS5` por cuenta (Android aplica el enrutamiento por proxy de WebView y descargas por cuenta mediante `ProxyController`).

<p align="center">
  <img src="docs/screenshots/desktop-v05-proxy-pool.png" alt="Grupo de proxies de enrutador y encadenamiento global de preproxy" width="84%" />
</p>

### 6. Inicio de sesión con importación de cookies

Para Muse/Meta o servicios donde OAuth integrado está bloqueado, haz clic en **+ Add → Import Cookie (Optional)** y pega cookies Netscape `cookies.txt` o JSON (recomendado: exporta tanto `muse.ai` como `meta.com` mediante *Get cookies.txt LOCALLY* para la detección automática del correo electrónico).

### 7. Sincronización cifrada multidispositivo (escritorio ↔ iOS / Android)

1. Elige **sincronización por QR en LAN** (predeterminada, LAN física detectada automáticamente, `AES-256-GCM`), **relevo de conocimiento cero de Cloudflare** (desactivado por defecto; la clave de 256 bits nunca sale del `#fragment` del QR), **sincronización automática en la nube** (**sincronización en tiempo real autohospedada** mediante `ghcr.io/ldjx7/diehao-sync-server:latest` o Cloudflare Workers [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ldjx7/multi-agent-account-manager/tree/main/sync-server-cf), además de **WebDAV** y QR de vinculación rápida `maam-cloud-cfg://`) o **archivos de copia de seguridad cifrados `.maam`**.
2. Activa opcionalmente **incluir los ajustes de proxy y de grupos de proxies**; sincroniza cuentas, cookies, grupos, grupos de proxies y notas de forma incremental.

### 8. Extensión complementaria para el navegador Chrome / Edge (escritorio)

1. Ve a **Ajustes → Integraciones**, haz clic en **aplicar y activar** para iniciar el puente `127.0.0.1` y generar un token de emparejamiento.
2. Haz clic en **preparar y abrir la carpeta de la extensión** para mostrar `browser-extension` (o extrae `account-manager-browser-extension.zip` de Releases).
3. Abre `chrome://extensions` en Chrome o Edge, activa el **modo de desarrollador** y arrastra la carpeta `browser-extension` a la página (o usa **cargar sin empaquetar**).
4. Abre el panel lateral de la extensión, introduce el **puerto** y el **token de emparejamiento**, y empieza a chatear con tus cuentas de Diehao o a ejecutar tareas de automatización del navegador. Las actualizaciones futuras se recargan automáticamente cuando está inactiva.

### 9. Canales externos de mensajería instantánea y bloc de notas global

1. **Canales externos de mensajería instantánea (escritorio, Ajustes → Integraciones)**: añade **WeChat iLink** (escanea el QR para vincular) o **bot de QQ** (`AppID` + `AppSecret`), elige una cuenta o chat grupal de destino, configura la lista de remitentes permitidos y responde de forma remota desde WeChat/QQ.
2. **Bloc de notas global (barra lateral → Notas)**: gestiona notas Markdown, fija/etiqueta elementos, exporta `.md` o haz clic en **guardar en el bloc de notas** en cualquier mensaje del chat. Las ediciones/eliminaciones de notas por IA requieren confirmación y son compatibles con **deshacer**.

### 10. Cerebro integrado y uso del computador local/remoto

1. **Cerebro integrado (barra lateral → Cerebro / móvil Yo → Cerebro local)**:
   - Configura un modelo principal compatible con OpenAI (ajustes preestablecidos: **Magpie Local / OpenAI / OpenRouter / compatible con Gemini / DeepSeek / Ollama Local**), obtén automáticamente las listas de modelos y activa **visión** para la comprensión de la pantalla.
   - El móvil mantiene su propia configuración de cerebro local sin anular la de escritorio; toca un **agente de escritorio `💻`** en línea en la lista de chats del móvil para controlar tu computador de forma remota.
2. **Uso local del computador (Cerebro → Control del computador)**:
   - Una vez activado **permitir que los asistentes de IA controlen este computador**, **Muse / Hark / Cue, así como el cerebro integrado**, pueden invocar 10 herramientas de escritorio (`desktop_ui_tree`, `desktop_screenshot`, `desktop_mouse`, `desktop_keyboard`, `desktop_clipboard`, `desktop_open`, `desktop_file`, `desktop_shell`, `desktop_browser`, `desktop_send_file`).
   - Elige entre 3 modos de aprobación (**GUI automática + confirmar shell/escritura de archivos**, **confirmar cada paso** o **automático todo con lista de bloqueo de aplicaciones**), configura una lista de bloqueo de aplicaciones en primer plano y pasos máximos (`0` = ilimitado), comprueba los permisos de grabación de pantalla / accesibilidad de macOS y aborta en cualquier momento con **`Cmd/Ctrl+Shift+Esc`**.
3. **Control remoto cifrado del computador**:
   - Inicia sesión en la **sincronización en tiempo real autohospedada** en escritorio y activa **permitir que los dispositivos sincronizados controlen este computador de forma remota** (desactivado por defecto) para emitir tareas, aprobar pasos de alto riesgo y recibir archivos desde tu teléfono u otro escritorio sincronizado con cifrado de extremo a extremo.

### 11. Puente MCP bidireccional (servidor MCP local y herramientas MCP externas)

Gestiona ambas direcciones en escritorio, en **Cerebro → Herramientas MCP**:

1. **Servidor MCP local (para Claude Code / Codex)**:
   - Activa el punto final MCP JSON-RPC 2.0 HTTP `127.0.0.1` (`/mcp`, protocolo `2024-11-05`) con puerto personalizado y autenticación con token Bearer, y haz clic en **copiar configuración de Claude / Codex** para exponer las herramientas de escritorio de Diehao a agentes de código externos según tus reglas de aprobación de uso del computador.
2. **Clientes MCP externos (para el cerebro integrado)**:
   - Conecta servidores MCP **Stdio** o **HTTP (JSON / SSE + token Bearer opcional)** (ajustes preestablecidos para **navegador Playwright**, **sistema de archivos de escritorio** y **HTTP MCP**), prueba y descubre herramientas en un clic, y deja que el cerebro integrado las invoque automáticamente.

---

## Capturas de pantalla

<p align="center">
  <img src="docs/screenshots/desktop-v05-overview.png" alt="Espacio de trabajo principal de escritorio" width="90%" />
</p>

<p align="center">
  <img src="docs/screenshots/desktop-group-chat.png" alt="Chat grupal multiagente" width="49%" />
  <img src="docs/screenshots/desktop-cookie-import.png" alt="Importación de cookies" width="49%" />
</p>

<p align="center">
  <img src="docs/screenshots/android-muse-accounts.png" alt="Cuentas de Muse en Android" width="210" />
  <img src="docs/screenshots/android-hark-accounts.png" alt="Cuentas de Hark en Android" width="210" />
  <img src="docs/screenshots/android-muse-chat.png" alt="Chat aislado en Android" width="210" />
  <img src="docs/screenshots/android-update-modal.png" alt="Actualizador dentro de la aplicación en Android" width="210" />
</p>

---

## Descarga e instalación

Descarga los instaladores desde [GitHub Releases](https://github.com/ldjx7/multi-agent-account-manager/releases):

| Plataforma | Archivo | Requisitos |
| --- | --- | --- |
| macOS | `account-manager-macos-universal.dmg` | Apple Silicon e Intel (macOS 14.0+) |
| Windows | `account-manager-windows-x64-setup.exe` | x64 (Windows 10 / 11) |
| Android | `account-manager-android-universal-release.apk` | ABI universal (Android 7.0+) |
| iOS | `account-manager-ios-unsigned.ipa` | IPA arm64 sin firmar (iOS 17.0+, autofirma) |
| Extensión complementaria para Chrome / Edge | `account-manager-browser-extension.zip` | Cargar sin empaquetar en modo de desarrollador |

> `account-manager-macos-universal.app.tar.gz` es solo para las actualizaciones automáticas dentro de la aplicación en macOS. Para la primera instalación, usa el `.dmg`.

- **macOS**: arrastra `叠号.app` a `/Applications` antes de iniciarla. Como la aplicación no está notarizada por Apple, si macOS informa que está dañada o es de un desarrollador no identificado, ejecuta `xattr -rd com.apple.quarantine /Applications/叠号.app` (o permítela en **Ajustes del sistema → Privacidad y seguridad**).
- **Windows**: haz clic en **Más información → Ejecutar de todas formas** si SmartScreen lo solicita. Requiere Microsoft Edge WebView2 Runtime (integrado en Windows 11).
- **Android**: permite **instalar aplicaciones desconocidas** cuando se solicite; depende de `MULTI_PROFILE` de Android System WebView.
- **iOS**: autofirma con Sideloadly / SideStore / AltStore (renueva cada 7 días para ID de Apple gratuitos) y confía en el perfil del desarrollador en **Ajustes → General → VPN y gestión de dispositivos**.

---

## Desarrollo local

Requisitos: Node.js 22+, Rust 1.85+, Go 1.25+ (para sing-box móvil integrado), Android SDK + NDK 26+ para Android, macOS + Xcode para iOS.

```bash
npm ci
npm run tauri -- dev
npm run tauri -- build
bash scripts/build-ios-ipa.sh
cd relay-worker && npx wrangler deploy
cd sync-server && docker compose up -d
cd sync-server-cf && npx wrangler deploy
```

---

## Créditos y licencia

- [qybaihe/botark](https://github.com/qybaihe/botark): referencia para los patrones de espacio de trabajo directo de protocolo nativo (Muse Noise+Protobuf, Hark y contenido multimedia enriquecido).
- [Resinat/Resin](https://github.com/Resinat/Resin): referencia para el enrutamiento de grupos de proxies con sesión fija `{account}` y el diseño de conmutación por error.
- Publicado como código abierto bajo [Apache-2.0](LICENSE) y activo en la comunidad [LINUX DO](https://linux.do/).
- **Comunidad frente a versiones oficiales**: este repositorio es la edición comunitaria independiente Apache-2.0 y se compila de forma independiente sin dependencias privadas. Las versiones oficiales con el mismo nombre de aplicación pueden incluir extensiones Pro adicionales de código cerrado.

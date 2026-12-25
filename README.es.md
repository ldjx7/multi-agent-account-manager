# Gestor de cuentas multiagente (Diehao)

[简体中文](README.md) | [English](README.en.md) | **Español**

[![Sitio web](https://img.shields.io/badge/Website-diehao.ldjx7.qzz.io-1556e8?style=flat-square)](https://diehao.ldjx7.qzz.io)
[![Guía](https://img.shields.io/badge/Guide-Visual%20Handbook-0ea5e9?style=flat-square)](https://diehao.ldjx7.qzz.io/guide)
[![Versión](https://img.shields.io/github/v/release/ldjx7/multi-agent-account-manager?style=flat-square&label=Release)](https://github.com/ldjx7/multi-agent-account-manager/releases)
[![Plataformas](https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Android%20%7C%20iOS-2ea44f?style=flat-square)](#descarga-e-instalación)
[![X](https://img.shields.io/badge/X-@ldjx__7-000000?style=flat-square&logo=x&logoColor=white)](https://x.com/ldjx_7)
[![Licencia](https://img.shields.io/badge/License-Apache--2.0-blue?style=flat-square)](LICENSE)
[![LINUX DO](https://img.shields.io/badge/Community-LINUX%20DO-0064e0?style=flat-square)](https://linux.do/)

> **Sitio web**: [diehao.ldjx7.qzz.io](https://diehao.ldjx7.qzz.io) | **Guía visual**: [diehao.ldjx7.qzz.io/guide](https://diehao.ldjx7.qzz.io/guide) | **Telegram**: [Unirse](https://t.me/+MvesIGdQFGxiODk9) | **Grupo 3 de QQ**: **`1138663613`**

[Inicio rápido](#inicio-rápido-en-3-minutos) · [Funciones](#funciones-principales) · [Capturas](#capturas-de-pantalla) · [Descarga](#descarga-e-instalación) · [Desarrollo](#desarrollo-local)

<!-- SPONSORS:START -->
## Patrocinadores

> Patrocinio de terceros. Diehao no está afiliado a estos servicios ni responde por ellos.

<table>
  <tr>
    <td align="center" width="410">
      <a href="https://api.diehao.top/r/sp/yund_pro?src=readme" target="_blank" rel="noopener noreferrer"><img src="https://api.diehao.top/sponsors/yund-poster-wide.jpg?v=20261222" alt="YunD.Pro 云巅" width="360" /></a><br />
      <a href="https://api.diehao.top/r/sp/yund_pro?src=readme" target="_blank" rel="noopener noreferrer"><strong>YunD.Pro 云巅</strong></a> <code>precios mayoristas desde 1 yuan</code> · <a href="https://api.diehao.top/r/sp/yund_pro?src=readme" target="_blank" rel="noopener noreferrer">Visitar ↗</a><br /><sub>Importación en un clic de cuentas Muse CK exclusivas para Diehao, recarga de suscripciones de IA, cuentas listas y correo electrónico</sub>
    </td>
    <td align="center" width="410">
      <a href="https://api.diehao.top/r/sp/pepeip?src=readme" target="_blank" rel="noopener noreferrer"><img src="https://api.diehao.top/sponsors/pepeip-poster-wide.jpg?v=20261222e" alt="PepeIP" width="360" /></a><br />
      <a href="https://api.diehao.top/r/sp/pepeip?src=readme" target="_blank" rel="noopener noreferrer"><strong>PepeIP</strong></a> <code>patrocinador</code> · <a href="https://api.diehao.top/r/sp/pepeip?src=readme" target="_blank" rel="noopener noreferrer">Visitar ↗</a><br /><sub>IP residenciales estáticas nativas del extranjero y recursos de servidor para negocios transfronterizos, adecuados para comercio electrónico internacional y entornos de trabajo en otros países</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="410">
      <a href="https://api.diehao.top/r/sp/proxylane?src=readme" target="_blank" rel="noopener noreferrer"><img src="https://api.diehao.top/sponsors/proxylane-readme-en.png?v=20261224" alt="ProxyLane" width="360" /></a><br />
      <a href="https://api.diehao.top/r/sp/proxylane?src=readme" target="_blank" rel="noopener noreferrer"><strong>ProxyLane</strong></a> <code>30 % de descuento</code> · <a href="https://api.diehao.top/r/sp/proxylane?src=readme" target="_blank" rel="noopener noreferrer">Visitar ↗</a><br /><sub>Una IP doméstica estática por cuenta en más de 20 países: dedicada, la misma IP durante todo el período contratado, tráfico ilimitado, HTTP y SOCKS5. También ofrece grupos residenciales en 195 países con sesiones fijas {session} de hasta 72 horas; el 98,7 % de las IP tiene riesgo bajo según Scamalytics. Usa el código DIEHAO30 para obtener un 30 % de descuento, una vez por cuenta.</sub>
    </td>
    <td width="410"></td>
  </tr>
</table>
<!-- SPONSORS:END -->

## Únete a la comunidad

<table>
  <tr>
    <td align="center"><img src="public/community-qr-2.jpg" alt="Código QR del grupo 3 de QQ" width="170" /><br/><sub><b>Grupo 3 de QQ</b><br/><code>1138663613</code></sub></td>
    <td align="center"><img src="public/community-wechat-qr-2.jpg" alt="Código QR del grupo 4 de WeChat" width="170" /><br/><sub><b>Grupo 4 de WeChat</b><br/>Escanea para unirte</sub></td>
    <td align="center"><img src="public/community-qr.jpg" alt="Código QR de QQ del autor" width="170" /><br/><sub><b>QQ del autor</b><br/><code>550964438</code></sub></td>
    <td align="center"><img src="public/community-wechat-qr.jpg" alt="Código QR de WeChat del autor" width="170" /><br/><sub><b>WeChat del autor</b><br/>Contacto personal</sub></td>
  </tr>
</table>

> Informes de errores, solicitudes de funciones y flujos de trabajo | [Telegram](https://t.me/+MvesIGdQFGxiODk9) · [X (`@ldjx_7`)](https://x.com/ldjx_7)

## Patrocina con tokens

Si Diehao te ahorra tiempo, puedes patrocinar unos cuantos tokens de IA ☕. Es gratuito y de código abierto, así que el patrocinio es completamente opcional.

<p>
  <img src="public/sponsor-wechat.jpg" alt="Código QR de WeChat Pay" width="170" />
  <img src="public/sponsor-alipay.jpg" alt="Código QR de Alipay" width="170" />
  <img src="public/sponsor-binance.png" alt="Código QR de Binance Pay" width="170" />
</p>

---

**Diehao** es un espacio de trabajo multiplataforma para gestionar varias cuentas de IA, construido con Tauri 2 para macOS, Windows, Android e iOS. Mantén varias cuentas estrictamente aisladas dentro de una sola aplicación, coordina chats grupales, asigna una IP a cada cuenta y sincroniza todo entre el computador y el celular.

## Inicio rápido en 3 minutos

1. **Instala y abre la aplicación**: descárgala desde [Releases](https://github.com/ldjx7/multi-agent-account-manager/releases). En macOS, arrástrala a `/Applications` y, si el sistema la bloquea, ejecuta `xattr -rd com.apple.quarantine /Applications/叠号.app`; en Windows, haz clic en **Más información → Ejecutar de todas formas**.
2. **Agrega tu primera cuenta**: elige una plataforma a la izquierda y haz clic en **+ Agregar** para iniciar sesión. Si el inicio de sesión con Google está bloqueado, exporta las cookies desde Chrome y pégalas en Diehao.
3. **Explora según lo necesites**: usa **Grupo de proxies** para asignar IP de salida separadas, **Sincronización QR** para conectar el celular o **Chat grupal** para coordinar varias IA.

> Las guías ilustradas paso a paso están en **[diehao.ldjx7.qzz.io/guide](https://diehao.ldjx7.qzz.io/guide)**.

## Plataformas compatibles

| Plataforma | Aspectos destacados |
| --- | --- |
| **Muse · Meta** | Aislamiento nativo, protocolo directo Noise/Protobuf, multimedia enriquecida y sincronización de cuota |
| **Hark** | Aislamiento nativo, protocolo directo, OAuth en el navegador y sincronización de cuota diaria y mensual |
| **Cue · Manus** | Protocolo en tiempo real, varios roles (agentes oficiales en la nube y perfiles locales aislados) y sincronización de créditos |
| **Xiaodou · Doubao** | Protocolo directo mediante código SMS, escaneo QR o cookies |
| **ChatGPT · Dot** | Inicio de sesión oficial con OAuth, protocolo nativo y cuotas de 5 horas, semanales y por créditos |
| **Gemini · Google** | Admite importación de cookies |
| **Sitios personalizados / API / CLI** | Configuraciones listas para ChatGPT, Claude, Gemini, DeepSeek, Kimi y Grok, además de cualquier aplicación web o API compatible con OpenAI |

## Funciones principales

- **Aislamiento de cuentas y cuotas en vivo**: contenedores aislados nativos del sistema operativo (almacenamiento SQLite desde `v0.8+`), seguimiento compacto de cuotas (en escritorio, los detalles aparecen al pasar el cursor durante 2 segundos) y cambio con un clic entre modo ligero y WebView.
- **Chat grupal multi-IA y multimedia**: modos **Paralelo / Revisión / Relevo A2A / Comandante**, cambio automático con `@channel`, subida de video por fragmentos con arrastrar y soltar (500 MB), extracción de texto de PDF, DOCX y XLSX, vista previa de PDF integrada y descarga de videos en todas las plataformas (en el celular se guardan en Fotos).
- **Estudio creativo / Lienzo infinito (Pro)**: conversión de imagen a video con varias referencias, duraciones personalizadas (de más de 30 segundos) y creación de flujos de trabajo en el lienzo impulsada por IA directamente desde chats individuales o grupales.
- **Difusión con un clic (escritorio y celular)**: pestaña dedicada **Difusión** en Ajustes (con acceso directo en la pestaña «Yo» del celular) que oculta los canales sin sesión iniciada y envía al mismo tiempo una instrucción predefinida o personalizada a todas las cuentas con sesión iniciada en los canales elegidos.
- **Grupo de proxies para 4 plataformas (sing-box)**: integrado en macOS, Windows, iOS y Android, con importación de suscripciones, sondas para las plataformas de destino (Muse, Hark y Cue) con RTT de conexión activa, omisión de TUN, rotación de IP con Resin, preproxy de 2 saltos y compatibilidad con Clash Verge.
- **Sincronización cifrada de conocimiento cero**: transferencia única por QR en la red local, relé opcional de Cloudflare, sincronización en tiempo real por WebSocket con Docker o CF Workers, WebDAV e instantáneas `.maam` con sincronización completa de cookies de subdominios de Meta (fusión que solo agrega datos).
- **Servidor MCP local y uso del computador**: servidor MCP integrado en `127.0.0.1` con autenticación Bearer (nunca expone las cookies), que permite a agentes externos enumerar y llamar cuentas y flujos del estudio; incluye 10 herramientas de escritorio, aprobaciones por niveles, interruptor de emergencia `Cmd/Ctrl+Shift+Esc` y control remoto móvil con cifrado de extremo a extremo.
- **Complemento, mensajería y acabado multiplataforma**: extensión lateral de Chrome y Edge con actualización automática, puentes para WeChat iLink y QQ Bot, cuaderno Markdown compartido, tema oscuro e interfaz Liquid Glass en las 4 plataformas, traducción gratuita integrada, alineación de páginas de 16 KB en Android y mensajes de iOS en chino simplificado.

## Capturas de pantalla

<p align="center">
  <img src="docs/screenshots/desktop-v05-overview.png" alt="Vista general en escritorio" width="90%" />
</p>

<p align="center">
  <img src="docs/screenshots/desktop-group-chat.png" alt="Chat grupal multi-IA" width="49%" />
  <img src="docs/screenshots/desktop-v05-proxy-pool.png" alt="Grupo de proxies integrado" width="49%" />
</p>

<p align="center">
  <img src="docs/screenshots/android-muse-accounts.png" alt="Cuentas en el celular" width="210" />
  <img src="docs/screenshots/android-muse-chat.png" alt="Chat aislado en el celular" width="210" />
  <img src="docs/screenshots/desktop-v05-cue-roles.png" alt="Varios roles en Cue" width="380" />
</p>

## Descarga e instalación

Descarga desde [GitHub Releases](https://github.com/ldjx7/multi-agent-account-manager/releases); las actualizaciones en el mismo equipo conservan todas las cuentas:

| Plataforma | Archivo | Notas |
| --- | --- | --- |
| macOS | `account-manager-macos-universal.dmg` | Apple Silicon e Intel (macOS 14+); arrastra la aplicación a `/Applications` y ejecuta `xattr -rd com.apple.quarantine /Applications/叠号.app` si aparece una advertencia |
| Windows | `account-manager-windows-x64-setup.exe` | x64 (Windows 10 / 11); en SmartScreen elige Más información → Ejecutar de todas formas; requiere WebView2 |
| Android | `account-manager-android-universal-release.apk` | Android 7.0+ (alineado a páginas de 16 KB para Android 15/16); permite aplicaciones desconocidas; actualizaciones dentro de la aplicación verificadas con SHA-256 |
| iOS | `account-manager-ios-unsigned.ipa` | IPA sin firmar para iOS 17.0+ (mensajes en chino simplificado); fírmalo por tu cuenta con Sideloadly, SideStore o AltStore |
| Extensión del navegador | `account-manager-browser-extension.zip` | Cárgala sin empaquetar en el modo de desarrollador de Chrome o Edge |

> Servidor de sincronización autohospedado: `ghcr.io/ldjx7/diehao-sync-server:latest` ([`sync-server/`](sync-server)) | [![Desplegar en Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/ldjx7/multi-agent-account-manager/tree/main/sync-server-cf)

## Desarrollo local

Requisitos: Node.js 22+, Rust 1.85+, Go 1.25+ (sing-box móvil), Android SDK/NDK 26+ y macOS con Xcode para iOS.

```bash
npm ci
npm run tauri -- dev
npm run tauri -- build
bash scripts/build-ios-ipa.sh
cd sync-server && docker compose up -d
cd sync-server-cf && npx wrangler deploy
```

## Créditos y licencia

- Referencias: [qybaihe/botark](https://github.com/qybaihe/botark) y [Resinat/Resin](https://github.com/Resinat/Resin).
- Publicado bajo la licencia [Apache-2.0](LICENSE). Activo en [LINUX DO](https://linux.do/). Las versiones incluyen compilaciones oficiales y compilaciones comunitarias de código abierto puro (`account-manager-community-*`); consulta [PRIVACY.md](PRIVACY.md) para conocer las diferencias entre compilaciones, las solicitudes salientes y la verificación SHA-256.

---

*Traducción al español contribuida por [Lucas Mateo Tabares Franco](https://github.com/iglm), desde Colombia, en respuesta a la invitación del mantenedor en el issue #60.*

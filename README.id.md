# Multi-Agent Account Manager (Diehao)

[简体中文](README.md) | [English](README.en.md) | **Bahasa Indonesia**

[![Website](https://img.shields.io/badge/Website-diehao.ldjx7.qzz.io-1556e8?style=flat-square)](https://diehao.ldjx7.qzz.io)
[![Release](https://img.shields.io/github/v/release/ldjx7/multi-agent-account-manager?style=flat-square&label=Release)](https://github.com/ldjx7/multi-agent-account-manager/releases)
[![Platforms](https://img.shields.io/badge/Platforms-macOS%20%7C%20Windows%20%7C%20Android%20%7C%20iOS-2ea44f?style=flat-square)](#unduh--pasang)
[![License](https://img.shields.io/badge/License-Apache--2.0-blue?style=flat-square)](LICENSE)

> **Situs resmi**: [diehao.ldjx7.qzz.io](https://diehao.ldjx7.qzz.io) ｜ **Telegram**: [Gabung grup](https://t.me/+MvesIGdQFGxiODk9)

Diehao adalah pengelola banyak akun AI dalam satu aplikasi: Muse, Hark, Cue, Xiaodou (Doubao), ChatGPT Dot, Gemini, situs AI kustom, serta anggota API/CLI. Setiap akun punya sesi login yang terisolasi, bisa diajak obrolan tunggal maupun obrolan grup multi-AI, dan datanya dapat disinkronkan antarperangkat secara terenkripsi.

## Bahasa Indonesia

Antarmuka aplikasi tersedia dalam **Bahasa Indonesia** selain 简体中文 dan English:

- Jika bahasa sistem perangkatmu Bahasa Indonesia, aplikasi otomatis memakai Bahasa Indonesia saat pertama kali dibuka.
- Kamu bisa menggantinya kapan saja di **Pengaturan → Bahasa**.
- Pesan status, pesan kesalahan, notifikasi, dan teks native Android juga mengikuti bahasa yang dipilih.
- Bahasa tujuan terjemahan bawaan mengikuti bahasa antarmuka, jadi pesan masuk diterjemahkan ke Bahasa Indonesia secara default.

## Fitur utama

- **Banyak akun, sesi terisolasi** — setiap akun punya profil WebView/Cookie sendiri, tidak saling tercampur.
- **Obrolan grup multi-AI** — beberapa akun AI berdiskusi dalam satu ruangan dengan peran dan konteks bersama.
- **Mode ringan** — akun tertentu bisa memakai jalur protokol langsung tanpa WebView, lebih hemat memori dan baterai.
- **Sinkronisasi terenkripsi** — cadangan dan sinkronisasi antarperangkat melalui cloud, WebDAV, GitHub Gist, Cloudflare, atau server mandiri.
- **Grup proksi** — atur proksi per akun agar setiap akun keluar lewat jalur jaringan yang berbeda.
- **Catatan, lampiran, dan alat desktop** — kelola catatan bersama AI, kirim file/gambar, dan (di desktop) kendalikan komputer lewat persetujuanmu.

## Unduh & pasang

Unduh versi terbaru dari halaman [Releases](https://github.com/ldjx7/multi-agent-account-manager/releases).

Untuk Android, pilih APK sesuai arsitektur perangkatmu:

| File APK | Untuk perangkat |
| --- | --- |
| `arm64-v8a` | Hampir semua HP Android modern (64-bit) — pilihan utama |
| `armeabi-v7a` | HP Android lama 32-bit |
| `x86_64` | Emulator / perangkat Intel-AMD 64-bit |
| `x86` | Emulator / perangkat Intel 32-bit lama |
| `universal` | Semua arsitektur dalam satu file (ukuran lebih besar) |

Kalau ragu, unduh yang **universal** — pasti bisa dipasang, hanya ukurannya lebih besar.

### Versi clone

File `account-manager-clone-*` adalah aplikasi yang sama persis, hanya nama dan package-nya berbeda: **Account Manage (Clone)** (`com.ldjx.accountmanager.clone`). Pasang bersamaan dengan versi biasa untuk punya dua aplikasi terpisah, masing-masing dengan akun dan datanya sendiri.

## Mulai cepat

1. Pasang aplikasi, lalu buka **Pengaturan → Bahasa** dan pilih **Bahasa Indonesia** (atau biarkan mengikuti sistem).
2. Tambahkan akun AI pertamamu dari daftar platform, lalu masuk seperti biasa.
3. Buat obrolan grup dan undang beberapa akun untuk berdiskusi, atau mulai obrolan tunggal.
4. Aktifkan sinkronisasi terenkripsi di menu **Sinkronisasi** jika ingin memakai akun yang sama di perangkat lain.

## Pengembangan lokal

```bash
npm ci
npm run tauri dev        # desktop
npm run tauri android dev  # Android (perlu Android SDK + NDK)
```

Build Android rilis memakai R8 (minify + shrink resources) dan menghasilkan APK per ABI serta universal melalui GitHub Actions.

## Lisensi

[Apache License 2.0](LICENSE)

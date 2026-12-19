# 叠号 (Multi-Agent Account Manager) — versi Bahasa Indonesia

> **Catatan:** Ini adalah terjemahan Bahasa Indonesia dari README asli yang berbahasa
> Mandarin. Dokumen sumber yang berlaku adalah
> [`README.md`](README.md) di repo ini dan repo upstream
> [ldjx7/multi-agent-account-manager](https://github.com/ldjx7/multi-agent-account-manager).
> Jika ada perbedaan, ikuti README asli.

[![LINUX DO](https://img.shields.io/badge/Community-LINUX%20DO-0064e0?style=flat-square)](https://linux.do/)

## Gabung grup komunitas AI 叠号

<p>
  <img src="public/community-qr.jpg" alt="Kode QR grup QQ 叠号" width="220" />
  <img src="public/community-wechat-qr.jpg" alt="Kode QR grup WeChat 叠号" width="220" />
</p>

> Laporan masalah · Permintaan adaptasi platform AI baru · Diskusi trik multi-akun |
> Nomor grup QQ **`1134249277`** · Gabung lewat pindai kode WeChat ·
> [Grup Telegram](https://t.me/+MvesIGdQFGxiODk9)

Aplikasi lintas platform (macOS / Windows / Android / iOS) berbasis Tauri 2 untuk
mengisolasi dan berpindah cepat antar banyak akun asisten AI. Setelah diinstal, nama
aplikasinya adalah **叠号**.

## Layanan yang didukung & fitur inti

| Layanan | Status | Keterangan |
| --- | --- | --- |
| **Muse · Meta** | Aktif | Isolasi sesi per akun, kanal protokol native Noise/Protobuf (termasuk balasan media), pengenalan email, detail kuota & sinkronisasi kuota ekstra, pratinjau Space |
| **Hark** | Aktif | Isolasi sesi per akun, kirim-terima protokol native dan login PKCE lewat browser sistem tanpa tempel manual, pengenalan email, sinkronisasi kuota harian/bulanan |
| **Cue (`cue.im`)** | Aktif | Chat pribadi & grup via RPC + Socket.IO streaming, login Google OAuth lewat browser sistem tanpa tempel manual, sinkronisasi kuota harian/ekstra |
| **API eksternal / CLI Agent** | Chat pribadi/grup tersedia | API yang kompatibel OpenAI mendukung chat pribadi & grup di semua platform; CLI lokal mendukung chat pribadi & grup campuran di desktop |

- **Isolasi multi-akun setara native**: macOS & iOS (17+) memakai `WKWebsiteDataStore`
  UUID terpisah, Windows memakai `UserDataFolder` WebView2 terpisah, Android memakai
  WebView `MULTI_PROFILE` terpisah.
- **Chat ringan native & kanal protokol langsung (semua platform)**:
  - **Muse**: dialog & kirim media langsung lewat gateway GraphQL dan WebSocket terenkripsi
    `Noise_XX_25519_AESGCM_SHA256` + Protobuf; otomatis kembali ke WebView jika dibatasi/bermasalah.
  - **Hark**: kirim-terima & ambil lampiran native; login PKCE + Loopback OAuth lewat browser
    sistem dan Cookie langsung ditulis ke subdomain (`.hark.com`), tanpa salin-tempel Cookie.
  - **Cue (`cue.im`)**: chat pribadi & grup, sinkronisasi kuota lewat RPC `UserService` /
    `SessionService` dan Socket.IO; mendukung Google OAuth browser sistem /
    `ASWebAuthenticationSession` dan akses cepat Token / Cookie.
  - **Kartu chat ringan (Hark / Muse, sekali ketuk)**: aktifkan dari ikon ⚡ di baris akun
    atau "Pengaturan akun" — chat langsung, kartu persetujuan otomatis & interaktif,
    tautan Markdown terbuka ke luar, ekspor chat & pencarian teks — sekaligus membebaskan
    memori WebView; sekali ketuk kembali ke mode web untuk operasi halaman yang rumit.
- **Tata letak mobile ala WeChat / QQ (iOS / Android)**: navigasi bawah **"Pesan",
  "Kontak", "Saya"**, menu cepat `+` di kanan atas; "Kontak" memakai grup lipat ala QQ
  (Grup chat saya / Muse / Hark / Cue / anggota API·CLI) + pencarian instan; chat
  pribadi & grup memakai layar penuh, avatar kiri-kanan, dan pemisah waktu 5 menit /
  lintas hari; sinkronisasi, pengaturan, tema, kelola pool proxy & cek update terkumpul
  di halaman **"Saya"**.
- **Kolaborasi grup multi-akun (semua platform)**: desktop bisa mencampur anggota web &
  protokol; mobile (iOS / Android) ikut grup lewat protokol native & OpenAI API.
  Mendukung `@anggota(kanal)` untuk membedakan akun senama lintas kanal, lampiran media
  kanal protokol bisa langsung ditampilkan & diunduh. Tiga mode kolaborasi: **diskusi
  paralel**, **alur review**, dan **estafet A2A**; mendukung `@anggota`, `@kanal`, dan
  `@semua anggota`. Pemilihan akun otomatis per kanal memakai sisa kuota, dengan
  peralihan otomatis saat gagal. Fitur lanjutan: **konteks & skill bersama (Skills)**,
  **peran anggota**, **simpan kesimpulan ronde ini**, **topik baru**, dan **override
  selector adaptor situs**; WebView2 Windows mendukung seret file & pengambilalihan unduhan.
- **Sinkronisasi terenkripsi end-to-end multi-perangkat (4 platform saling terhubung)**:
  - **Transfer langsung LAN via pindai kode**: otomatis melewati TUN / kartu jaringan
    virtual dan memakai IP LAN fisik, enkripsi `AES-256-GCM`, otomatis tutup setelah
    3 menit atau maks. 3 kali diambil; iOS / Android bisa pindai dengan kamera bawaan.
  - **Kanal relay Cloudflare zero-knowledge (opsional, default mati)**: untuk lintas
    jaringan atau saat proxy menyulitkan LAN — default `https://sync.ldjx7.qzz.io`, bisa
    self-host dari [`relay-worker/`](relay-worker). Tiap transfer memakai kunci 256-bit
    sekali pakai yang hanya ada di kode QR / string sinkronisasi; server hanya menyimpan
    ciphertext sementara, tidak bisa mendekripsi, dan langsung menghapusnya setelah
    3 menit atau setelah diambil.
  - **Sinkronisasi cloud WebDAV terenkripsi end-to-end**: mendukung Nutstore, Nextcloud,
    AList / OpenList, NAS, dan layanan WebDAV standar (internet wajib HTTPS, LAN boleh
    HTTP). Data dienkripsi `AES-256-GCM` di perangkat sebelum diunggah; kata sandi
    enkripsi tidak disimpan & tidak diunggah; mendukung tes koneksi dan unduh gabung
    bertahap.
  - **File cadangan terenkripsi `.maam`**: ekspor/impor konfigurasi akun, proxy, zona
    waktu, grup chat, dan Cookie login. Penggabungan bersifat tambah-saja, data lokal
    yang sudah ada tidak dihapus.
- **Login impor Cookie & pengenalan email (semua platform)**: di popup "Tambah akun"
  atau "Pengaturan akun", tempel **array JSON**, **Netscape `cookies.txt`**, atau header
  HTTP `Cookie:` untuk mengimpor akun ke container terisolasi. Cookie diimpor & diverifikasi
  sebelum halaman dibuka sehingga langsung masuk. Email diambil otomatis dari Cookie,
  data halaman, dan Pusat Akun Meta (`accountscenter.meta.com`); jika Cookie tidak
  berisi kredensial `.meta.com` dan email tidak terbaca, akun ditandai "Sudah login" dan
  menampilkan tombol **"Email tidak ditemukan · Ganti nama manual"**.
- **Satu proxy hanya mengaktifkan akun saat ini & kontrol frekuensi (desktop)**:
  di Pengaturan bisa mengaktifkan "Satu proxy hanya mengaktifkan akun saat ini (cegah
  pembatasan multi-akun di IP yang sama)" (default aktif) dan "Interval pemeriksaan
  sesi latar belakang / kuota (menit)" (default 15 menit, 0–120, 0 = manual saja).
  Refresh manual beberapa akun ber-proxy independen dijeda otomatis 1,2 detik.
- **Persetujuan otomatis permintaan izin alat (semua platform)**: aktifkan di Pengaturan
  desktop atau mobile "Saya → Pengaturan aplikasi" — permintaan otorisasi alat di chat
  & grup protokol (termasuk sesi web yang aktif) otomatis diizinkan, dengan pengecualian
  ketat untuk operasi berisiko (hapus, keluar, bayar, ganti kata sandi, dll.).
- **Pemeriksaan status login & pemulihan**: status login dicek aktif & pasif; sesi yang
  kedaluwarsa otomatis dibersihkan; halaman error / dibatasi ditandai "Status bermasalah"
  dengan tombol sekali ketuk **"Hapus sesi & login lagi"**; grup & pemilihan akun otomatis
  melewati akun bermasalah.
- **Pindah akun cepat, tray, proxy & mode gelap**: pintasan `⌘1~9` / `Ctrl+1~9` dan
  `⌘↑`/`⌘↓`/`⌘[`/`⌘]`, pintasan global tampil/sembunyi, perkecil ke system tray saat
  ditutup, mode gelap mengikuti sistem. Tiap akun bisa memakai proxy HTTP CONNECT /
  SOCKS5 sendiri (dengan/tanpa autentikasi) dan **pool proxy router lintas kanal**
  (template sesi sticky `{account}`, rentang port, uji latensi massal, indikator status,
  failover otomatis) di macOS / Windows / iOS; menampilkan sisa masa berlaku Cookie
  autentikasi, salin Cookie akun saat ini sekali ketuk, dan update dalam aplikasi dengan
  verifikasi `SHA-256` dari GitHub Releases.

---

## Cara pakai fitur inti

### 1. Kolaborasi grup multi-akun

1. Desktop: klik **"Grup chat" → "+ Buat grup chat"** di panel kiri (mobile: **"Kontak →
   Grup chat saya +"** atau menu `+` di atas), centang anggota atau tambah model lewat
   **"API/CLI"**.
2. Di toolbar atas, atur **konteks & skill bersama**, edit peran anggota, **simpan
   kesimpulan ronde ini**, mulai **topik baru**, atau atur **adaptor situs**.
3. Di bawah kolom input pilih mode **Paralel / Alur tinjauan / Estafet A2A**, lalu kirim
   pesan dengan `@anggota`, `@kanal`, atau `@semua anggota`.

### 2. Login impor Cookie (solusi Google OAuth yang tidak bisa login di jendela bawaan)

1. **Perbedaan dua cara impor Cookie (Muse · Meta)**:
   - **Hanya impor Cookie `muse.ai`** (mis. salin header `Cookie:` atau ekspor satu domain):
     bisa **login & memakai chat Muse, Space, dan sinkronisasi kuota secara normal**,
     tetapi **email tidak bisa dikenali otomatis** (halaman `muse.ai` tidak mengembalikan
     email dan kredensial `.meta.com` tidak ada; "Akun Meta" di Pengaturan Muse juga
     terlihat belum login). Akun tampil sebagai "Sudah login"; isi nama catatan saat
     membuat, atau klik **"Ganti nama manual"** di bawah kartu.
   - **Impor Cookie `muse.ai` + `meta.com` sekaligus (disarankan)**: selain bisa dipakai
     normal, aplikasi juga **otomatis mengenali & memperbarui email asli dari Pusat Akun
     Meta** (`accountscenter.meta.com`), dan "Akun Meta" tetap terlihat login.
2. **Cara ekspor Cookie multi-domain**: disarankan memakai ekstensi Chrome
   **Get cookies.txt LOCALLY**, klik **Export All Cookies** (atau klik **Copy** di halaman
   `muse.ai` dan `accountscenter.meta.com` lalu gabungkan) untuk mendapat Netscape
   `cookies.txt` atau array JSON, lalu tempel langsung; aplikasi otomatis menyaring dan
   hanya mengimpor domain yang diizinkan (`.muse.ai`, `.meta.com`, dll.).
3. **Lokasi impor**: klik **"+ Tambah"** di kanan atas daftar layanan, tempel di kolom
   **"Impor Cookie (opsional)"**, lalu klik **"Buat dan buka"** untuk langsung masuk;
   bisa juga lewat **"Pengaturan akun"** (ikon edit) → tempel → **"Impor Cookie"**
   untuk menimpa.

### 3. Sinkronisasi terenkripsi multi-perangkat (desktop ↔ iOS / Android)

1. **Transfer langsung LAN via pindai kode (default)**:
   - Pengirim: di desktop klik **"Sinkron"** atau di mobile **"Saya → Sinkronisasi
     terenkripsi multi-perangkat"** → **"Mulai berbagi"** — aplikasi melewati TUN /
     kartu virtual, memilih IP LAN fisik, dan membuat kode QR berisi kata sandi
     (berlaku 3 menit atau maks. 3 kali diambil).
   - Penerima iOS / Android di LAN yang sama: klik **"Pindai untuk sinkronisasi
     langsung"** — pengenalan, unduh, dekripsi & gabung otomatis (setelah itu status
     akun Cue & protokol ringan diverifikasi); desktop juga bisa menempel string
     `maam-sync://...` untuk mengambil.
2. **Kanal relay resmi / Cloudflare (default mati, aktifkan bila perlu)**:
   - Untuk lintas jaringan atau saat proxy menghalangi LAN, centang **"Aktifkan kanal
     relay terenkripsi resmi / Cloudflare"** (default `https://sync.ldjx7.qzz.io`,
     bisa isi alamat Worker self-host).
   - Tiap sinkronisasi membuat kunci 256-bit sekali pakai di perangkat untuk enkripsi
     `AES-256-GCM`; kunci hanya ada di fragmen `#` kode QR / string sinkronisasi dan
     tidak pernah diunggah; server tidak mengumpulkan data pengguna, tidak bisa
     mendekripsi, dan menghapus ciphertext setelah 3 menit atau setelah diambil.
   - Self-host: di direktori `relay-worker/` jalankan `npx wrangler deploy` untuk
     deploy Cloudflare Workers + Durable Objects.
3. **Sinkronisasi cloud WebDAV**:
   - Pindah ke tab **"Sinkronisasi cloud WebDAV"**, isi alamat WebDAV (mis. Nutstore
     disarankan memakai subdirektori `https://dav.jianguoyun.com/dav/diehao/`), nama
     pengguna & kata sandi aplikasi; klik **"Uji koneksi"** dulu untuk memeriksa
     direktori & izin.
   - Masukkan kata sandi enkripsi end-to-end minimal 4 karakter (harus sama di kedua
     perangkat, tidak disimpan di perangkat & tidak diunggah), klik **"Enkripsi dan
     unggah ke WebDAV"** untuk mencadangkan ciphertext, atau di perangkat tujuan klik
     **"Ambil dan gabungkan dari WebDAV"**.
4. **File cadangan terenkripsi `.maam`**: pindah ke tab **"File cadangan terenkripsi"**,
   atur kata sandi, lalu ekspor/impor paket `.maam`. Penggabungan dilakukan bertahap
   per akun, grup chat, dan Agent eksternal — data di perangkat penerima tidak dihapus.

### 4. Pengaturan satu proxy & frekuensi (desktop)

1. Klik **"Pengaturan"** di kiri bawah untuk mengatur **"Satu proxy hanya mengaktifkan
   akun saat ini (cegah pembatasan multi-akun di IP yang sama)"** (default aktif) dan
   **"Interval pemeriksaan sesi latar belakang / kuota (menit)"** (default 15 menit,
   pilihan `5 / 15 / 30 / Manual saja (0)`).
2. Jika beberapa akun Muse memakai proxy yang sama atau jaringan sistem, biarkan aktif
   agar tidak memicu pembatasan IP; jika tiap akun sudah punya proxy keluar sendiri,
   matikan untuk mengembalikan semua sesi latar belakang.
3. Mobile (iOS / Android) hanya membuka satu sesi akun saat ini dan menutupnya saat
   kembali — tidak ada sesi latar belakang & polling berkala, jadi tidak perlu diatur.

### 5. Proxy per akun (pool proxy / Resin / Clash Verge)

#### Cara 1: "Pool proxy router" bawaan (disarankan, binding banyak-ke-banyak & sticky)

1. Di atas daftar layanan, klik **"Pool proxy" → "+ Pool baru"**, isi daftar node
   (satu baris satu node, rentang port, dan template sesi sticky `{account}`):

   ```text
   http://{account}:TOKEN@127.0.0.1:2260
   http://127.0.0.1:17891-17895
   socks5://user:pass@1.2.3.4:1080
   ```

2. Klik **"Uji semua"** untuk menguji latensi massal, centang akun yang akan ditautkan
   (bisa otomatis menerapkan zona waktu default), lalu simpan.
3. 叠号 memprioritaskan node keluar tetap per akun (sticky routing) dan otomatis
   failover saat node bermasalah; ikon kartu akun menunjukkan proxy online/offline/
   belum diatur. Bersama gateway pool proxy [Resin](https://github.com/Resinat/Resin)
   format `http://{account}:TOKEN@host:port` membuatmu tidak perlu lagi memelihara
   skrip strategi multi-port manual.

#### Cara 2: Satu akun memakai multi-port Clash Verge (Windows / macOS)

1. **Tambah skrip ekstensi global**: buka **Clash Verge** → halaman **"Langganan"** →
   **"Skrip ekstensi global"**, klik kanan → **"Edit file"**, lalu tulis skrip yang
   membuat grup `Akun1 keluar` … `AkunN keluar` dan listener `acc1` … `accN`
   (lihat README asli untuk contoh skrip lengkapnya).
2. **Pilih node per grup keluar**: setelah skrip disimpan & diaktifkan, di halaman
   **"Proxy"** Clash Verge akan muncul grup `Akun1 keluar` dst. — pilih node berbeda
   untuk tiap grup.
3. **Tautkan port di 叠号**: buka **"Pengaturan akun"** akun terkait, isi
   **"Proxy HTTP CONNECT"** dengan alamat proxy lokal yang sesuai (mis.
   `http://127.0.0.1:17891` s.d. `http://127.0.0.1:17895`, tiap port = satu node
   keluar), klik **"Uji koneksi"** sampai berhasil; bisa juga dipadukan dengan
   **"Zona waktu kustom"** di bawahnya.

> **Catatan platform**: Android tidak mendukung proxy per akun karena batasan sistem;
> macOS / iOS yang memakai Shadowrocket tidak bisa membagi aliran per port — pakai
> klien Clash yang mendukung multi-`listeners` dengan logika yang sama.

---

## Unduh & instalasi

Unduh paket instalasi sesuai platform di
[GitHub Releases](https://github.com/ldjx7/multi-agent-account-manager/releases)
(untuk fork ini, pakai halaman Releases fork tersebut).

### Catatan instalasi Windows

1. **Blokir SmartScreen ("Windows melindungi PC Anda")**: paket belum ditandatangani
   sertifikat kode EV/OV berbayar, jadi saat pertama menjalankan
   `account-manager-windows-x64-setup.exe`, Microsoft Defender SmartScreen bisa
   memunculkan peringatan. Klik **"Info selengkapnya"** lalu **"Tetap jalankan"**.
2. **False positive antivirus & verifikasi**: jika antivirus memblokir, cocokkan hash
   `platforms.windows.sha256` di `latest.json` pada halaman Release dengan hash file
   lokal sebelum mengizinkan:

   ```powershell
   Get-FileHash .\account-manager-windows-x64-setup.exe -Algorithm SHA256
   ```

3. **Dependensi WebView2**: membutuhkan Microsoft Edge WebView2 Runtime. Windows 11
   sudah membawanya; Windows 10 versi ringkas/lama yang terbuka kosong atau gagal
   jalan harus menginstal "Evergreen Standalone Installer (x64)" dari
   [halaman unduh WebView2 resmi Microsoft](https://developer.microsoft.com/microsoft-edge/webview2/).
4. **Izin instalasi & data tersimpan**: instalasi ke direktori yang dilindungi sistem
   memerlukan persetujuan UAC. Konfigurasi akun & data WebView2 tiap akun tersimpan di
   `%APPDATA%\com.ldjx.accountmanager\`; instalasi menimpa atau update dalam aplikasi
   tidak menghapus status login yang sudah ada.

### Catatan instalasi Android

1. **Izinkan instalasi dari sumber tak dikenal**: saat pertama memasang `.apk` dan
   memakai update dalam aplikasi, sistem meminta izin "Izinkan instalasi aplikasi
   tidak dikenal" — beri izin lalu kembali ke installer.
2. **Persyaratan WebView**: isolasi multi-akun memakai kemampuan `MULTI_PROFILE` pada
   Android System WebView; jika muncul peringatan tidak didukung, perbarui Android
   System WebView (atau Chrome) lewat toko aplikasi / pembaruan sistem.
3. **Konsistensi tanda tangan**: semua APK Release memakai kunci rilis tetap yang sama,
   jadi bisa langsung menimpa & upgrade sambil mempertahankan semua status login.

### Catatan instalasi iOS

1. **Instalasi self-sign**: `account-manager-ios-unsigned.ipa` adalah build tanpa tanda
   tangan — pakai **Sideloadly / SideStore / AltStore** dengan Apple ID pribadi untuk
   memasangnya ke iPhone (butuh iOS 17.0+).
2. **Percayai sertifikat saat pertama dibuka**: jika muncul "Developer tidak tepercaya",
   buka **"Pengaturan → Umum → VPN & Manajemen Perangkat"** dan percayai sertifikat
   developer tersebut (iOS 16+ yang meminta mode developer: buka **"Pengaturan →
   Privasi & Keamanan → Mode Developer"**, aktifkan, lalu restart).
3. **Perpanjangan 7 hari & data tersimpan**: tanda tangan Apple ID pribadi gratis berlaku
   7 hari; sebelum kedaluwarsa, tanda tangani ulang di tempat dengan alat & akun yang
   sama untuk mempertahankan akun & status login (SideStore juga bisa memperpanjang
   lewat nirkabel).
4. **Izin**: untuk sinkronisasi pindai kode langsung, beri izin **"Kamera"** dan
   **"Jaringan lokal"** saat diminta sistem.

---

## Update dalam aplikasi & rilis

- **Cek update di klien**: desktop klik tombol "Update" di kiri bawah; mobile di
  **"Saya → Periksa update"**. Bisa unduh & instal sekali ketuk dengan verifikasi
  (iOS diarahkan ke halaman rilis untuk mengunduh IPA terbaru); aplikasi juga mengecek
  diam-diam sekali saat startup dan menampilkan titik merah pengingat.
- **Merilis versi baru (maintainer)**:
  1. Perbarui nomor versi di `package.json`, `package-lock.json`,
     `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, dan `src-tauri/tauri.conf.json`.
  2. Commit, push tag `v*` (GitHub Actions otomatis membangun paket keempat platform,
     membuat `latest.json`, dan membuat Release):

     ```bash
     git tag v0.3.0
     git push origin v0.3.0
     ```

---

## Pengembangan lokal

Persyaratan: Node.js 22+, Rust 1.85+; build Android butuh Android SDK & NDK 26+; build
iOS butuh macOS + Xcode.

```bash
npm ci
npm run tauri -- dev
npm run tauri -- build
bash scripts/build-ios-ipa.sh
cd relay-worker && npx wrangler deploy
```

---

## Referensi & ucapan terima kasih

- [qybaihe/botark](https://github.com/qybaihe/botark): referensi ide workbench koneksi
  protokol native, dipakai untuk menyempurnakan Muse (Noise + Protobuf), kirim-terima
  native Hark, dan pengembalian protokol media.
- [Resinat/Resin](https://github.com/Resinat/Resin): referensi desain gateway pool proxy
  (sticky session & pembagian sesi `{account}`), dipakai untuk membangun pool proxy
  router bawaan 叠号 dan failover otomatis.
- Proyek ini tergabung dan berterima kasih kepada komunitas open source
  [LINUX DO](https://linux.do/), dirilis dengan lisensi [Apache-2.0](LICENSE).

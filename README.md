# Hiraexport

Extension browser (Chrome/Chromium, Manifest V3) untuk **export dan import skin karakter Pony Town** dalam format file `.ptc`:

1. **Export** — pilih player lain di world dari panel extension, klik `.ptc`, file skinnya terunduh.
2. **Import** — file `.ptc` tersebut bisa di-import kembali di panel untuk **diterapkan ke karaktermu sendiri** yang sedang ada di world.
3. **Tracking real-time** — klik **Track** pada satu player untuk melihat posisi, jarak, dan arahnya dari posisimu, diperbarui terus selama panel terbuka.
4. **Security by design** — 100% offline (tidak ada server), permission minimal, validasi ketat di semua lapisan, dan posisi player tidak pernah disimpan.

> Status: MVP 0.1.0. Fitur export adalah jalur yang paling terbukti (format `.ptc` sama dengan yang dipakai tools komunitas seperti Copy Town / copytown.lol). Apply ke karakter sendiri dan koordinat exact bersifat *best-effort* dan bergantung pada struktur internal client game — lihat bagian [Keterbatasan](#keterbatasan--risiko).

## Cara memasang (unpackaged)

1. Buka `chrome://extensions`, aktifkan **Developer mode**.
2. Klik **Load unpacked**, pilih folder repo ini.
3. Buka <https://pony.town/> dan masuk ke world. Di **desktop Chrome**, klik ikon **Hiraexport** — panel akan terbuka di sisi kanan dan tetap terbuka saat kamu bermain. Di **HP/mobile**, panel samping tidak tersedia; gunakan tombol **"H" melayang** di kanan bawah halaman game (lihat catatan mobile di bawah).

## Cara memakai

### Di HP (mobile)

Penting: **Chrome Android standar sama sekali tidak mendukung extension** (tidak bisa install, tidak ada load-unpacked, tidak ada content script) — extension apa pun, termasuk Hiraexport, tidak akan berjalan di sana dan UI-nya tidak akan muncul. Ada dua jalur resmi:

- **Desktop**: extension seperti biasa (side panel + tombol "H" melayang di game).
- **HP/Android**: pakai **edisi userscript** `hiraexport.user.js` di root repo. Pasang browser yang mendukung userscript + extension manager, misalnya **Firefox Android** atau **Edge Android** + **Tampermonkey/Violentmonkey** dari store browser itu, lalu import file `.user.js` tersebut (buka file-nya, manager akan menawarkan install). Buka pony.town — tombol **"H" melayang** muncul di kanan bawah dan membuka panel yang sama. File ini di-generate dari source extension yang sama oleh `scripts/build-userscript.py` (regenerate setiap ada perubahan, ikut langkah di bagian Paket ZIP).

### Export skin player lain → `.ptc`
1. Di panel, aktifkan **🎯 Klik player di game**, lalu klik nama playernya di daftar player bawaan game (atau karakter pony-nya di world) — player terpilih otomatis, tanpa daftar/list dan tanpa polling daftar berkala. Klik entri player kapan pun juga langsung terdeteksi saat panel dibuka/diperiksa.
2. Klik tombol **`.ptc`** pada player terpilih. File `hiraexport-<namaplayer>.ptc` akan terunduh dan otomatis masuk ke **Library lokal**.
3. Jika skin belum terbaca client: dekati/klik playernya di game dulu, lalu coba lagi.

### Import `.ptc` ke karakter sendiri
1. Pilih file `.ptc` di bagian **Import .ptc ke karakterku**. Panel memvalidasi file (magic, versi look, ukuran, toy) dan menampilkan preview nama + versi + jenis toy.
2. Klik **Terapkan ke karakterku** dua kali (konfirmasi 2 langkah, berlaku 5 detik).
3. Skin diterapkan **bertahap** ke karaktermu yang sedang ada di world (dengan jeda antar tahap sesuai pengaturan di panel) lewat jalur update penampilan yang sama dengan editor game. Untuk menyimpannya permanen ke slot karakter, buka editor karakter dan simpan seperti biasa.
4. Item di **Library lokal** bisa langsung diterapkan/diunduh ulang tanpa memilih file lagi.

File `.ptc` hasil export kompatibel untuk diimpor ke <https://copytown.lol/character> seperti tools komunitas lainnya.

### Tracking posisi player
1. Pilih player lewat mode klik seperti di atas, lalu klik **Track** (hanya satu target dalam satu waktu).
2. Panel menampilkan posisi (X/Y), jarak dari posisimu dalam world units, arah kompas relatif, tren mendekat/menjauh, dan waktu update terakhir — diperbarui tiap ±0,75 detik.
3. Klik **Stop** untuk berhenti. Menutup panel juga menghentikan seluruh polling.

Tracking hanya membaca entity yang memang sudah dimuat client game di sekitarmu (data yang sama yang dipakai game untuk menggambar player lain di layar). Extension tidak pernah meminta posisi player yang tidak terlihat client-mu ke server.

## Keamanan & privasi

| Aspek | Implementasi |
|---|---|
| Network | Tidak ada server, analytics, atau remote code. Satu-satunya `fetch` adalah script bootstrap milik pony.town sendiri (same-origin, `credentials: 'omit'`, timeout 10 dtk, maks 12 MB) untuk membaca kunci dekripsi look dari client game. Diaudit dengan grep: tidak ada host lain. |
| Permission | Hanya `sidePanel`, `storage`, dan host `https://pony.town/*`. Tanpa `tabs`, `downloads`, `scripting`, atau `<all_urls>`. |
| CSP | Halaman extension: `script-src 'self'`, `object-src 'none'`, `connect-src 'none'`, `form-action 'none'`. |
| XSS | Nama player dari game tidak pernah masuk `innerHTML` — semua render memakai `textContent`. Nama juga disanitasi (kontrol/bidi-override dibuang) di codec maupun bridge. |
| Validasi pesan | Bridge (MAIN world) memeriksa `source`, `origin`, tipe pesan, UUID request, allowlist action, dan batas ukuran payload pada setiap pesan. |
| Validasi `.ptc` | Batas ukuran teks & decoded, magic + versi container, versi look harus cocok dengan header look, flags tidak dikenal ditolak, trailing data ditolak, trailer toy divalidasi skema + look-nya, nama file tidak bisa keluar folder download (`/ \ < > : " \| ? *` diganti `_`). |
| Posisi player | Hanya di memori panel, hanya untuk target yang kamu pilih manual, polling berhenti saat panel ditutup / tracking di-stop. Tidak pernah ditulis ke storage, tidak dicatat historinya, tidak diexport. |
| Apply | Hanya bisa diterapkan ke **player lokalmu sendiri** (bridge menolak bila entitas lokal tidak ditemukan), wajib konfirmasi 2 langkah di panel, dan bisa dimatikan total lewat toggle. |
| Jeda penerapan | Apply berjalan bertahap (validasi → player lokal → siapkan look → antrekan ke game → toy → selesai) dengan jeda tetap antar tahap: Instan 0 ms / Normal 450 ms / Lambat 900 ms (default Normal). Ini murni untuk mengurangi tersendat (lag) client — intervalnya tetap, bukan pengacak gaya manusia, dan **bukan** jaminan anti-ban. |
| Toggle keamanan | Export, apply, dan tracking masing-masing bisa dimatikan dari panel; perubahan langsung ditegakkan juga di content script (bukan hanya tombol yang dinonaktifkan). Ditambah rate-limit per action. |

Data yang disimpan extension (hanya di `chrome.storage.local` browsermu):
- Toggle export/apply/tracking dan pengaturan jeda penerapan.
- Library maks. 20 file `.ptc` yang **kamu** export/import. Tombol **Bersihkan** menghapus semuanya.

### Soal keamanan akun (ToS)
Pony Town membatasi penggunaan script/program pihak ketiga di dalam gamenya. Fitur export Hiraexport bersifat **read-only terhadap tampilan game** (membaca data yang sudah diterima client), tetapi tracking mengandalkan polling internal dan apply memakai jalur update penampilan game — tidak ada jaminan apa pun bahwa penggunaan extension ini bebas risiko sanksi akun. Gunakan dengan bijak, atas risiko sendiri, dan jangan dipakai untuk menyamar jadi player lain atau mengganggu orang lain.

## Arsitektur

```
pony.town (halaman game)
├── bridge/bridge.js        MAIN world — membaca internal Angular game:
│                           regions/entities, capture look bytes saat game
│                           mengantrikan update penampilan, dekripsi XOR
│                           bila look terenkripsi, posisi, apply ke lokal
├── content/content.js      isolated world — relay panel ↔ bridge,
│                           penegakan toggle + rate-limit, encode .ptc
├── content/inpage-ui.js    tombol melayang "H" + panel di dalam game (Shadow DOM; jalur UI mobile)
└── (game)                  Angular app

Extension pages
├── background.js           service worker — klik ikon membuka side panel
├── panel.html/css/js       side panel — daftar player, tracking, import,
│                           library, pengaturan (semua DOM via textContent)
└── shared/
    ├── ptc.js              codec .ptc (encode/decode/validasi/sanitasi)
    └── geo.js              jarak + arah kompas untuk panel tracking
```

Alur data export: `panel → content (tabs.sendMessage) → bridge (window.postMessage, UUID + validasi) → snapshot lookBase64 → content encode .ptc → panel download + simpan ke library lokal`.

## Keterbatasan & risiko

Teknik discovery untuk client terkini — probe provider-map Angular, resolusi look via `game.yb.Xi`, capture via `game.events`, dan resolusi komponen via LView (`game.bc.changeDetector`) — diselaraskan dari perilaku client yang dipakai tools komunitas (mis. [skingrabber](https://github.com/reyphia/skingrabber) berlisensi MIT, dan fork offline Copy Town), diimplementasikan ulang di bridge kita.

- **Belum terverifikasi live** di sesi pengembangan ini (sandbox tidak bisa membuka pony.town). Logika bridge mengikuti mekanisme yang sama dengan extension komunitas yang sudah jalan, tetapi field internal game (id/nama entity, dsb.) bisa berubah antar update — bila daftar player kosong, panel menampilkan baris debug `game=… regions=… tertangkap=… pony-box=…` (game terdeteksi/tidak, jumlah regions map, pony tertangkap dari antrean look, elemen pony-box di DOM, provider-map injector tertangkap probe, testability Angular, objek konteks DOM, jumlah roots dari provider map, objek terparsing pencarian graf-dalam, entity hasil pencarian graf-dalam, jumlah injector hasil closure injector, nama field entity pertama, jumlah provider-map realm halaman, dan jumlah seed komponen realm halaman); kirim teks debug itu untuk diagnosis lanjutan. Bridge mencadangkan deteksi lewat probe provider-map Angular (`Map.prototype.set` di realm halaman), DOM Angular (`__ngContext__`/komponen pony-box via LView), dan pony hasil capture (antrean look + `game.events`) bila jalur utama gagal.
- **Posisi exact bersifat heuristik.** Client memakai nama field ter-obfuscate; bridge mencoba pasangan field umum (`x/y`, `pos`, dst.). Bila tidak ditemukan, panel menampilkan **region** (area) saja dan jarak/arah dinonaktifkan — bukan koordinat karangan.
- **Apply bersifat eksperimental.** Ia berjalan lewat antrian update penampilan game; hasil di world bisa langsung terlihat, tetapi penyimpanan permanen tetap lewat editor karakter. Toy kustom kadang tidak ikut diterapkan (panel akan melaporkannya).
- Skin player hanya bisa diexport bila look-nya sudah termuat di client (player terlihat / pernah mengantrekan update penampilan saat kamu satu area).
- UI ada dua jalur: side panel (Chrome desktop) dan tombol melayang "H" di dalam game (mobile). Keduanya memakai content script yang sama; browser tanpa dukungan extension sama sekali tidak bisa menjalankan keduanya.

## Pengembangan

Tidak ada dependensi — murni vanilla JS, bisa langsung di-load unpacked.

```bash
node --check shared/ptc.js shared/geo.js bridge/bridge.js content/content.js panel.js background.js
node --test tests/ptc.test.js tests/geo.test.js tests/bridge.smoke.test.js
```

### Paket ZIP (selalu diperbarui)

File **`hiraexport.zip`** di root repo adalah paket extension siap extract → *Load unpacked* (atau upload apa adanya). Isinya hanya file runtime, dengan `manifest.json` di root zip.

**Aturan repo: setiap ada perubahan kode, regenerate zip-nya dan ikut commit bersama perubahan itu**, supaya zip tidak pernah tertinggal dari source:

```bash
python3 scripts/package-zip.py   # menghasilkan hiraexport.zip yang deterministik
git add -A && git commit -m "..." # zip ikut ter-commit
python3 scripts/build-userscript.py # + hiraexport.user.js ikut diregenerasi & ter-commit untuk edisi HP
```

Struktur repo:

```
manifest.json
background.js
panel.html / panel.css / panel.js
bridge/bridge.js
content/content.js
shared/ptc.js / shared/geo.js
assets/icons/
tests/ptc.test.js / geo.test.js
scripts/package-zip.py     # regenerasi hiraexport.zip (jalankan setiap perubahan)
scripts/build-userscript.py # regenerasi hiraexport.user.js untuk HP/userscript manager
hiraexport.zip             # paket extension siap load (selalu ikut ter-commit)
hiraexport.user.js         # edisi userscript untuk HP (selalu ikut ter-commit)
```

## Lisensi

MIT — lihat file `LICENSE`.

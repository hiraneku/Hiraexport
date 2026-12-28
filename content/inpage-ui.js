/*
 * Hiraexport in-page UI (isolated world, Shadow DOM).
 *
 * A floating "H" button injected into pony.town itself, opening a small
 * panel with the same actions as the extension side panel: player list,
 * real-time tracking, .ptc export/import, and the security toggles.
 *
 * This exists because side panels are desktop-only Chrome: on mobile
 * browsers (and anywhere the action button/side panel is unavailable)
 * this in-page panel is the way to reach the UI. The host element lives
 * in the page, but all markup/styles are inside a shadow root, so game
 * CSS cannot leak in and our CSS cannot leak out. Player names are only
 * ever rendered via textContent. Positions are memory-only here too,
 * and polling stops completely when the panel is closed.
 *
 * It reuses content.js (loaded before this file in the same isolated
 * world) through globalThis.__hiraexportContent, so toggles, rate
 * limits, and pacing are enforced in exactly one place.
 */
(() => {
  'use strict';
  const ptc = globalThis.HiraexportPtc;
  const geo = globalThis.HiraexportGeo;
  const api = globalThis.__hiraexportContent;
  if (!ptc || !geo || !api || typeof api.handle !== 'function') return;
  if (document.getElementById('hiraexport-host')) return;

  const STYLE = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    button, input, select { font: inherit; }
    .fab {
      position: fixed; right: 14px; bottom: 96px; z-index: 2147483647;
      width: 52px; height: 52px; border-radius: 16px; border: 1px solid rgba(255,255,255,.35);
      background: linear-gradient(135deg, #b388ff, #7c4dff 60%, #5e35b1);
      color: #fff; font-size: 26px; font-weight: 800; cursor: pointer;
      box-shadow: 0 6px 18px rgba(0,0,0,.45); pointer-events: auto;
      display: grid; place-items: center;
    }
    .panel {
      position: fixed; right: 8px; left: 8px; top: 56px; z-index: 2147483647;
      max-height: calc(100dvh - 170px); overflow-y: auto;
      background: #221735; color: #f3edff; border: 1px solid #3a2456; border-radius: 14px;
      padding: 12px 14px; pointer-events: auto;
      font: 14px/1.45 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
      box-shadow: 0 12px 40px rgba(0,0,0,.55);
    }
    @media (min-width: 520px) { .panel { left: auto; width: 380px; } }
    .panel.clicking > *:not(.head):not(#clickModeHint):not(#clickModeBtn) { display: none !important; }
    .head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
    .head strong { font-size: 16px; }
    h3 { font-size: 14px; margin: 14px 0 6px; }
    p { margin: 4px 0; }
    .hint { color: #b9a8d9; font-size: 12.5px; }
    .pill { font-size: 12px; font-weight: 700; padding: 2px 9px; border-radius: 999px; background: rgba(255,184,77,.18); color: #ffb84d; }
    .pill.ok { background: rgba(81,216,138,.18); color: #51d88a; }
    .pill.bad { background: rgba(229,83,107,.18); color: #e5536b; }
    input[type="search"], input[type="file"], select {
      width: 100%; margin: 6px 0; padding: 8px 10px; border-radius: 10px;
      border: 1px solid #3a2456; background: #180f28; color: #f3edff;
    }
    select { width: auto; margin-left: auto; }
    .btn {
      font-weight: 700; border-radius: 8px; border: 1px solid transparent; padding: 5px 10px;
      cursor: pointer; background: #7c4dff; color: #fff; font-size: 12.5px;
    }
    .btn:disabled { opacity: .45; cursor: not-allowed; }
    .btn-ghost { background: transparent; border-color: #3a2456; color: #b9a8d9; }
    .btn-danger { background: rgba(229,83,107,.16); color: #e5536b; border-color: rgba(229,83,107,.5); }
    .btn-wide { width: 100%; padding: 9px 14px; font-size: 14px; margin-top: 8px; }
    .btn-wide.armed { background: #e5536b; }
    ul { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
    .row-item {
      display: flex; align-items: center; gap: 8px; background: #180f28;
      border: 1px solid #3a2456; border-radius: 10px; padding: 7px 10px;
    }
    .pname { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .self { color: #51d88a; font-size: 11px; font-weight: 700; }
    .selected-actions { display: flex; gap: 8px; align-items: center; margin-top: 8px; }
    .row-item { cursor: pointer; }
    .row-item.selected { border-color: #a06bff; }
    .track-info div { display: flex; justify-content: space-between; gap: 12px; margin: 3px 0; }
    .track-info dt { color: #b9a8d9; }
    .track-info dd { margin: 0; font-weight: 700; text-align: right; }
    label.toggle { display: flex; gap: 8px; align-items: flex-start; padding: 5px 0; cursor: pointer; }
    label.toggle input { margin-top: 3px; accent-color: #7c4dff; width: 16px; height: 16px; }
    .status { min-height: 18px; font-size: 13px; font-weight: 600; margin-top: 10px; }
    .status.ok { color: #51d88a; }
    .status.err { color: #e5536b; }
    .preview { margin-top: 8px; padding: 10px; border: 1px dashed #a06bff; border-radius: 10px; background: rgba(160,107,255,.1); }
  `;

  const host = document.createElement('div');
  host.id = 'hiraexport-host';
  host.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;z-index:2147483647;pointer-events:none;';
  (document.documentElement || document.body).append(host);
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML =
    '<style>' + STYLE + '</style>' +
    '<button class="fab" id="fab" type="button" aria-label="Hiraexport">H</button>' +
    '<div class="panel" id="panel" hidden>' +
      '<div class="head"><strong>Hiraexport</strong>' +
        '<span><span class="pill" id="conn">memeriksa…</span> ' +
        '<button class="btn btn-ghost" id="close" type="button">Tutup</button></span></div>' +
      '<p class="hint" id="bridgeHint">Memuat…</p>' +

      '<h3>Player di world</h3>' +
      '<label for="playerSelect">Pilih player</label>' +
      '<select id="playerSelect" aria-label="Pilih player"><option value="">— Pilih player —</option></select>' +
      '<div class="selected-actions" id="selectedActions" hidden>' +
        '<span class="pname" id="selectedName"></span>' +
        '<button class="btn btn-ghost" id="trackSelected" type="button">Track</button>' +
        '<button class="btn" id="exportSelected" type="button">.ptc</button>' +
      '</div>' +
      '<input type="search" id="search" placeholder="Filter nama (opsional)…" aria-label="Filter nama player (opsional)">' +
      '<button class="btn btn-ghost" id="refresh" type="button">↻ Refresh</button> ' +
      '<button class="btn btn-ghost" id="clickModeBtn" type="button">🎯 Klik player di game</button>' +
      '<p class="hint" id="clickModeHint" hidden>Klik nama player di daftar game (atau karakter pony-nya di world). Panel menyusut supaya game terlihat; player terpilih otomatis.</p>' +
      '<p class="hint">Klik playernya langsung di game — otomatis terdeteksi. Atau pilih dari dropdown. Daftar diperbarui otomatis tiap 2 detik.</p>' +
      '<p class="hint" id="playerEmpty" hidden>Belum ada player terdeteksi. Aktifkan mode klik lalu klik playernya di game, atau ke area ramai lalu Refresh.</p>' +

      '<div id="trackCard" hidden>' +
        '<h3>Melacak: <span id="trackName">-</span> ' +
          '<button class="btn btn-danger" id="stopTrack" type="button">Stop</button></h3>' +
        '<dl class="track-info">' +
          '<div><dt>Posisi</dt><dd id="trackPos">-</dd></div>' +
          '<div><dt>Jarak dari kamu</dt><dd id="trackDist">-</dd></div>' +
          '<div><dt>Arah</dt><dd id="trackDir">-</dd></div>' +
          '<div><dt>Terakhir diperbarui</dt><dd id="trackUpd">-</dd></div>' +
        '</dl></div>' +

      '<h3>Import .ptc ke karakterku</h3>' +
      '<input type="file" id="file" accept=".ptc,text/plain" aria-label="File .ptc">' +
      '<div class="preview" id="preview" hidden><p><strong id="impName">-</strong></p><p class="hint" id="impMeta">-</p></div>' +
      '<button class="btn btn-wide" id="apply" type="button" disabled>Terapkan ke karakterku</button>' +
      '<p class="hint">Penerapan bertahap di dalam world. Simpan dari editor karakter bila ingin permanen.</p>' +

      '<h3>Keamanan &amp; privasi</h3>' +
      '<label class="toggle"><input type="checkbox" id="setExport" checked> Izinkan export .ptc</label>' +
      '<label class="toggle"><input type="checkbox" id="setApply" checked> Izinkan import / menerapkan .ptc</label>' +
      '<label class="toggle"><input type="checkbox" id="setTracking" checked> Izinkan tracking posisi</label>' +
      '<label class="toggle">Jeda antar tahap penerapan' +
        '<select id="setPace" aria-label="Jeda antar tahap penerapan">' +
          '<option value="0">Instan (0 ms)</option>' +
          '<option value="450">Normal (450 ms)</option>' +
          '<option value="900">Lambat (900 ms)</option>' +
        '</select></label>' +
      '<p class="hint">100% offline. Posisi tidak pernah disimpan. Gunakan tombol ikon extension di toolbar desktop untuk panel samping penuh (termasuk Library lokal).</p>' +
      '<p class="status" id="status" role="status"></p>' +
    '</div>';

  const $ = (id) => root.getElementById(id);
  const els = {
    fab: $('fab'), panel: $('panel'), close: $('close'), conn: $('conn'),
    bridgeHint: $('bridgeHint'), search: $('search'), refresh: $('refresh'),
    playerEmpty: $('playerEmpty'), clickModeBtn: $('clickModeBtn'), clickModeHint: $('clickModeHint'),
    playerSelect: $('playerSelect'), selectedActions: $('selectedActions'),
    selectedName: $('selectedName'), trackSelected: $('trackSelected'),
    exportSelected: $('exportSelected'),
    trackCard: $('trackCard'), trackName: $('trackName'), trackPos: $('trackPos'),
    trackDist: $('trackDist'), trackDir: $('trackDir'), trackUpd: $('trackUpd'),
    stopTrack: $('stopTrack'), file: $('file'), preview: $('preview'),
    impName: $('impName'), impMeta: $('impMeta'), apply: $('apply'),
    setExport: $('setExport'), setApply: $('setApply'), setTracking: $('setTracking'),
    setPace: $('setPace'), status: $('status')
  };

  const SETTINGS_KEY = 'hiraexportSettings';
  const LIBRARY_KEY = 'hiraexportLibrary';
  const settings = { allowExport: true, allowApply: true, allowTracking: true, paceMs: 450 };
  let players = [];
  let selectedId = null;
  let lastSelectSignature = '';
  let trackedId = null;
  let previousDistance = null;
  let pendingImport = null;
  let applyArmedUntil = 0;
  let open = false;
  let clickMode = false;
  let clickTimer = 0;
  let lastClickAt = 0;

  function setStatus(text, kind) {
    els.status.textContent = text || '';
    els.status.className = 'status' + (kind ? ' ' + kind : '');
  }

  function setConn(text, kind) {
    els.conn.textContent = text;
    els.conn.className = 'pill' + (kind ? ' ' + kind : '');
  }

  /* settings (shared storage with the side panel; content.js enforces) */
  async function loadSettings() {
    try {
      const items = await chrome.storage.local.get({ [SETTINGS_KEY]: null });
      const saved = items?.[SETTINGS_KEY];
      if (saved && typeof saved === 'object') {
        for (const key of ['allowExport', 'allowApply', 'allowTracking']) {
          if (typeof saved[key] === 'boolean') settings[key] = saved[key];
        }
        if (Number.isFinite(saved.paceMs)) {
          settings.paceMs = Math.min(1000, Math.max(0, Math.round(saved.paceMs)));
        }
      }
    } catch { /* keep defaults */ }
    syncSettingInputs();
    renderPlayers();
  }

  async function saveSettings() {
    syncSettingsFromInputs();
    try {
      await chrome.storage.local.set({ [SETTINGS_KEY]: { ...settings } });
    } catch { /* ignore */ }
    if (!settings.allowTracking) stopTracking();
    els.apply.disabled = !pendingImport || !settings.allowApply;
    renderPlayers();
  }

  function syncSettingInputs() {
    els.setExport.checked = settings.allowExport;
    els.setApply.checked = settings.allowApply;
    els.setTracking.checked = settings.allowTracking;
    els.setPace.value = String(settings.paceMs);
  }

  function syncSettingsFromInputs() {
    settings.allowExport = els.setExport.checked;
    settings.allowApply = els.setApply.checked;
    settings.allowTracking = els.setTracking.checked;
    settings.paceMs = Math.min(1000, Math.max(0, Number(els.setPace.value) || 0));
  }

  async function addToLibrary(name, ptcText) {
    try {
      const items = await chrome.storage.local.get({ [LIBRARY_KEY]: [] });
      const current = Array.isArray(items?.[LIBRARY_KEY]) ? items[LIBRARY_KEY] : [];
      const entry = {
        id: crypto.randomUUID(),
        name: ptc.sanitizeName(name),
        ptcText: String(ptcText).slice(0, ptc.MAX_PTC_TEXT),
        savedAt: Date.now()
      };
      if (!ptc.isPtcText(entry.ptcText)) return;
      const next = [entry, ...current.filter((e) => e?.ptcText !== entry.ptcText)].slice(0, 20);
      await chrome.storage.local.set({ [LIBRARY_KEY]: next });
    } catch { /* library is a convenience; download already happened */ }
  }

  function downloadText(filename, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = ptc.safeFilename(filename);
    document.documentElement.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  function makeButton(label, className, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function selectedPlayer() {
    return players.find((p) => p.id === selectedId) || null;
  }

  function renderSelected() {
    const player = selectedPlayer();
    els.selectedActions.hidden = !player;
    if (!player) return;
    els.selectedName.textContent = player.name + (player.isSelf ? ' (kamu)' : '');
    const isTracked = trackedId === player.id;
    els.trackSelected.textContent = isTracked ? 'Stop tracking' : 'Track';
    els.trackSelected.disabled = !settings.allowTracking && !isTracked;
    els.exportSelected.disabled = !settings.allowExport;
  }

  function syncPlayerSelect() {
    if (selectedId && !players.some((p) => p.id === selectedId)) {
      selectedId = trackedId && players.some((p) => p.id === trackedId) ? trackedId : null;
    }
    const signature = players.map((p) => `${p.id}:${p.name}:${p.isSelf ? 1 : 0}`).join('|');
    if (signature !== lastSelectSignature) {
      lastSelectSignature = signature;
      els.playerSelect.replaceChildren();
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = players.length ? '— Pilih player —' : '— Belum ada player terdeteksi —';
      els.playerSelect.append(placeholder);
      for (const player of players) {
        const option = document.createElement('option');
        option.value = player.id;
        option.textContent = player.name + (player.isSelf ? ' (kamu)' : '');
        els.playerSelect.append(option);
      }
    }
    els.playerSelect.value = selectedId || '';
    renderSelected();
  }

  function selectPlayer(id) {
    selectedId = id || null;
    renderPlayers();
  }

  function renderPlayers() {
    els.playerEmpty.hidden = players.length > 0 || Boolean(selectedId);
    syncPlayerSelect();
  }

  function applyClicked(dto) {
    if (!dto || !dto.id) return;
    if (!players.some((p) => p.id === dto.id)) {
      players = [...players, {
        id: dto.id,
        name: dto.name || 'Pony',
        isSelf: false,
        x: dto.x ?? null,
        y: dto.y ?? null,
        precision: dto.precision || 'unknown'
      }];
    }
    selectPlayer(dto.id);
  }

  async function pollClicked() {
    try {
      const r = await api.handle('clicked', {});
      const c = r?.clicked;
      if (c && c.at > lastClickAt) {
        lastClickAt = c.at;
        applyClicked(c);
        setClickMode(false);
        setStatus('Player terdeteksi dari klik: ' + (c.name || c.id), 'ok');
      }
    } catch { /* click polling is best-effort */ }
  }

  function setClickMode(on) {
    clickMode = Boolean(on);
    els.panel.classList.toggle('clicking', clickMode);
    els.clickModeBtn.textContent = clickMode ? '🎯 Mode klik aktif — ketuk untuk batal' : '🎯 Klik player di game';
    els.clickModeHint.hidden = !clickMode;
    if (clickTimer) { clearInterval(clickTimer); clickTimer = 0; }
    if (clickMode) {
      clickTimer = setInterval(() => void pollClicked(), 600);
      void pollClicked();
    }
  }

  async function refreshPlayers() {
    try {
      const result = await api.handle('listPlayers', {});
      players = Array.isArray(result?.players) ? result.players : [];
      const clicked = result?.clicked;
      if (clicked && clicked.at > lastClickAt) {
        lastClickAt = clicked.at;
        applyClicked(clicked);
      }
      setConn('terhubung', 'ok');
      els.bridgeHint.textContent = players.length
        ? `${players.length} player terdeteksi. Klik Track untuk mengikuti posisi, atau .ptc untuk mengunduh skin.`
        : 'Terhubung, tetapi belum ada player. Aktifkan mode klik lalu klik playernya di game, atau ke area ramai lalu Refresh.' +
          (result?.debug ? ` Debug: game=${result.debug.gameFound ? 'terdeteksi' : 'tidak ditemukan'}, regions=${result.debug.regions}, tertangkap=${result.debug.knownCaptured}, pony-box=${result.debug.ponyBoxes ?? 0}, prov=${result.debug.providers ?? 0}, tests=${result.debug.tests ?? 0}, dom=${result.debug.domCtx ?? 0}, roots=${result.debug.roots ?? 0}, deep=${result.debug.deep ?? 0}, disc=${result.debug.disc ?? 0}, inj=${result.debug.inj ?? 0}, ek=${result.debug.ek ?? ''}, pp=${result.debug.pp ?? -1}, ps=${result.debug.ps ?? -1}.` : '');
    } catch (err) {
      players = [];
      setConn('menunggu…', '');
      els.bridgeHint.textContent =
        'Bridge tidak merespons (' + (err?.message || 'error') + '). ' +
        'Muat ulang tab game (F5) lalu buka panel lagi. Jika tetap gagal, kirim pesan dalam kurung ini ke developer.';
    }
    renderPlayers();
  }

  async function exportPlayer(id) {
    if (!settings.allowExport) {
      setStatus('Export dinonaktifkan di pengaturan keamanan.', 'err');
      return;
    }
    setStatus('Mengambil skin player…');
    try {
      const result = await api.handle('exportPtc', { id });
      if (!result?.ok) {
        setStatus(
          result?.error === 'look-not-captured'
            ? 'Skin belum terbaca client. Dekati/klik playernya di game lalu coba lagi.'
            : 'Gagal mengexport skin: ' + (result?.error || 'tidak diketahui'),
          'err'
        );
        return;
      }
      downloadText(result.filename, result.ptcText);
      void addToLibrary(result.name, result.ptcText);
      setStatus(`Skin "${result.name}" diunduh sebagai .ptc.`, 'ok');
    } catch {
      setStatus('Gagal mengambil skin. Coba muat ulang tab game.', 'err');
    }
  }

  function startTracking(player) {
    if (!settings.allowTracking) {
      setStatus('Tracking dinonaktifkan di pengaturan keamanan.', 'err');
      return;
    }
    trackedId = player.id;
    selectedId = player.id;
    previousDistance = null;
    els.trackCard.hidden = false;
    els.trackName.textContent = player.name;
    els.trackPos.textContent = 'memperbarui…';
    els.trackDist.textContent = '-';
    els.trackDir.textContent = '-';
    renderPlayers();
    void pollPosition();
  }

  function stopTracking() {
    trackedId = null;
    previousDistance = null;
    els.trackCard.hidden = true;
    renderPlayers();
  }

  function formatCoord(v) {
    return Number.isFinite(v) ? String(Math.round(v * 10) / 10) : '-';
  }

  async function pollPosition() {
    if (!open || !trackedId) return;
    try {
      const result = await api.handle('position', { id: trackedId });
      if (!open || !trackedId) return;
      const target = result?.target;
      const self = result?.self;
      if (!result?.found || !target) {
        els.trackPos.textContent = 'tidak lagi terdeteksi (di luar area yang dimuat client)';
        els.trackDist.textContent = '-';
        els.trackDir.textContent = '-';
      } else {
        els.trackPos.textContent = target.precision === 'exact'
          ? `X ${formatCoord(target.x)} • Y ${formatCoord(target.y)}`
          : target.precision === 'region'
            ? `area region X ${target.x}, Y ${target.y} (koordinat exact belum tersedia)`
            : 'posisi tidak terbaca dari client';
        if (target.precision === 'exact' && self && self.precision === 'exact') {
          const dist = geo.distance(self, target);
          const trend = geo.trend(previousDistance, dist);
          previousDistance = dist;
          els.trackDist.textContent = dist === null ? '-' : `${Math.round(dist)} unit${trend === 'closer' ? ' ↓ mendekat' : trend === 'farther' ? ' ↑ menjauh' : ''}`;
          els.trackDir.textContent = geo.compass(self, target) || '-';
        } else {
          els.trackDist.textContent = 'tidak tersedia (butuh koordinat exact)';
          els.trackDir.textContent = '-';
        }
      }
      els.trackUpd.textContent = new Date().toLocaleTimeString('id-ID');
    } catch {
      if (open && trackedId) els.trackPos.textContent = 'gagal memperbarui posisi…';
    }
  }

  function toyDtoFromDecoded(decoded) {
    if (decoded.toy === null || decoded.toy === undefined) return null;
    if (typeof decoded.toy === 'number') return { kind: 'id', value: decoded.toy };
    return { kind: 'custom', lookBase64: ptc.bytesToBase64(decoded.toy) };
  }

  function describeToy(decoded) {
    if (decoded.toy === null || decoded.toy === undefined) return 'tanpa toy/item';
    if (typeof decoded.toy === 'number') return `toy id ${decoded.toy}`;
    return 'custom toy (plush)';
  }

  async function onFileChosen() {
    const file = els.file.files?.[0];
    pendingImport = null;
    els.preview.hidden = true;
    els.apply.disabled = true;
    disarmApply();
    if (!file) return;
    if (file.size > ptc.MAX_PTC_TEXT) {
      setStatus('File terlalu besar untuk .ptc yang valid.', 'err');
      return;
    }
    let text;
    try {
      text = await file.text();
    } catch {
      setStatus('Tidak bisa membaca file yang dipilih.', 'err');
      return;
    }
    try {
      pendingImport = ptc.decodePtc(text);
    } catch (err) {
      setStatus('File .ptc tidak valid: ' + err.message, 'err');
      return;
    }
    els.impName.textContent = pendingImport.name;
    els.impMeta.textContent =
      `versi look ${pendingImport.version} • ${ptc.bytesOf(pendingImport.look)?.length || 0} bytes • ${describeToy(pendingImport)}`;
    els.preview.hidden = false;
    els.apply.disabled = !settings.allowApply;
    setStatus('File .ptc valid. Klik "Terapkan ke karakterku" dua kali untuk konfirmasi.', 'ok');
  }

  function disarmApply() {
    applyArmedUntil = 0;
    els.apply.classList.remove('armed');
    els.apply.textContent = 'Terapkan ke karakterku';
  }

  async function onApplyClicked() {
    if (!pendingImport) return;
    if (!settings.allowApply) {
      setStatus('Import/apply dinonaktifkan di pengaturan keamanan.', 'err');
      return;
    }
    const now = Date.now();
    if (now > applyArmedUntil) {
      applyArmedUntil = now + 5000;
      els.apply.classList.add('armed');
      els.apply.textContent = 'Klik lagi untuk menerapkan ke karakterku';
      setStatus('Konfirmasi: klik sekali lagi dalam 5 detik.', 'err');
      return;
    }
    disarmApply();
    els.apply.disabled = true;
    setStatus(`Menerapkan bertahap (jeda antar tahap ${settings.paceMs} ms)…`);
    try {
      const result = await api.handle('apply', {
        lookBase64: ptc.bytesToBase64(pendingImport.look),
        toy: toyDtoFromDecoded(pendingImport),
        paceMs: settings.paceMs
      });
      if (result?.ok) {
        void addToLibrary(pendingImport.name, ptc.encodePtc({
          name: pendingImport.name,
          look: pendingImport.look,
          toy: pendingImport.toy
        }));
        setStatus('Skin diterapkan ke karaktermu di dalam world. Simpan dari editor karakter bila ingin permanen.', 'ok');
        void refreshPlayers();
      } else {
        setStatus('Penerapan gagal: ' + (result?.error || 'tidak diketahui') + '. Pastikan kamu berada di dalam world.', 'err');
      }
    } catch {
      setStatus('Gagal menerapkan skin.', 'err');
    } finally {
      els.apply.disabled = !pendingImport || !settings.allowApply;
    }
  }

  function setOpen(next) {
    open = next;
    els.panel.hidden = !next;
    if (!next) {
      stopTracking(); // no polling at all while the panel is closed
      setClickMode(false);
      return;
    }
    void loadSettings();
    void refreshPlayers();
  }

  els.fab.addEventListener('click', (event) => {
    event.stopPropagation();
    setOpen(!open);
  });
  els.close.addEventListener('click', () => setOpen(false));
  els.refresh.addEventListener('click', () => void refreshPlayers());
  els.clickModeBtn.addEventListener('click', () => setClickMode(!clickMode));
  els.playerSelect.addEventListener('change', () => selectPlayer(els.playerSelect.value || null));
  els.trackSelected.addEventListener('click', () => {
    const player = selectedPlayer();
    if (!player) return;
    if (trackedId === player.id) stopTracking();
    else startTracking(player);
  });
  els.exportSelected.addEventListener('click', () => {
    if (selectedId) void exportPlayer(selectedId);
  });
  els.search.addEventListener('input', renderPlayers);
  els.stopTrack.addEventListener('click', stopTracking);
  els.file.addEventListener('change', () => void onFileChosen());
  els.apply.addEventListener('click', () => void onApplyClicked());
  els.setExport.addEventListener('change', () => void saveSettings());
  els.setApply.addEventListener('change', () => void saveSettings());
  els.setTracking.addEventListener('change', () => void saveSettings());
  els.setPace.addEventListener('change', () => void saveSettings());

  // Keep game keyboard controls from firing while typing in the panel,
  // and keep clicks on the panel from falling through to the game.
  for (const type of ['keydown', 'keyup', 'pointerdown', 'mousedown', 'touchstart']) {
    els.panel.addEventListener(type, (event) => event.stopPropagation());
  }

  setInterval(() => {
    if (!open || document.hidden) return;
    void refreshPlayers();
  }, 2000);
  setInterval(() => {
    if (!open || document.hidden || !trackedId) return;
    void pollPosition();
  }, 750);
  setInterval(() => {
    if (applyArmedUntil && Date.now() > applyArmedUntil) disarmApply();
  }, 1000);

  void loadSettings();
})();

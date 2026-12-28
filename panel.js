/*
 * Hiraexport panel (side panel / popup page).
 *
 * Talks to the content script in the pony.town tab only. Player names and
 * positions arrive as data and are rendered exclusively with textContent /
 * createElement — never innerHTML — so a malicious player name cannot
 * inject markup into this page.
 *
 * Positions are held in memory only, for the currently tracked player,
 * and only while tracking is on. They are never written to storage.
 */
(() => {
  'use strict';
  const ptc = globalThis.HiraexportPtc;
  const geo = globalThis.HiraexportGeo;
  if (!ptc || !geo) return;

  const $ = (id) => document.getElementById(id);
  const els = {
    connection: $('connectionStatus'),
    bridge: $('bridgeStatus'),
    refresh: $('refreshPlayers'),
    search: $('playerSearch'),
    playerSelect: $('playerSelect'),
    selectedActions: $('selectedActions'),
    selectedName: $('selectedName'),
    trackSelected: $('trackSelected'),
    exportSelected: $('exportSelected'),
    playerEmpty: $('playerListEmpty'),
    clickModeBtn: $('clickModeBtn'),
    clickModeHint: $('clickModeHint'),
    trackingCard: $('trackingCard'),
    trackName: $('trackName'),
    trackPosition: $('trackPosition'),
    trackDistance: $('trackDistance'),
    trackDirection: $('trackDirection'),
    trackUpdated: $('trackUpdated'),
    stopTracking: $('stopTracking'),
    file: $('ptcFile'),
    preview: $('importPreview'),
    importName: $('importName'),
    importMeta: $('importMeta'),
    applyImport: $('applyImport'),
    libraryList: $('libraryList'),
    libraryEmpty: $('libraryEmpty'),
    clearLibrary: $('clearLibrary'),
    settingExport: $('settingExport'),
    settingApply: $('settingApply'),
    settingTracking: $('settingTracking'),
    settingPace: $('settingPace'),
    status: $('statusMessage')
  };

  const SETTINGS_KEY = 'hiraexportSettings';
  const LIBRARY_KEY = 'hiraexportLibrary';
  const MAX_LIBRARY = 20;

  const settings = { allowExport: true, allowApply: true, allowTracking: true, paceMs: 450 };
  let library = [];
  let players = [];
  let selectedId = null;
  let lastSelectSignature = '';
  let trackedId = null;
  let trackedName = '';
  let previousDistance = null;
  let pendingImport = null; // decoded .ptc awaiting apply confirmation
  let applyArmedUntil = 0;
  let busy = false;
  let clickMode = false;
  let clickTimer = 0;
  let lastClickAt = 0;

  /* ---------------- status + chrome messaging ---------------- */

  function setStatus(text, kind) {
    els.status.textContent = text || '';
    els.status.className = 'status-message' + (kind ? ' ' + kind : '');
  }

  function setConnection(text, kind) {
    els.connection.textContent = text;
    els.connection.className = 'pill pill-' + kind;
  }

  async function findPonyTabId() {
    const tabs = await chrome.tabs.query({ url: ['https://pony.town/*'] });
    if (!tabs || tabs.length === 0) return null;
    const active = tabs.find((t) => t.active);
    return (active || tabs[0]).id ?? null;
  }

  function sendToContent(action, payload, timeoutMs = 7000) {
    return new Promise(async (resolve, reject) => {
      let timer = 0;
      try {
        const tabId = await findPonyTabId();
        if (tabId === null) {
          reject(new Error('no-pony-tab'));
          return;
        }
        timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
        const response = await chrome.tabs.sendMessage(tabId, {
          type: 'hiraexport:panel',
          action,
          payload: payload || {}
        });
        clearTimeout(timer);
        if (!response || response.ok !== true) {
          reject(new Error(response?.error || 'content-error'));
          return;
        }
        resolve(response.result);
      } catch (err) {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('send-failed'));
      }
    });
  }

  /* ---------------- settings + library storage ---------------- */

  async function loadStored() {
    try {
      const items = await chrome.storage.local.get({ [SETTINGS_KEY]: null, [LIBRARY_KEY]: [] });
      const savedSettings = items?.[SETTINGS_KEY];
      if (savedSettings && typeof savedSettings === 'object') {
        for (const key of Object.keys(settings)) {
          if (typeof savedSettings[key] === 'boolean') settings[key] = savedSettings[key];
        }
        if (Number.isFinite(savedSettings.paceMs)) {
          settings.paceMs = Math.min(1000, Math.max(0, Math.round(savedSettings.paceMs)));
        }
      }
      if (Array.isArray(items?.[LIBRARY_KEY])) {
        library = items[LIBRARY_KEY]
          .filter((e) => e && typeof e.name === 'string' && typeof e.ptcText === 'string')
          .map((e) => ({
            id: typeof e.id === 'string' ? e.id : crypto.randomUUID(),
            name: ptc.sanitizeName(e.name),
            ptcText: e.ptcText.slice(0, ptc.MAX_PTC_TEXT),
            savedAt: Number.isFinite(e.savedAt) ? e.savedAt : Date.now()
          }))
          .slice(0, MAX_LIBRARY);
      }
    } catch { /* defaults */ }
    syncSettingInputs();
    renderLibrary();
  }

  async function saveSettings() {
    syncSettingsFromInputs();
    try {
      await chrome.storage.local.set({ [SETTINGS_KEY]: { ...settings } });
    } catch { /* ignore */ }
    if (!settings.allowTracking) stopTracking();
    renderPlayers();
  }

  async function saveLibrary() {
    try {
      await chrome.storage.local.set({ [LIBRARY_KEY]: library });
    } catch { /* storage full/unavailable: keep in-memory copy only */ }
  }

  function syncSettingInputs() {
    els.settingExport.checked = settings.allowExport;
    els.settingApply.checked = settings.allowApply;
    els.settingTracking.checked = settings.allowTracking;
    els.settingPace.value = String(settings.paceMs);
  }

  function syncSettingsFromInputs() {
    settings.allowExport = els.settingExport.checked;
    settings.allowApply = els.settingApply.checked;
    settings.allowTracking = els.settingTracking.checked;
    settings.paceMs = Math.min(1000, Math.max(0, Number(els.settingPace.value) || 0));
  }

  async function addToLibrary(name, ptcText) {
    const entry = {
      id: crypto.randomUUID(),
      name: ptc.sanitizeName(name),
      ptcText: String(ptcText).slice(0, ptc.MAX_PTC_TEXT),
      savedAt: Date.now()
    };
    if (!ptc.isPtcText(entry.ptcText)) return;
    library = [entry, ...library.filter((e) => e.ptcText !== entry.ptcText)].slice(0, MAX_LIBRARY);
    renderLibrary();
    await saveLibrary();
  }

  /* ---------------- downloads ---------------- */

  function downloadText(filename, text) {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = ptc.safeFilename(filename);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  /* ---------------- player list ---------------- */

  function filteredPlayers() {
    const q = els.search.value.trim().toLowerCase();
    return q ? players.filter((p) => p.name.toLowerCase().includes(q)) : players;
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
      const r = await sendToContent('clicked', {});
      const c = r?.clicked;
      if (c && c.at > lastClickAt) {
        lastClickAt = c.at;
        applyClicked(c);
        setClickMode(false);
        setStatus('Player terdeteksi dari klik: ' + (c.name || c.id) + '. Tekan Track untuk mengikuti, atau .ptc untuk mengunduh skinnya.', 'ok');
      }
    } catch { /* click polling is best-effort */ }
  }

  function setClickMode(on) {
    clickMode = Boolean(on);
    els.clickModeBtn.textContent = clickMode ? '🎯 Mode klik aktif — ketuk untuk batal' : '🎯 Klik player di game';
    els.clickModeHint.hidden = !clickMode;
    if (clickTimer) { clearInterval(clickTimer); clickTimer = 0; }
    if (clickMode) {
      clickTimer = setInterval(() => void pollClicked(), 600);
      void pollClicked();
    }
  }

  async function refreshPlayers() {
    if (busy) return;
    busy = true;
    try {
      const result = await sendToContent('listPlayers', {});
      players = Array.isArray(result?.players) ? result.players : [];
      const clicked = result?.clicked;
      if (clicked && clicked.at > lastClickAt) {
        lastClickAt = clicked.at;
        applyClicked(clicked);
      }
      setConnection('terhubung', 'ok');
      els.bridge.textContent = players.length
        ? `${players.length} player terdeteksi di area yang dimuat client. Klik Track untuk mengikuti posisi, atau .ptc untuk mengunduh skin.`
        : 'Terhubung, tetapi belum ada player terdeteksi. Aktifkan mode klik lalu klik playernya di game, atau ke area ramai lalu Refresh.' +
          (result?.debug ? ` Debug: game=${result.debug.gameFound ? 'terdeteksi' : 'tidak ditemukan'}, regions=${result.debug.regions}, tertangkap=${result.debug.knownCaptured}, pony-box=${result.debug.ponyBoxes ?? 0}, prov=${result.debug.providers ?? 0}, tests=${result.debug.tests ?? 0}, dom=${result.debug.domCtx ?? 0}, roots=${result.debug.roots ?? 0}, deep=${result.debug.deep ?? 0}, disc=${result.debug.disc ?? 0}, inj=${result.debug.inj ?? 0}, ek=${result.debug.ek ?? ''}, pp=${result.debug.pp ?? -1}, ps=${result.debug.ps ?? -1}.` : '');
      renderPlayers();
    } catch (err) {
      players = [];
      renderPlayers();
      if (err.message === 'no-pony-tab') {
        setConnection('tidak terhubung', 'bad');
        els.bridge.textContent = 'Tab Pony Town tidak ditemukan. Buka https://pony.town/ terlebih dahulu.';
      } else {
        setConnection('menunggu…', 'warn');
        els.bridge.textContent = 'Bridge tidak merespons (' + err.message + '). Muat ulang tab gamenya (F5) lalu coba lagi. Jika tetap gagal, kirim pesan dalam kurung ini ke developer.';
      }
    } finally {
      busy = false;
    }
  }

  /* ---------------- export ---------------- */

  async function exportPlayer(id) {
    if (!settings.allowExport) {
      setStatus('Export dinonaktifkan di pengaturan keamanan.', 'err');
      return;
    }
    setStatus('Mengambil skin player…');
    try {
      const result = await sendToContent('exportPtc', { id }, 8000);
      if (!result?.ok) {
        setStatus(
          result?.error === 'look-not-captured'
            ? 'Skin player ini belum terbaca client. Dekati / klik playernya di game lalu coba lagi.'
            : 'Gagal mengexport skin: ' + (result?.error || 'tidak diketahui'),
          'err'
        );
        return;
      }
      downloadText(result.filename, result.ptcText);
      await addToLibrary(result.name, result.ptcText);
      setStatus(`Skin "${result.name}" diunduh sebagai .ptc dan disimpan ke library lokal.`, 'ok');
    } catch {
      setStatus('Gagal menghubungi tab Pony Town. Muat ulang tab gamenya lalu coba lagi.', 'err');
    }
  }

  /* ---------------- tracking ---------------- */

  function startTracking(player) {
    if (!settings.allowTracking) {
      setStatus('Tracking dinonaktifkan di pengaturan keamanan.', 'err');
      return;
    }
    trackedId = player.id;
    selectedId = player.id;
    trackedName = player.name;
    previousDistance = null;
    els.trackingCard.hidden = false;
    els.trackName.textContent = player.name;
    els.trackPosition.textContent = 'memperbarui…';
    els.trackDistance.textContent = '-';
    els.trackDirection.textContent = '-';
    renderPlayers();
    void pollPosition();
  }

  function stopTracking() {
    trackedId = null;
    trackedName = '';
    previousDistance = null;
    els.trackingCard.hidden = true;
    renderPlayers();
  }

  async function pollPosition() {
    if (!trackedId) return;
    try {
      const result = await sendToContent('position', { id: trackedId }, 5000);
      if (!trackedId) return; // stopped while waiting
      if (result?.denied) throw new Error(result.denied);
      const target = result?.target;
      const self = result?.self;
      if (!result?.found || !target) {
        els.trackPosition.textContent = 'tidak lagi terdeteksi (di luar area yang dimuat client)';
        els.trackDistance.textContent = '-';
        els.trackDirection.textContent = '-';
      } else {
        if (target.precision === 'exact') {
          els.trackPosition.textContent = `X ${formatCoord(target.x)} • Y ${formatCoord(target.y)}`;
        } else if (target.precision === 'region') {
          els.trackPosition.textContent = `area region X ${target.x}, Y ${target.y} (koordinat exact belum tersedia di versi client ini)`;
        } else {
          els.trackPosition.textContent = 'posisi tidak terbaca dari client';
        }
        const bothExact = target.precision === 'exact' && self && self.precision === 'exact';
        if (bothExact) {
          const dist = geo.distance(self, target);
          const dir = geo.compass(self, target);
          const trend = geo.trend(previousDistance, dist);
          previousDistance = dist;
          els.trackDistance.textContent = dist === null ? '-' : `${Math.round(dist)} unit${trend === 'closer' ? ' ↓ mendekat' : trend === 'farther' ? ' ↑ menjauh' : ''}`;
          els.trackDirection.textContent = dir || '-';
        } else {
          els.trackDistance.textContent = 'tidak tersedia (butuh koordinat exact kamu + target)';
          els.trackDirection.textContent = '-';
        }
      }
      els.trackUpdated.textContent = new Date().toLocaleTimeString('id-ID');
    } catch {
      if (trackedId) els.trackPosition.textContent = 'gagal memperbarui posisi…';
    }
  }

  function formatCoord(v) {
    return Number.isFinite(v) ? String(Math.round(v * 10) / 10) : '-';
  }

  /* ---------------- import + apply ---------------- */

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
    els.applyImport.disabled = true;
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
    els.importName.textContent = pendingImport.name;
    els.importMeta.textContent =
      `versi look ${pendingImport.version} • ${ptc.bytesOf(pendingImport.look)?.length || 0} bytes • ${describeToy(pendingImport)}`;
    els.preview.hidden = false;
    els.applyImport.disabled = !settings.allowApply;
    setStatus('File .ptc valid. Klik "Terapkan ke karakterku" dua kali untuk konfirmasi.', 'ok');
  }

  function disarmApply() {
    applyArmedUntil = 0;
    els.applyImport.classList.remove('armed');
    els.applyImport.textContent = 'Terapkan ke karakterku';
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
      els.applyImport.classList.add('armed');
      els.applyImport.textContent = 'Klik lagi untuk menerapkan ke karakterku';
      setStatus('Konfirmasi: klik sekali lagi dalam 5 detik untuk menerapkan skin ini ke karaktermu sendiri.', 'err');
      return;
    }
    disarmApply();
    els.applyImport.disabled = true;
    try {
      setStatus(`Menerapkan bertahap (jeda antar tahap ${settings.paceMs} ms)…`);
      const result = await sendToContent('apply', {
        lookBase64: ptc.bytesToBase64(pendingImport.look),
        toy: toyDtoFromDecoded(pendingImport),
        paceMs: settings.paceMs
      }, 15000);
      if (result?.ok) {
        await addToLibrary(pendingImport.name, ptc.encodePtc({
          name: pendingImport.name,
          look: pendingImport.look,
          toy: pendingImport.toy
        }));
        setStatus(
          'Skin diterapkan ke karaktermu di dalam world' +
          (result.toyApplied === false && pendingImport.toy != null ? ' (toy tidak ikut diterapkan)' : '') +
          '. Simpan dari editor karakter bila ingin permanen.',
          'ok'
        );
        void refreshPlayers();
      } else {
        setStatus('Penerapan gagal: ' + (result?.error || 'tidak diketahui') + '. Pastikan kamu sedang berada di dalam world (bukan di menu editor).', 'err');
      }
    } catch {
      setStatus('Gagal menghubungi tab Pony Town saat menerapkan.', 'err');
    } finally {
      els.applyImport.disabled = !pendingImport || !settings.allowApply;
    }
  }

  /* ---------------- library ---------------- */

  function renderLibrary() {
    els.libraryList.replaceChildren();
    els.libraryEmpty.hidden = library.length > 0;
    for (const entry of library) {
      const li = document.createElement('li');
      li.className = 'library-row';

      const wrap = document.createElement('span');
      wrap.className = 'player-name';
      wrap.textContent = entry.name;
      const meta = document.createElement('span');
      meta.className = 'meta';
      meta.textContent = new Date(entry.savedAt).toLocaleString('id-ID');
      wrap.append(document.createElement('br'), meta);
      li.append(wrap);

      li.append(makeButton('Terapkan', 'btn btn-sm btn-ghost', () => void applyFromLibrary(entry)));
      li.append(makeButton('Unduh', 'btn btn-sm', () => {
        downloadText(entry.name + '.ptc', entry.ptcText);
      }));
      li.append(makeButton('Hapus', 'btn btn-sm btn-danger', async () => {
        library = library.filter((e) => e.id !== entry.id);
        renderLibrary();
        await saveLibrary();
      }));
      els.libraryList.append(li);
    }
  }

  async function applyFromLibrary(entry) {
    if (!settings.allowApply) {
      setStatus('Import/apply dinonaktifkan di pengaturan keamanan.', 'err');
      return;
    }
    let decoded;
    try {
      decoded = ptc.decodePtc(entry.ptcText);
    } catch {
      setStatus('Item library rusak/tidak valid.', 'err');
      return;
    }
    // Reuse the import preview + two-step confirmation flow.
    pendingImport = decoded;
    els.importName.textContent = decoded.name;
    els.importMeta.textContent =
      `versi look ${decoded.version} • ${ptc.bytesOf(decoded.look)?.length || 0} bytes • ${describeToy(decoded)} (dari library)`;
    els.preview.hidden = false;
    els.applyImport.disabled = false;
    disarmApply();
    setStatus('Item library dimuat ke preview import. Klik "Terapkan ke karakterku" dua kali untuk konfirmasi.', 'ok');
    els.applyImport.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* ---------------- wiring ---------------- */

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
  els.stopTracking.addEventListener('click', stopTracking);
  els.file.addEventListener('change', () => void onFileChosen());
  els.applyImport.addEventListener('click', () => void onApplyClicked());
  els.settingExport.addEventListener('change', () => void saveSettings());
  els.settingApply.addEventListener('change', () => {
    void saveSettings();
    els.applyImport.disabled = !settings.allowApply || !pendingImport;
  });
  els.settingTracking.addEventListener('change', () => void saveSettings());
  els.settingPace.addEventListener('change', () => void saveSettings());
  els.clearLibrary.addEventListener('click', async () => {
    library = [];
    renderLibrary();
    await saveLibrary();
    setStatus('Library lokal dibersihkan.', 'ok');
  });

  // Polling only while this panel is open & visible. No timers run after
  // the panel is closed, which also stops position polling entirely.
  setInterval(() => {
    if (document.hidden) return;
    void refreshPlayers();
  }, 2000);
  setInterval(() => {
    if (document.hidden || !trackedId) return;
    void pollPosition();
  }, 750);
  setInterval(() => {
    if (applyArmedUntil && Date.now() > applyArmedUntil) disarmApply();
  }, 1000);

  void loadStored().then(() => void refreshPlayers());
})();

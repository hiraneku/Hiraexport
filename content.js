(() => {
  const ROOT_ID = 'hiraexport-widget';
  const idMatch = location.pathname.match(/^\/catalog\/(\d+)/);
  if (!idMatch || document.getElementById(ROOT_ID)) return;
  const assetId = idMatch[1];
  const host = document.createElement('div');
  host.id = ROOT_ID;
  const shadow = host.attachShadow({ mode: 'closed' });
  const stylesheet = document.createElement('link');
  stylesheet.rel = 'stylesheet';
  stylesheet.href = chrome.runtime.getURL('styles.css');
  shadow.appendChild(stylesheet);
  const ui = document.createElement('div');
  ui.innerHTML = `
    <button class="he-toggle" type="button" aria-expanded="false" aria-controls="he-panel">Hiraexport</button>
    <div class="he-panel" id="he-panel" hidden>
      <div class="he-heading"><strong>Clothing helper</strong><button class="he-close" type="button" aria-label="Close">×</button></div>
      <p class="he-id">Catalog item <code></code></p>
      <div class="he-actions">
        <button class="he-download" type="button">Download template</button>
        <button class="he-copy" type="button">Copy ID</button>
        <button class="he-preview" type="button">Preview</button>
      </div>
      <details class="he-key-settings">
        <summary>Set API key</summary>
        <p>Gunakan Roblox Open Cloud key dengan izin <code>legacy-asset:manage</code>.</p>
        <input class="he-key-input" type="password" autocomplete="off" placeholder="Tempel API key di sini" aria-label="Roblox Open Cloud API key">
        <div class="he-key-actions"><button class="he-save-key" type="button">Gunakan sesi ini</button><button class="he-clear-key" type="button">Hapus key</button></div>
        <p class="he-key-status" role="status" aria-live="polite"></p>
      </details>
      <a class="he-original" target="_blank" rel="noopener noreferrer">Open on Roblox ↗</a>
      <p class="he-note">Downloads the linked clothing texture. Only use designs you own or have permission to use.</p>
      <p class="he-status" role="status" aria-live="polite"></p>
    </div>`;
  shadow.appendChild(ui);
  document.documentElement.appendChild(host);

  const panel = shadow.querySelector('.he-panel');
  const toggle = shadow.querySelector('.he-toggle');
  const status = shadow.querySelector('.he-status');
  const keyStatus = shadow.querySelector('.he-key-status');
  const keyInput = shadow.querySelector('.he-key-input');
  shadow.querySelector('.he-id code').textContent = assetId;
  shadow.querySelector('.he-original').href = `https://www.roblox.com/catalog/${assetId}/`;
  const show = open => {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', () => show(panel.hidden));
  shadow.querySelector('.he-close').addEventListener('click', () => show(false));
  shadow.querySelector('.he-save-key').addEventListener('click', () => {
    const apiKey = keyInput.value.trim();
    if (apiKey.length < 16) { keyStatus.textContent = 'Masukkan API key yang valid.'; return; }
    chrome.runtime.sendMessage({ type: 'HIRAEXPORT_SAVE_OPEN_CLOUD_KEY', apiKey }, result => {
      const error = chrome.runtime.lastError;
      keyStatus.textContent = error || !result?.ok
        ? result?.error || 'Gagal menyimpan API key.'
        : 'API key tersimpan di browser ini. Tekan Download template untuk mencoba.';
    });
  });
  shadow.querySelector('.he-clear-key').addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'HIRAEXPORT_CLEAR_OPEN_CLOUD_KEY' }, () => {
      keyInput.value = '';
      keyStatus.textContent = 'API key dihapus dari penyimpanan browser.';
    });
  });
  chrome.runtime.sendMessage({ type: 'HIRAEXPORT_GET_KEY_STATUS' }, result => {
    if (!chrome.runtime.lastError && result?.configured) keyStatus.textContent = 'API key tersimpan di browser ini.';
  });
  shadow.querySelector('.he-download').addEventListener('click', async () => {
    status.textContent = 'Mengambil aset melalui Roblox Open Cloud…';
    try {
      const result = await chrome.runtime.sendMessage({ type: 'HIRAEXPORT_DOWNLOAD_TEMPLATE', assetId });
      if (!result?.ok) throw new Error(result?.error || 'Unduhan gagal dimulai.');
      status.textContent = 'Unduhan dimulai. Periksa folder unduhan.';
    } catch (error) {
      status.textContent = error?.message || 'Gagal mengambil template.';
    }
  });
  shadow.querySelector('.he-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(assetId);
      status.textContent = 'ID item disalin.';
    } catch { status.textContent = `ID item: ${assetId}`; }
  });
  shadow.querySelector('.he-preview').addEventListener('click', async () => {
    status.textContent = 'Memuat pratinjau publik…';
    try {
      const response = await fetch(`https://thumbnails.roblox.com/v1/assets?assetIds=${assetId}&size=420x420&format=Png&isCircular=false`);
      if (!response.ok) throw new Error();
      const data = await response.json();
      const imageUrl = data.data?.[0]?.imageUrl;
      if (!imageUrl) throw new Error();
      window.open(imageUrl, '_blank', 'noopener,noreferrer');
      status.textContent = 'Pratinjau Roblox dibuka.';
    } catch { status.textContent = 'Pratinjau tidak tersedia.'; }
  });
})();

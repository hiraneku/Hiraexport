(() => {
  const ROOT_ID = 'hiraexport-widget';
  const idMatch = location.pathname.match(/^\/catalog\/(\d+)/);
  if (!idMatch || document.getElementById(ROOT_ID)) return;
  const assetId = idMatch[1];
  const catalogUrl = `https://www.roblox.com/catalog/${assetId}/`;
  const thumbUrl = `https://thumbnails.roblox.com/v1/assets?assetIds=${assetId}&size=420x420&format=Png&isCircular=false`;

  const root = document.createElement('section');
  root.id = ROOT_ID;
  root.setAttribute('aria-label', 'Hiraexport clothing helper');
  root.innerHTML = `
    <button class="he-toggle" type="button" aria-expanded="false" aria-controls="he-panel">Hiraexport</button>
    <div class="he-panel" id="he-panel" hidden>
      <div class="he-heading"><strong>Clothing helper</strong><button class="he-close" type="button" aria-label="Close">×</button></div>
      <p class="he-id">Catalog item <code></code></p>
      <div class="he-actions">
        <button class="he-download" type="button">Download template</button>
        <button class="he-copy" type="button">Copy ID</button>
        <button class="he-preview" type="button">Preview</button>
      </div>
      <a class="he-settings" target="_blank" rel="noopener noreferrer">Set API key ↗</a>
      <a class="he-original" target="_blank" rel="noopener noreferrer">Open on Roblox ↗</a>
      <p class="he-note">Downloads the linked clothing texture. Only use designs you own or have permission to use.</p>
      <p class="he-status" role="status" aria-live="polite"></p>
    </div>`;
  document.documentElement.appendChild(root);
  const panel = root.querySelector('.he-panel');
  const toggle = root.querySelector('.he-toggle');
  const status = root.querySelector('.he-status');
  root.querySelector('.he-id code').textContent = assetId;
  root.querySelector('.he-original').href = catalogUrl;
  root.querySelector('.he-settings').href = chrome.runtime.getURL('options.html');
  const show = open => {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', () => show(panel.hidden));
  root.querySelector('.he-close').addEventListener('click', () => show(false));
  root.querySelector('.he-download').addEventListener('click', async () => {
    status.textContent = 'Mengambil aset melalui Roblox Open Cloud…';
    try {
      const result = await chrome.runtime.sendMessage({ type: 'HIRAEXPORT_DOWNLOAD_TEMPLATE', assetId });
      if (!result?.ok) throw new Error(result?.error || 'Unduhan gagal dimulai.');
      status.textContent = 'Unduhan dimulai. Periksa folder unduhan.';
    } catch (error) {
      status.textContent = error?.message || 'Gagal mengambil template.';
    }
  });
  root.querySelector('.he-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(assetId);
      status.textContent = 'ID item disalin.';
    } catch {
      status.textContent = `ID item: ${assetId}`;
    }
  });
  root.querySelector('.he-preview').addEventListener('click', async () => {
    status.textContent = 'Memuat pratinjau publik…';
    try {
      const response = await fetch(thumbUrl);
      if (!response.ok) throw new Error();
      const data = await response.json();
      const imageUrl = data.data?.[0]?.imageUrl;
      if (!imageUrl) throw new Error();
      window.open(imageUrl, '_blank', 'noopener,noreferrer');
      status.textContent = 'Pratinjau Roblox dibuka.';
    } catch {
      status.textContent = 'Pratinjau tidak tersedia.';
    }
  });
})();

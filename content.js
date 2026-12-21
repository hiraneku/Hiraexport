(() => {
  const ROOT_ID = 'hiraexport-widget';
  const idMatch = location.pathname.match(/^\/catalog\/(\d+)/);
  if (!idMatch || document.getElementById(ROOT_ID)) return;

  const assetId = idMatch[1];
  const catalogUrl = `https://www.roblox.com/catalog/${assetId}/`;
  const thumbUrl = `https://thumbnails.roblox.com/v1/assets?assetIds=${assetId}&size=420x420&format=Png&isCircular=false`;
  let thumbImageUrl = '';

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
      <a class="he-original" target="_blank" rel="noopener noreferrer">Open on Roblox ↗</a>
      <p class="he-note">Preview only—not an editable template. Use only content you own or have permission to use.</p>
      <p class="he-status" role="status" aria-live="polite"></p>
    </div>`;
  document.documentElement.appendChild(root);

  const panel = root.querySelector('.he-panel');
  const toggle = root.querySelector('.he-toggle');
  const status = root.querySelector('.he-status');
  root.querySelector('.he-id code').textContent = assetId;
  root.querySelector('.he-original').href = catalogUrl;

  const show = (open) => {
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', () => show(panel.hidden));
  root.querySelector('.he-close').addEventListener('click', () => show(false));
  root.querySelector('.he-download').addEventListener('click', () => {
    status.textContent = 'Memulai permintaan unduhan…';
    chrome.runtime.sendMessage({ type: 'HIRAEXPORT_DOWNLOAD_ASSET', assetId }, result => {
      const error = chrome.runtime.lastError;
      if (error || !result?.ok) {
        status.textContent = result?.error || 'Unduhan gagal dimulai. Coba dari popup ekstensi.';
        return;
      }
      status.textContent = 'Unduhan dimulai. Periksa unduhan browser; akses dapat bergantung pada izin Roblox.';
    });
  });
  root.querySelector('.he-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(assetId);
      status.textContent = 'Item ID copied.';
    } catch {
      status.textContent = `Item ID: ${assetId} (copy unavailable)`;
    }
  });
  root.querySelector('.he-preview').addEventListener('click', async () => {
    status.textContent = 'Loading public preview…';
    try {
      const response = await fetch(thumbUrl);
      if (!response.ok) throw new Error('Thumbnail request failed');
      const data = await response.json();
      const image = data.data?.[0];
      if (!image?.imageUrl) throw new Error('No preview available');
      thumbImageUrl = image.imageUrl;
      window.open(thumbImageUrl, '_blank', 'noopener,noreferrer');
      status.textContent = 'Opened Roblox’s public preview image.';
    } catch {
      status.textContent = 'Preview unavailable. Try opening the item on Roblox.';
    }
  });
})();

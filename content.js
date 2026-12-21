(() => {
  const ROOT_ID = 'hiraexport-widget';
  const idMatch = location.pathname.match(/^\/catalog\/(\d+)/);
  if (!idMatch || document.getElementById(ROOT_ID)) return;

  const assetId = idMatch[1];
  const catalogUrl = `https://www.roblox.com/catalog/${assetId}/`;
  let bridgeReady;
  const bridge = document.createElement('script');
  bridge.src = chrome.runtime.getURL('page-bridge.js');
  bridge.onload = () => bridge.remove();
  bridge.onerror = () => { bridge.remove(); };
  bridgeReady = new Promise(resolve => {
    bridge.addEventListener('load', () => resolve(true), { once: true });
    bridge.addEventListener('error', () => resolve(false), { once: true });
    (document.head || document.documentElement).appendChild(bridge);
  });

  function resolveTemplateId() {
    return new Promise(async (resolve, reject) => {
      if (!(await bridgeReady)) return reject(new Error('Gagal memuat helper di halaman Roblox. Muat ulang halaman dan coba lagi.'));
      const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const timeout = setTimeout(() => {
        window.removeEventListener('message', listener);
        reject(new Error('Roblox tidak mengembalikan data item (timeout).'));
      }, 15000);
      const listener = event => {
        const data = event.data;
        if (event.source !== window || event.origin !== location.origin || data?.source !== 'hiraexport-extension' || data?.type !== 'classic-template-result' || data.requestId !== requestId) return;
        clearTimeout(timeout);
        window.removeEventListener('message', listener);
        if (!data.result?.ok) return reject(new Error(data.result?.error || `Roblox menolak permintaan (HTTP ${data.result?.status || 'unknown'}).`));
        const xml = new DOMParser().parseFromString(String(data.result.body || ''), 'application/xml');
        const templateUrl = xml.querySelector('Content[name="ShirtTemplate"] url, Content[name="PantsTemplate"] url, Content[name="Graphic"] url')?.textContent || '';
        const match = templateUrl.match(/[?&]id=(\d+)/i);
        if (!match) return reject(new Error('ID ini tidak mengembalikan tekstur classic shirt/pants yang dikenali.'));
        resolve(match[1]);
      };
      window.addEventListener('message', listener);
      window.postMessage({ source: 'hiraexport-extension', type: 'resolve-classic-template', requestId, assetId }, location.origin);
    });
  }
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
      <p class="he-note">Downloads the linked clothing texture. Only use designs you own or have permission to use.</p>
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
  root.querySelector('.he-download').addEventListener('click', async () => {
    status.textContent = 'Mencari ID tekstur classic clothing…';
    try {
      const textureId = await resolveTemplateId();
      const result = await chrome.runtime.sendMessage({ type: 'HIRAEXPORT_DOWNLOAD_TEXTURE', itemId: assetId, textureId });
      if (!result?.ok) throw new Error(result?.error || 'Unduhan gagal dimulai.');
      status.textContent = `Tekstur ${textureId} ditemukan. Periksa unduhan browser.`;
    } catch (error) {
      status.textContent = error?.message || 'Unduhan gagal. Pastikan kamu sudah masuk ke Roblox.';
    }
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

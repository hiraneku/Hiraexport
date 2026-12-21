const KEY_NAME = 'robloxOpenCloudKey';
const OPEN_CLOUD_URL = id => `https://apis.roblox.com/asset-delivery-api/v1/assetId/${id}`;

async function resolveAsset(assetId, apiKey) {
  const response = await fetch(OPEN_CLOUD_URL(assetId), {
    headers: { 'x-api-key': apiKey }
  });
  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body.errors?.[0]?.message || body.message || '';
    } catch { /* response wasn't JSON */ }
    const cause = detail ? `: ${detail}` : '';
    if (response.status === 401) throw new Error(`Roblox Open Cloud menolak autentikasi (HTTP 401)${cause}. Periksa status key, batasan IP, dan apakah key yang dipakai adalah key akun personal.`);
    if (response.status === 403) throw new Error(`Roblox Open Cloud menolak izin (HTTP 403)${cause}. Pastikan scope legacy-asset:manage aktif dan key punya akses ke aset ini.`);
    if (response.status === 404) throw new Error(`Roblox tidak menemukan aset (HTTP 404)${cause}. Ini biasanya ID aset/rute tidak cocok, bukan bukti bahwa API key salah.`);
    throw new Error(`Roblox Open Cloud menolak aset (HTTP ${response.status})${cause}.`);
  }
  const payload = await response.json();
  if (typeof payload.location !== 'string') throw new Error('Roblox tidak memberikan URL aset.');
  const url = new URL(payload.location);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.rbxcdn.com')) {
    throw new Error('Roblox mengembalikan lokasi aset yang tidak dikenali.');
  }
  return url.href;
}

async function fetchAssetContent(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Gagal mengambil konten dari CDN Roblox (HTTP ${response.status}).`);
  return { response, mime: (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() };
}

async function downloadClassicTemplate(itemId, apiKey) {
  const itemUrl = await resolveAsset(itemId, apiKey);
  const { response: itemResponse, mime } = await fetchAssetContent(itemUrl);
  if (mime.startsWith('image/')) {
    return { url: itemResponse.url || itemUrl, filename: `Hiraexport/${itemId}.png` };
  }
  const xml = await itemResponse.text();
  const match = xml.match(/<Content\s+name=["'](?:ShirtTemplate|PantsTemplate|Graphic)["'][^>]*>[\s\S]*?<url>[^<]*?(?:\?|&amp;|&)id=(\d+)[^<]*<\/url>[\s\S]*?<\/Content>/i);
  if (!match) throw new Error('Respons item bukan classic shirt, pants, atau T-shirt dengan tekstur yang dikenali.');

  const textureId = match[1];
  const textureUrl = await resolveAsset(textureId, apiKey);
  const { response: textureResponse, mime: textureMime } = await fetchAssetContent(textureUrl);
  if (!textureMime.startsWith('image/')) throw new Error(`Tekstur ${textureId} tidak dikirim sebagai gambar.`);
  return { url: textureResponse.url || textureUrl, filename: `Hiraexport/${itemId}.png` };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'HIRAEXPORT_SAVE_OPEN_CLOUD_KEY') {
    const key = String(message.apiKey ?? '').trim();
    if (key.length < 16 || key.length > 512) {
      sendResponse({ ok: false, error: 'API key tampak tidak valid.' });
      return;
    }
    // Verify credentials and scope against Roblox's documented public sample asset,
    // independent of the current clothing item's access/availability.
    resolveAsset('1818', key)
      .then(() => chrome.storage.local.set({ [KEY_NAME]: key }))
      .then(() => sendResponse({ ok: true }))
      .catch(error => sendResponse({ ok: false, error: error?.message || 'Gagal memverifikasi atau menyimpan API key.' }));
    return true;
  }
  if (message?.type === 'HIRAEXPORT_CLEAR_OPEN_CLOUD_KEY') {
    chrome.storage.local.remove(KEY_NAME).then(() => sendResponse({ ok: true })).catch(() => sendResponse({ ok: false, error: 'Gagal menghapus API key.' }));
    return true;
  }
  if (message?.type === 'HIRAEXPORT_GET_KEY_STATUS') {
    chrome.storage.local.get(KEY_NAME).then(stored => sendResponse({ ok: true, configured: Boolean(stored[KEY_NAME]) }))
      .catch(() => sendResponse({ ok: false, configured: false }));
    return true;
  }
  if (message?.type !== 'HIRAEXPORT_DOWNLOAD_TEMPLATE') return;
  const itemId = String(message.assetId ?? '');
  if (!/^\d{1,20}$/.test(itemId) || Number(itemId) <= 0) {
    sendResponse({ ok: false, error: 'ID aset tidak valid.' });
    return;
  }
  chrome.storage.local.get(KEY_NAME).then(async stored => {
    const apiKey = stored[KEY_NAME];
    if (!apiKey) throw new Error('Simpan API key Open Cloud Roblox melalui panel Hiraexport terlebih dahulu.');
    return downloadClassicTemplate(itemId, apiKey);
  }).then(({ url, filename }) => new Promise((resolve, reject) => {
    chrome.downloads.download({ url, filename, saveAs: true, conflictAction: 'uniquify' }, downloadId => {
      const error = chrome.runtime.lastError;
      if (error || downloadId === undefined) reject(new Error(error?.message || 'Unduhan tidak dapat dimulai.'));
      else resolve(downloadId);
    });
  })).then(downloadId => sendResponse({ ok: true, downloadId }))
    .catch(error => sendResponse({ ok: false, error: error?.message || 'Gagal mengambil template.' }));
  return true;
});

const MIME_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg' };
const ASSET_URL = id => `https://assetdelivery.roblox.com/v1/asset/?id=${id}`;

async function getResponse(url) {
  // Let the browser attach its existing Roblox sign-in session to Roblox's
  // own endpoint. Hiraexport never reads, stores, or forwards cookie values.
  const response = await fetch(url, { method: 'GET', credentials: 'include', redirect: 'follow' });
  if (!response.ok) {
    const reason = response.status === 401 || response.status === 403
      ? 'Roblox menolak akses ke aset ini. Pastikan kamu sudah masuk ke Roblox dan item ini bisa diakses akunmu.'
      : `Roblox gagal mengirim aset (HTTP ${response.status}).`;
    throw new Error(reason);
  }
  return response;
}

async function resolveTemplateImage(itemId) {
  const itemResponse = await getResponse(ASSET_URL(itemId));
  const itemMime = (itemResponse.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();

  // Some image assets are already the texture. Classic catalog shirt/pants items
  // usually resolve to XML with a ShirtTemplate, PantsTemplate, or Graphic URL.
  if (MIME_EXTENSIONS[itemMime]) return itemResponse;

  const xml = await itemResponse.text();
  const match = xml.match(/<Content\s+name=["'](?:ShirtTemplate|PantsTemplate|Graphic)["'][^>]*>[\s\S]*?<url>[^<]*?(?:\?|&amp;|&)id=(\d+)[^<]*<\/url>[\s\S]*?<\/Content>/i);
  if (!match) {
    throw new Error('Aset item tidak menyediakan tekstur classic shirt/pants yang dapat dibaca. Pastikan ini ID katalog pakaian klasik; T-shirt atau item lain mungkin memakai format berbeda.');
  }
  const textureId = match[1];
  const textureResponse = await getResponse(ASSET_URL(textureId));
  const textureMime = (textureResponse.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!MIME_EXTENSIONS[textureMime]) {
    throw new Error(`Tekstur ${textureId} berhasil ditemukan, tetapi Roblox tidak mengirimnya sebagai PNG/JPG (tipe: ${textureMime || 'tidak diketahui'}).`);
  }
  return textureResponse;
}

async function verifyImage(response) {
  const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const extension = MIME_EXTENSIONS[mime];
  if (!extension) throw new Error('Respons Roblox bukan gambar PNG/JPG; tidak ada file yang disimpan.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const validPng = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const validJpg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if ((extension === 'png' && !validPng) || (extension === 'jpg' && !validJpg)) {
    throw new Error('Roblox mengirim data yang bukan gambar valid. Unduhan dibatalkan.');
  }
  if (!response.url || !/^https:\/\//.test(response.url)) throw new Error('URL gambar aman tidak tersedia.');
  return { url: response.url, extension };
}

async function downloadTemplate(itemId) {
  const response = await resolveTemplateImage(itemId);
  return verifyImage(response);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'HIRAEXPORT_DOWNLOAD_ASSET') return;
  const itemId = String(message.assetId ?? '');
  if (!/^\d{1,20}$/.test(itemId) || Number(itemId) <= 0) {
    sendResponse({ ok: false, error: 'ID aset tidak valid.' });
    return;
  }
  downloadTemplate(itemId).then(({ url, extension }) => {
    chrome.downloads.download({
      url,
      filename: `Hiraexport/${itemId}.${extension}`,
      saveAs: true,
      conflictAction: 'uniquify'
    }, downloadId => {
      const error = chrome.runtime.lastError;
      sendResponse(error || downloadId === undefined
        ? { ok: false, error: error?.message || 'Unduhan tidak dapat dimulai.' }
        : { ok: true, downloadId });
    });
  }).catch(error => sendResponse({ ok: false, error: error?.message || 'Gagal mengambil template dari Roblox.' }));
  return true;
});

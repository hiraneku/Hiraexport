const MIME_EXTENSIONS = {
  'image/png': 'png',
  'image/jpeg': 'jpg'
};

function sendDownload(assetId, sendResponse) {
  const assetUrl = `https://assetdelivery.roblox.com/v1/asset/?id=${assetId}`;
  fetch(assetUrl, { method: 'GET', credentials: 'omit', redirect: 'follow' })
    .then(async response => {
      if (!response.ok) {
        throw new Error(response.status === 401 || response.status === 403
          ? 'Roblox menolak akses ke aset ini.'
          : `Roblox gagal mengirim aset (HTTP ${response.status}).`);
      }
      const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const extension = MIME_EXTENSIONS[mime];
      if (!extension) {
        throw new Error('ID ini tidak mengembalikan gambar PNG/JPG. Tidak ada file yang disimpan. Pastikan ID yang dipakai adalah ID tekstur/template, bukan ID katalog yang tidak bisa dikirim sebagai gambar.');
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      const isPng = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
      const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
      if ((extension === 'png' && !isPng) || (extension === 'jpg' && !isJpeg)) {
        throw new Error('Roblox mengirim data yang bukan gambar valid. Unduhan dibatalkan agar file rusak tidak tersimpan.');
      }
      if (!response.url || !/^https:\/\//.test(response.url)) {
        throw new Error('URL file aman tidak tersedia dari Roblox Asset Delivery.');
      }
      return { url: response.url, extension };
    })
    .then(({ url, extension }) => {
      chrome.downloads.download({
        url,
        filename: `Hiraexport/${assetId}.${extension}`,
        saveAs: true,
        conflictAction: 'uniquify'
      }, downloadId => {
        const error = chrome.runtime.lastError;
        sendResponse(error || downloadId === undefined
          ? { ok: false, error: error?.message || 'Unduhan tidak dapat dimulai.' }
          : { ok: true, downloadId });
      });
    })
    .catch(error => sendResponse({ ok: false, error: error?.message || 'Gagal memeriksa file dari Roblox.' }));
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'HIRAEXPORT_DOWNLOAD_ASSET') return;
  const assetId = String(message.assetId ?? '');
  if (!/^\d{1,20}$/.test(assetId) || Number(assetId) <= 0) {
    sendResponse({ ok: false, error: 'ID aset tidak valid.' });
    return;
  }
  sendDownload(assetId, sendResponse);
  return true;
});

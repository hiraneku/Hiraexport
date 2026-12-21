chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'HIRAEXPORT_DOWNLOAD_TEXTURE') return;
  const itemId = String(message.itemId ?? '');
  const textureId = String(message.textureId ?? '');
  if (!/^\d{1,20}$/.test(itemId) || !/^\d{1,20}$/.test(textureId) || Number(itemId) <= 0 || Number(textureId) <= 0) {
    sendResponse({ ok: false, error: 'ID item atau tekstur tidak valid.' });
    return;
  }
  // Download via Roblox's own URL; Chrome handles any browser-managed Roblox
  // session. Hiraexport never reads or stores cookie values.
  chrome.downloads.download({
    url: `https://assetdelivery.roblox.com/v1/asset/?id=${textureId}`,
    filename: `Hiraexport/${itemId}.png`,
    saveAs: true,
    conflictAction: 'uniquify'
  }, downloadId => {
    const error = chrome.runtime.lastError;
    sendResponse(error || downloadId === undefined
      ? { ok: false, error: error?.message || 'Unduhan tidak dapat dimulai.' }
      : { ok: true, downloadId });
  });
  return true;
});

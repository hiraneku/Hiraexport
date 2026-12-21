chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'HIRAEXPORT_DOWNLOAD_ASSET') return;
  const assetId = String(message.assetId ?? '');
  if (!/^\d{1,20}$/.test(assetId) || Number(assetId) <= 0) {
    sendResponse({ ok: false, error: 'ID aset tidak valid.' });
    return;
  }
  const url = `https://assetdelivery.roblox.com/v1/asset/?id=${assetId}`;
  chrome.downloads.download({
    url,
    filename: `Hiraexport/${assetId}.png`,
    saveAs: true,
    conflictAction: 'uniquify'
  }, downloadId => {
    const error = chrome.runtime.lastError;
    if (error || downloadId === undefined) {
      sendResponse({ ok: false, error: error?.message || 'Unduhan tidak dapat dimulai.' });
      return;
    }
    sendResponse({ ok: true, downloadId });
  });
  return true;
});

const keyInput = document.querySelector('#apiKey');
const status = document.querySelector('#status');

document.querySelector('#saveKey').addEventListener('click', () => {
  const apiKey = keyInput.value.trim();
  if (apiKey.length < 16) {
    status.textContent = 'Masukkan API key yang valid.';
    return;
  }
  chrome.runtime.sendMessage({ type: 'HIRAEXPORT_SAVE_OPEN_CLOUD_KEY', apiKey }, result => {
    const error = chrome.runtime.lastError;
    status.textContent = error || !result?.ok
      ? result?.error || 'Gagal menyimpan API key.'
      : 'API key tersimpan di browser ini sampai dihapus.';
  });
});

document.querySelector('#clearKey').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'HIRAEXPORT_CLEAR_OPEN_CLOUD_KEY' }, () => {
    status.textContent = 'API key dihapus dari browser.';
  });
});

document.querySelector('#openItem').addEventListener('click', () => {
  const assetId = document.querySelector('#assetId').value.trim();
  if (!/^\d{1,20}$/.test(assetId) || Number(assetId) <= 0) {
    status.textContent = 'Masukkan ID item angka yang valid.';
    return;
  }
  chrome.tabs.create({ url: `https://www.roblox.com/catalog/${assetId}/` }, () => {
    status.textContent = 'Halaman item dibuka. Klik tombol Hiraexport di halaman itu.';
  });
});

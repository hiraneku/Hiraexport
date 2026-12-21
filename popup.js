const input = document.querySelector('#assetId');
const button = document.querySelector('#download');
const status = document.querySelector('#status');

button.addEventListener('click', () => {
  const assetId = input.value.trim();
  if (!/^\d{1,20}$/.test(assetId) || Number(assetId) <= 0) {
    status.textContent = 'Masukkan ID angka yang valid.';
    return;
  }
  button.disabled = true;
  status.textContent = 'Memulai unduhan dari Roblox Asset Delivery…';
  chrome.runtime.sendMessage({ type: 'HIRAEXPORT_DOWNLOAD_ASSET', assetId }, result => {
    button.disabled = false;
    const error = chrome.runtime.lastError;
    if (error || !result?.ok) {
      status.textContent = result?.error || 'Tidak dapat memulai unduhan.';
      return;
    }
    status.textContent = 'Unduhan dimulai. Periksa dialog unduhan browser.';
  });
});

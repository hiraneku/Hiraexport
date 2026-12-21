const input = document.querySelector('#apiKey');
const status = document.querySelector('#status');
document.querySelector('#save').addEventListener('click', () => {
  const apiKey = input.value.trim();
  if (apiKey.length < 16) { status.textContent = 'Masukkan API key yang valid.'; return; }
  chrome.runtime.sendMessage({ type: 'HIRAEXPORT_SAVE_OPEN_CLOUD_KEY', apiKey }, result => {
    const error = chrome.runtime.lastError;
    status.textContent = error || !result?.ok
      ? result?.error || 'Gagal menyimpan API key.'
      : 'API key tersimpan di browser ini sampai dihapus.';
  });
});
document.querySelector('#clear').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'HIRAEXPORT_CLEAR_OPEN_CLOUD_KEY' }, () => {
    status.textContent = 'API key dihapus dari browser.';
  });
});

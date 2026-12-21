const input = document.querySelector('#assetId');
const button = document.querySelector('#download');
const status = document.querySelector('#status');

button.addEventListener('click', () => {
  const assetId = input.value.trim();
  if (!/^\d{1,20}$/.test(assetId) || Number(assetId) <= 0) {
    status.textContent = 'Masukkan ID angka yang valid.';
    return;
  }
  chrome.tabs.create({ url: `https://www.roblox.com/catalog/${assetId}/` }, () => {
    status.textContent = 'Halaman item dibuka. Klik tombol Hiraexport di halaman untuk mengambil template.';
  });
});

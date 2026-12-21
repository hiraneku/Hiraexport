(() => {
  const SIZE = { width: 585, height: 559 };
  const input = document.querySelector('#source');
  const fit = document.querySelector('#fit');
  const guide = document.querySelector('#guide');
  const canvas = document.querySelector('#canvas');
  const ctx = canvas.getContext('2d', { alpha: true });
  const download = document.querySelector('#download');
  const empty = document.querySelector('#empty');
  const status = document.querySelector('#status');
  let sourceImage = null;
  let fileName = 'classic-shirt';

  function draw() {
    ctx.clearRect(0, 0, SIZE.width, SIZE.height);
    if (sourceImage) {
      const sw = sourceImage.naturalWidth;
      const sh = sourceImage.naturalHeight;
      let dw = SIZE.width, dh = SIZE.height;
      if (fit.value !== 'stretch') {
        const scale = fit.value === 'contain' ? Math.min(SIZE.width / sw, SIZE.height / sh) : Math.max(SIZE.width / sw, SIZE.height / sh);
        dw = sw * scale;
        dh = sh * scale;
      }
      ctx.drawImage(sourceImage, (SIZE.width - dw) / 2, (SIZE.height - dh) / 2, dw, dh);
      empty.hidden = true;
      download.disabled = false;
      status.textContent = `${sourceImage.naturalWidth} × ${sourceImage.naturalHeight} → ${SIZE.width} × ${SIZE.height}. File tetap berada di perangkatmu.`;
    } else {
      empty.hidden = false;
      download.disabled = true;
      status.textContent = 'Pilih file gambar untuk memulai.';
    }
    if (guide.checked) {
      ctx.save();
      ctx.strokeStyle = '#6574ff';
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.strokeRect(1, 1, SIZE.width - 2, SIZE.height - 2);
      ctx.restore();
    }
  }

  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      status.textContent = 'Pilih file PNG, JPG, atau WEBP.';
      return;
    }
    const image = new Image();
    image.onload = () => {
      sourceImage = image;
      fileName = (file.name.replace(/\.[^.]+$/, '').replace(/[^a-z0-9_-]+/gi, '-') || 'classic-shirt');
      draw();
      URL.revokeObjectURL(image.src);
    };
    image.onerror = () => { status.textContent = 'Gambar tidak dapat dibuka.'; };
    image.src = URL.createObjectURL(file);
  });
  fit.addEventListener('change', draw);
  guide.addEventListener('change', draw);
  download.addEventListener('click', () => {
    if (!sourceImage) return;
    canvas.toBlob(blob => {
      if (!blob) { status.textContent = 'Gagal menyiapkan PNG.'; return; }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${fileName}-585x559.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = 'PNG berhasil disiapkan untuk diunduh.';
    }, 'image/png');
  });
  draw();
})();

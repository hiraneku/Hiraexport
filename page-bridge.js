// Runs in the Roblox page's main world so its same-origin request can use the
// browser-managed Roblox session. It never reads or exports cookie values.
window.addEventListener('message', async event => {
  const request = event.data;
  if (event.source !== window || request?.source !== 'hiraexport-extension' || request?.type !== 'resolve-classic-template') return;
  const assetId = String(request.assetId ?? '');
  if (!/^\d{1,20}$/.test(assetId) || Number(assetId) <= 0) return;
  let result;
  try {
    const response = await fetch(`https://assetdelivery.roblox.com/v1/asset/?id=${encodeURIComponent(assetId)}`, {
      credentials: 'include',
      redirect: 'follow'
    });
    const body = await response.text();
    result = {
      ok: response.ok,
      status: response.status,
      body: response.ok ? body.slice(0, 250000) : ''
    };
  } catch {
    result = { ok: false, error: 'Roblox asset request could not be completed from this page.' };
  }
  window.postMessage({
    source: 'hiraexport-extension',
    type: 'classic-template-result',
    requestId: request.requestId,
    result
  }, window.location.origin);
});

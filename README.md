# Hiraexport

A Chrome/Edge Manifest V3 extension prototype. On a Roblox catalog page it detects the item ID and offers a template download, ID copy, and public preview. It uses Roblox Open Cloud Asset Delivery with an API key supplied locally by the user. An optional local editor can fit an image you own to a 585 × 559 PNG canvas.

## Important limitations

The extension resolves the item and linked classic clothing texture through Roblox's Open Cloud Asset Delivery API, then downloads from Roblox's signed CDN location. Roblox requires an Open Cloud API key for Asset Delivery. Create one with the `legacy-asset:manage` scope. Enter it in the extension popup; it is held in `chrome.storage.session` (cleared when the browser session ends or the extension reloads) and sent only to `apis.roblox.com`. It is not written into the extension ZIP or sent to a Hiraexport-operated server. Never paste the key in chat or commit it. The extension does not use a third-party proxy or upload anything to Roblox. Only retrieve assets you own or are authorized to use. Hiraexport is independent and is not affiliated with Roblox Corporation.

## Load locally

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Choose **Load unpacked** and select this repository folder.
3. In the extension popup, enter your Open Cloud API key and choose **Gunakan untuk sesi ini**.
4. Open a Roblox classic clothing catalog page and click **Download template** on the Hiraexport card.

The key must have Roblox's `legacy-asset:manage` permission. Hiraexport never reads Roblox login cookies. The key is stored only in extension session storage and is sent to Roblox Open Cloud.

# Hiraexport

A Chrome/Edge Manifest V3 extension prototype. On a Roblox catalog page it detects the catalog ID and offers a template download, ID copy, and public preview. The popup can open a catalog item by ID. An optional local editor can fit an image you own to a 585 × 559 PNG canvas.

## Important limitations

For classic clothing, the catalog item's Roblox XML can include a `ShirtTemplate`, `PantsTemplate`, or `Graphic` URL. The page helper reads that XML from Roblox Asset Delivery in the Roblox page context (so the browser can use its Roblox session), extracts the linked texture ID, then asks Chrome's download manager to request the image from Asset Delivery. It does not read or store cookie values, and it does not send session data to a Hiraexport server. Roblox may still deny access or change this legacy endpoint; this prototype has not yet been verified against every catalog item. It does not use a third-party proxy or upload anything to Roblox. Only retrieve assets you own or are authorized to use. Hiraexport is independent and is not affiliated with Roblox Corporation.

## Load locally

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Choose **Load unpacked** and select this repository folder.
3. Open a Roblox catalog clothing item page. A Hiraexport card appears on supported catalog URLs.

No backend or cookie-reading permission is used. Sign in to Roblox in the browser if Roblox requires it to deliver the asset; the browser manages its own session. The extension requests only Roblox catalog/asset pages and the public thumbnail endpoint.

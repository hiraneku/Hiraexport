# Hiraexport

A Chrome/Edge Manifest V3 extension prototype. On a Roblox catalog page it detects the catalog ID; you can request the corresponding asset through Roblox Asset Delivery, copy its ID, or open its public preview. The popup also accepts an ID manually. An optional local editor can fit an image you own to a 585 × 559 PNG canvas.

## Important limitations

For classic clothing, Roblox Asset Delivery can return XML describing the item rather than the actual image. Hiraexport reads the `ShirtTemplate`, `PantsTemplate`, or `Graphic` content URL, requests that texture asset, validates the PNG/JPG bytes, and only then starts the download. Be signed in to Roblox in the browser: requests go directly to Roblox with the browser's existing session where needed. Hiraexport never reads, stores, or sends cookie values to a Hiraexport server. This is the intended template extraction flow; other asset types, unavailable/private assets, or changed Roblox responses may still fail with a message. The extension does not bypass access controls, use a third-party proxy, or upload anything to Roblox. Only retrieve assets you own or are authorized to access/use. The catalog thumbnail is only a rendered preview. The local editor merely reformats an image you provide; it does not map clothing photos into UV regions. Hiraexport is independent and is not affiliated with Roblox Corporation.

## Load locally

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Choose **Load unpacked** and select this repository folder.
3. Open a Roblox catalog clothing item page. A Hiraexport card appears on supported catalog URLs.

No backend, login, cookies, or account permissions are used. The extension only accesses Roblox catalog pages and the public asset-thumbnail endpoint.

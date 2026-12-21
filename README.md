# Hiraexport

A Chrome/Edge Manifest V3 extension prototype. On a Roblox catalog page it detects the catalog ID; you can request the corresponding asset through Roblox Asset Delivery, copy its ID, or open its public preview. The popup also accepts an ID manually. An optional local editor can fit an image you own to a 585 × 559 PNG canvas.

## Important limitations

Asset Delivery is Roblox's own delivery endpoint. Hiraexport now checks that the response is actually a valid PNG/JPG before starting a download, to avoid saving an error response as a broken `.png`. If the item ID resolves to XML, a non-image, or an access/availability error, the download is stopped and the popup explains why. This still does not resolve a catalog clothing ID to its underlying texture ID in every case, and cannot promise every catalog item yields an editable classic template. It does not bypass access controls, use a proxy, or upload anything to Roblox. Only retrieve assets you own or are authorized to access/use. The catalog thumbnail is only a rendered preview. The local editor merely reformats an image you provide; it does not map clothing photos into UV regions. Hiraexport is independent and is not affiliated with Roblox Corporation.

## Load locally

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Choose **Load unpacked** and select this repository folder.
3. Open a Roblox catalog clothing item page. A Hiraexport card appears on supported catalog URLs.

No backend, login, cookies, or account permissions are used. The extension only accesses Roblox catalog pages and the public asset-thumbnail endpoint.

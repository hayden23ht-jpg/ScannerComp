# ScanGuard

Phone-first PriceCharting deal scanner.

## Vercel setup

1. Upload this ZIP to GitHub.
2. Import the GitHub repo into Vercel.
3. In Vercel, add Environment Variable:

PRICECHARTING_TOKEN = your PriceCharting API key

4. Redeploy.
5. Open the Vercel URL on iPhone.
6. Safari → Share → Add to Home Screen.

## Correct file structure

app/page.js
app/layout.js
app/globals.css
app/api/pricecharting/route.js
public/icon.svg
public/manifest.json
package.json
next.config.js

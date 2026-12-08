# BMO Statement Reconciler

A small, **fully client-side** web tool that reconciles a **BMO business bank statement (PDF)** against an **accounting reconciliation export (CSV)** and produces a formatted **Excel workbook** listing:

- what is **on the bank statement but not in the books**, and
- what is **in the books but not on the statement** (outstanding / cleared-but-not-on-statement),
- a **cheque-by-cheque** reconciliation, and
- a **Cleared vs Software** tie-out sheet.

Everything runs in the browser. **No file is ever uploaded** to any server — the PDF, CSV and the resulting Excel never leave your device.

---

## Deploy on GitHub Pages (2 minutes)

1. Create a new repository on GitHub, e.g. `bmo-reconciler`.
2. Upload **all files in this folder** (keep the `vendor/` folder):
   ```
   index.html
   styles.css
   app.js
   core.js
   package.json
   .nojekyll
   README.md
   vendor/pdf.min.js
   vendor/pdf.worker.min.js
   vendor/xlsx.full.min.js
   ```
   (`.nojekyll` tells GitHub Pages to serve the files as-is.)
3. In the repo: **Settings → Pages → Build and deployment**
   - Source: **Deploy from a branch**
   - Branch: **main** / **/(root)**
   - Save.
4. Wait ~1 minute. Your tool will be live at:
   `https://<your-username>.github.io/bmo-reconciler/`

You can now open that URL from any device/browser and use it.

> The `.nojekyll` file and the `vendor/` folder are required. Do not rename the `vendor` files.

---

## How to use

1. Open the tool.
2. Drop the **BMO statement PDF** into the left box.
3. Drop the **reconciliation CSV** into the right box.
4. Click **Reconcile & build Excel**.
5. Review the on-page summary, then click **Download Excel**.

The downloaded file is named like `BGL_Reconciliation_CAD_38581985744_Oct2026.xlsx`.

### Generated workbook sheets

| Sheet | What it contains |
| --- | --- |
| **Summary** | Statement totals, software balances, matched counts, and the two discrepancy totals. |
| **Statement All** | Every statement transaction with status: `CLEARED`, `OUTSTANDING`, or `NOT IN BOOKS`. |
| **In Bank Not In Books** | Statement lines that have no matching book entry. |
| **In Books Not In Bank** | Book entries that are not on the statement (incl. stale/outstanding items and cleared-but-not-on-statement). |
| **Cheque Recon** | Cheque-by-cheque: book date/amount vs statement date/amount and status. |
| **Cleared vs Software** | (Only when the CSV has a Cleared section) software cleared counts/totals vs what matched on the statement, with differences. |

---

## What it supports

- **BMO business account statements** in PDF form (running-balance layout), CAD or USD.
- **Accounting reconciliation export** CSV with any of these sections:
  - `Outstanding Checks`, `Outstanding Deposits`, `Outstanding Other Entries`
  - `... *xxxx Cleared Checks/Withdrawals`, `... *xxxx Cleared Deposits`

### Verification / accuracy

The parser **reconstructs every transaction from the running balance** and then checks that

```
opening + total credits − total debits = closing
```

If the numbers don't tie, the tool refuses to guess — you'll see an error instead of a wrong report. It has been validated against real BGL statements for July–October 2026 (CAD account `3858 1985-744`, USD account `3858 4788-315`), reproducing the statement debits, credits and closing balances to the penny.

### Matching rules

- **Cheques** with a real cheque number are matched by **number + amount**.
- **Cleared** deposits/checks are matched by **amount + direction + a 10-day date window**.
- **Outstanding** items are matched by **amount + direction + a 5-day date window**, and cheque-like items additionally require compatible wording to avoid false matches with equal-amount recurring payments.

---

## Run locally (optional)

ES modules need to be served over HTTP (opening `index.html` from `file://` won't work). From this folder:

```bash
python -m http.server 8080
# then open http://localhost:8080
```

or any static file server.

---

## Privacy

- No backend, no analytics, no network calls.
- All PDF parsing (`pdf.js`) and Excel generation (`SheetJS`) run locally in the browser.
- File contents are processed in memory only.

---

## Credits

- [pdf.js](https://mozilla.github.io/pdf.js/) (Mozilla) — PDF text extraction
- [SheetJS](https://sheetjs.com/) — Excel (`.xlsx`) generation

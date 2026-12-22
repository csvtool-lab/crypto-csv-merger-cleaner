# crypto-csv-merger-cleaner
![Demo](./demo.gif)
Live tool: https://csvtool-lab.github.io/crypto-csv-merger-cleaner/

A pure client-side single-page web tool (`index.html` + `app.js` + `style.css`) for merging, deduplicating, normalizing, and summarizing crypto exchange CSV statements directly in your browser.

> **100% Local Processing — No wallet connection, no private keys, files never leave your browser.**

---

## 5 CSV Problems Solved

1. **Duplicate imports across overlapping exports**
   Drag and drop multiple `.csv` files to merge them and automatically deduplicate rows using `TxHash + UTC Time (to the second) + Coin + Normalized Amount`. Displays raw rows, duplicates removed, and valid clean rows at the top, with an expandable audit list of removed duplicates.
2. **Inconsistent column headers across exchanges**
   Auto-maps common headers such as Binance (`UTC_Time`, `Operation`, `Coin`, `Change`, `Fee`, `Fee_Coin`, `TxHash`) and OKX (`Time`, `Type`, `Currency`, `Amount`, `Fee`, `Fee Currency`, `TxHash`). Every loaded file provides manual dropdown overrides that recalculate results instantly.
3. **Fees mixed with net changes**
   Uses exact `BigInt` decimal arithmetic to aggregate **Net Change** and **Total Fee** separately by asset. Cross-currency fee payments (e.g., paying fees in `BNB` or `OKB` while trading `BTC` or `ETH`) are tracked in their own fee-asset row rather than mixed into the traded coin.
4. **Garbled text when opening CSVs in Excel**
   Exports standard UTF-8 CSV files prefixed with a BOM (`\uFEFF`) so Microsoft Excel opens them cleanly. Free export includes up to the first 50 cleaned rows (`Export CSV (UTF-8 BOM)` when `<= 50` rows, `Export First 50 Rows (Free)` when `> 50` rows).
5. **Inconsistent timestamp formats**
   Parses ISO strings, millisecond fractions, timezone suffixes (`Z`, `UTC`, `GMT`, `+08:00`, etc.), slash-delimited dates, and Unix timestamps (10-digit seconds or 13-digit milliseconds), standardizing everything to `YYYY-MM-DD HH:MM:SS` sorted ascending or descending (display timezone toggleable between `UTC` and `UTC+8`, while deduplication always uses UTC).

---

## Privacy Promise

- Zero backend servers, APIs, databases, or third-party CDNs.
- Zero wallet connections, private keys, or exchange API keys.
- Zero login, analytics, or telemetry.
- All file decoding (UTF-8 with GBK fallback), parsing, deduplication, aggregation, and export run strictly in browser memory.

---

## How to Open Locally

No installation or build step is required:

1. Download or clone this folder.
2. Double-click `index.html` to open it in any modern browser (Chrome, Edge, Firefox, Safari).
3. Drag and drop both sample files included in this repo to verify immediately:
   - `sample_binance.csv` (12 rows, Binance-style headers, internal duplicates, BNB/USDT fees, `Z`/`UTC`/`/` timestamps)
   - `sample_okx.csv` (12 rows, OKX-style headers, negative fee signs, OKB fees, `+08:00` timestamps, 1 internal duplicate + 2 cross-exchange duplicates matching Binance)

Expected result for the two sample files: **24** raw rows, **5** duplicates removed, **19** valid clean rows across **6** assets (`BNB`, `BTC`, `ETH`, `OKB`, `SOL`, `USDT`).

---

## Calculation Notes

- **Net Change** is the exact sum of the mapped `Amount / Change` column as reported in each CSV. Fees are **not** subtracted or added on top—whether a same-currency fee is already reflected in `Net Change` depends on your exchange's CSV convention.
- **Total Fee** is summed separately by fee currency using absolute values (`|Fee|`) to normalize positive/negative fee conventions across exchanges.
- Each row in the cleaned detail table represents a single exchange **ledger leg** (for example, one spot trade typically appears as two separate rows: base asset and quote asset).

---

## Supported vs. Unsupported Scope

**Supported**
- Pure client-side merging and cleaning of exchange CSV exports (Binance, OKX, and custom headers via manual mapping).
- Exact decimal totals and cross-currency fee separation by asset.
- Timestamp normalization (`UTC` / `UTC+8`) and sorting.
- Free UTF-8 BOM CSV export (first 50 rows).

**Not Supported (Out of Scope)**
- No backend server, cloud sync, user accounts, or payment gateway.
- No live exchange API sync, wallet connection, or on-chain transaction fetching.
- No fiat price lookups, cost-basis/tax-lot calculation (FIFO/LIFO/HIFO), or capital gains reports.
- No automatic double-entry trade pairing or transfer-matching across wallets.
- Full-dataset export (> 50 rows) requires a one-time unlock: **5 USDT (One-Time Unlock)** via **USDT on Arbitrum One** (`0x488935465b40f14EEfD97FD33E0931EdA8b8E822`). After sending, email your TxHash to `csvtoollab@proton.me` to receive the full-export version. Digital tool purchases are final.

---

## License / Disclaimer

Always review cleaned and exported CSV files against your original exchange statements before accounting or tax filing.

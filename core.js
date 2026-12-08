// BMO Statement <-> Accounting CSV reconciliation core.
// Pure JS (no external deps). Works in the browser and in Node.

export const MONTHS = {
  Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5,
  Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11,
};
const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const NUMRE = /^-?\$?\d[\d,]*\.\d{2}$/;

export function parseNum(s) {
  if (s === null || s === undefined) return NaN;
  let t = String(s).trim().replace(/\$/g, "").replace(/,/g, "").replace(/\s/g, "");
  if (t === "" || t === "." || t === "-" || t === "-.") return 0;
  const v = parseFloat(t);
  return isNaN(v) ? NaN : v;
}

function round2(v) {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

// ---------- PDF text -> lines (uses a passed pdf.js module) ----------
export async function extractLinesFromPdf(pdfjsLib, data) {
  const doc = await pdfjsLib.getDocument({
    data,
    useWorkerFetch: false,
    isEvalSupported: false,
    useSystemFonts: false,
  }).promise;
  const lines = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const rows = new Map();
    for (const it of tc.items) {
      if (it.str === undefined || it.str === "") continue;
      const y = Math.round(it.transform[5] * 2) / 2;
      const x = it.transform[4];
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push({ x, s: it.str });
    }
    const ys = [...rows.keys()].sort((a, b) => b - a);
    for (const y of ys) {
      const cells = rows.get(y).sort((a, b) => a.x - b.x);
      const line = cells.map((c) => c.s).join(" ").replace(/\s+/g, " ").trim();
      if (line) lines.push(line);
    }
  }
  return lines;
}

// ---------- Metadata ----------
export function detectMeta(lines) {
  const text = lines.join("\n");
  let currency = "CAD";
  if (/US\$\s*Business|Business Current Account|\(USD\)|\bUSD\b|US \$ Business/i.test(text)) currency = "USD";
  if (/#\s*3858\s*4788-315/.test(text)) currency = "USD";
  if (/#\s*3858\s*1985-744/.test(text)) currency = "CAD";

  let accountNum = "";
  const am = text.match(/#\s*(\d{4}\s*\d{4}-\d{3})/);
  if (am) accountNum = am[1].replace(/\s+/g, " ");

  let periodEnd = null;
  let endMonth = null, endDay = null, endYear = null;
  const pm = text.match(/period ending\s+([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/i);
  if (pm) {
    const mn = pm[1].slice(0, 3);
    const mi = MONTHS[mn.charAt(0).toUpperCase() + mn.slice(1).toLowerCase()] ?? MONTHS[pm[1].slice(0, 3)];
    endYear = parseInt(pm[3], 10);
    endDay = parseInt(pm[2], 10);
    endMonth = mi;
    if (endMonth !== undefined && endMonth !== null && !isNaN(endMonth)) {
      periodEnd = new Date(Date.UTC(endYear, endMonth, endDay));
    }
  }
  return { currency, accountNum, periodEnd, endYear, endMonth, endDay, text };
}

function dateFromMonthDay(monStr, dayStr, meta) {
  const key = monStr.charAt(0).toUpperCase() + monStr.slice(1).toLowerCase();
  const mi = MONTHS[key];
  if (mi === undefined) return null;
  const day = parseInt(dayStr, 10);
  let year = meta.endYear ?? new Date().getUTCFullYear();
  let d = new Date(Date.UTC(year, mi, day));
  if (meta.periodEnd && d.getTime() > meta.periodEnd.getTime() + 5 * 86400000) {
    d = new Date(Date.UTC(year - 1, mi, day));
  }
  return d;
}

export function parseDateGeneric(s) {
  if (!s) return null;
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    let y = +m[3];
    if (y < 100) y += 2000;
    return new Date(Date.UTC(y, +m[1] - 1, +m[2]));
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? null : new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
}

export function fmtDate(d) {
  if (!d) return "";
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function dayDiff(a, b) {
  if (!a || !b) return Infinity;
  return Math.round((a.getTime() - b.getTime()) / 86400000);
}

function extractChequeNo(desc) {
  if (!desc) return null;
  let m = desc.match(/NO\.?\s*(\d{3,})/i);
  if (m) return m[1];
  m = desc.match(/Cheque[^0-9]*?(\d{4,})/i);
  if (m) return m[1];
  return null;
}

const STOPWORDS = new Set(["payment", "deposit", "transfer", "cheque", "check", "account", "withdrawal", "settlement", "authorized", "authoried"]);

function significantTokens(txt) {
  return String(txt || "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 4 && !/^\d+$/.test(t) && !STOPWORDS.has(t));
}

function entryCategory(txt) {
  const t = String(txt || "").toLowerCase();
  if (/wire/.test(t)) return "wire";
  if (/pre-?author|preauth|\bpap\b/.test(t)) return "pap";
  if (/direct deposit|\bdeposit\b/.test(t)) return "deposit";
  if (/transfer|\btfr\b/.test(t)) return "transfer";
  if (/cheque|\bcheck\b/.test(t)) return "cheque";
  if (/\beft\b|deft/.test(t)) return "eft";
  if (/returned|\bnsf\b/.test(t)) return "nsf";
  return null;
}

// Can a book entry be the same transaction as a statement line, based on wording?
function descriptionsCompatible(book, stmtLine) {
  const cb = entryCategory(book.desc + " " + book.tran);
  const cs = entryCategory(stmtLine.desc);
  if (cb && cs) return cb === cs;
  const tb = new Set([...significantTokens(book.desc), ...significantTokens(book.tran)]);
  for (const t of significantTokens(stmtLine.desc)) if (tb.has(t)) return true;
  return false;
}

// ---------- Statement parser ----------
export function parseStatement(lines, meta) {
  const txns = [];
  let opening = null;
  let prev = null;
  const DATE_START = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{1,2})\b/;

  for (let raw of lines) {
    if (/Closing totals/i.test(raw)) break;
    const line = raw.trim();
    const m = line.match(DATE_START);
    if (!m) continue;

    const isOpening = /opening balance/i.test(line);
    const tokens = line.split(/\s+/);

    if (isOpening) {
      const lastTok = tokens[tokens.length - 1];
      if (NUMRE.test(lastTok)) {
        opening = parseNum(lastTok);
        prev = opening;
      }
      continue;
    }

    const last = tokens[tokens.length - 1];
    const second = tokens[tokens.length - 2];
    if (!NUMRE.test(last) || !NUMRE.test(second)) continue; // wrapped/noise line

    const balance = parseNum(last);
    const amount = Math.abs(parseNum(second));
    const desc = tokens.slice(2, tokens.length - 2).join(" ").trim();

    let dir = "IN";
    if (prev !== null) {
      const delta = balance - prev;
      dir = delta < 0 ? "OUT" : "IN";
    }
    const stmtDate = dateFromMonthDay(m[1], m[2], meta);
    txns.push({
      date: stmtDate,
      dateStr: fmtDate(stmtDate),
      desc,
      amount: round2(amount),
      dir,
      chk: extractChequeNo(desc),
      balance,
    });
    prev = balance;
  }

  let totalDebits = 0, totalCredits = 0, debitCount = 0, creditCount = 0;
  for (const t of txns) {
    if (t.dir === "OUT") { totalDebits += t.amount; debitCount++; }
    else { totalCredits += t.amount; creditCount++; }
  }

  return {
    opening,
    closing: prev,
    txns,
    totalDebits: round2(totalDebits),
    totalCredits: round2(totalCredits),
    debitCount,
    creditCount,
  };
}

// ---------- CSV parser ----------
export function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const n = text.length;
  // strip BOM
  if (text.charCodeAt(0) === 0xfeff) i = 1;
  while (i < n) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"') { inQuotes = true; i++; continue; }
    if (c === ",") { row.push(field); field = ""; i++; continue; }
    if (c === "\r") { i++; continue; }
    if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; i++; continue; }
    field += c; i++;
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const KNOWN_TYPES = new Set(["Check", "Deposit", "GL"]);

export function parseBooks(csvText) {
  const rows = parseCSV(csvText);
  const books = [];
  let section = null;
  const clearedSummary = { CLR_CHK: null, CLR_DEP: null };
  const csv = { statementBalance: null, adjusted: null, gl: null, net: null };

  for (const r of rows) {
    const c0 = (r[0] ?? "").trim();
    const joined = r.map((x) => (x ?? "").trim()).join(" ");
    const j = joined.toLowerCase();

    // section headers
    if (j.includes("cleared checks/withdrawals") || j.includes("cleared checks / withdrawals")) { section = "CLR_CHK"; continue; }
    if (j.includes("cleared deposits")) { section = "CLR_DEP"; continue; }
    if (c0 === "Outstanding Checks") { section = "OUT_CHK"; continue; }
    if (c0 === "Outstanding Deposits") { section = "OUT_DEP"; continue; }
    if (c0 === "Outstanding Other Entries") { section = "OUT_OTH"; continue; }

    // summary value rows
    if (/statement balance/i.test(joined)) {
      const v = parseNum(r[r.length - 1]);
      if (!isNaN(v) && v !== 0) csv.statementBalance = v;
      else if (!isNaN(v) && csv.statementBalance === null) csv.statementBalance = v;
      continue;
    }
    if (/adjusted balance/i.test(joined)) { csv.adjusted = parseNum(r[r.length - 1]); continue; }
    if (/gl bank balance/i.test(joined)) { csv.gl = parseNum(r[r.length - 1]); continue; }
    if (/net difference/i.test(joined)) { csv.net = parseNum(r[r.length - 1]); continue; }

    // cleared count/total rows like: ,,Count,63,,Total,,923619.06
    const cntIdx = r.findIndex((x) => (x ?? "").trim() === "Count");
    if (cntIdx >= 0) {
      const firstNumAfter = (start) => {
        for (let k = start + 1; k < r.length; k++) {
          const t = (r[k] ?? "").trim();
          if (t === "") continue;
          const v = parseNum(t);
          if (!isNaN(v)) return v;
        }
        return NaN;
      };
      const count = firstNumAfter(cntIdx);
      const totIdx = r.findIndex((x) => (x ?? "").trim() === "Total");
      const total = totIdx >= 0 ? firstNumAfter(totIdx) : NaN;
      if (section === "CLR_CHK" || section === "CLR_DEP") {
        clearedSummary[section] = { count, total };
      }
      continue;
    }

    // data rows
    if (!section) continue;
    if (!KNOWN_TYPES.has(c0)) continue;

    const tran = (r[1] ?? "").trim();
    const dateStr = (r[2] ?? "").trim();
    const desc = (r[3] ?? "").trim();
    const cur = (r[4] ?? "").trim();
    const amt = parseNum(r[5]);
    let conv = parseNum(r[6]);
    if (isNaN(conv)) conv = amt;
    if (isNaN(amt) && isNaN(conv)) continue;

    let credit;
    if (section === "CLR_CHK" || section === "OUT_CHK") credit = false;
    else if (section === "CLR_DEP" || section === "OUT_DEP") credit = true;
    else credit = conv >= 0; // GL / other: sign decides (CAD->USD transfers negative, USD incoming positive)

    const signedAmt = isNaN(conv) ? amt : conv;
    const chkNum = /^\d{3,}$/.test(tran) ? tran : extractChequeNo(desc);

    books.push({
      sec: section,
      type: c0,
      tran,
      date: parseDateGeneric(dateStr),
      dateStr,
      desc,
      cur,
      amt: round2(Math.abs(signedAmt)),
      signed: round2(signedAmt),
      credit,
      chk: chkNum,
      matched: false,
      matchInfo: null,
    });
  }

  return { books, clearedSummary, csv };
}

// ---------- Reconciliation / matching ----------
function bookDir(b) {
  return b.credit ? "IN" : "OUT";
}

export function reconcile(stmt, books, meta) {
  const S = stmt.txns;
  const usedS = new Array(S.length).fill(false);
  for (const b of books) { b.matched = false; b.matchInfo = null; }

  const isCheckBook = (b) => b.sec === "CLR_CHK" || b.sec === "OUT_CHK";
  const isClearedBook = (b) => b.sec === "CLR_CHK" || b.sec === "CLR_DEP";

  function markMatch(b, si, how) {
    b.matched = true;
    usedS[si] = true;
    const s = S[si];
    s._matchBook = b;
    s._matchHow = how;
    s._status = isClearedBook(b) ? "CLEARED" : "OUTSTANDING";
    b.matchInfo = { si, stmtDate: s.dateStr, stmtAmount: s.amount, how };
  }

  const AMT = 0.02;

  // 1) cheque number + amount (CLR and OUT checks)
  for (const b of books) {
    if (b.matched) continue;
    if (!isCheckBook(b) || !b.chk) continue;
    let best = -1, bestDiff = Infinity;
    for (let si = 0; si < S.length; si++) {
      if (usedS[si]) continue;
      const s = S[si];
      if (s.dir !== "OUT") continue;
      if (s.chk !== b.chk) continue;
      if (Math.abs(s.amount - b.amt) > AMT) continue;
      const dd = Math.abs(dayDiff(s.date, b.date));
      if (dd < bestDiff) { bestDiff = dd; best = si; }
    }
    if (best >= 0) markMatch(b, best, "cheque #" + b.chk);
  }

  // 2) cleared amount + date (10 day window)
  for (const b of books) {
    if (b.matched) continue;
    if (!isClearedBook(b)) continue;
    let best = -1, bestDiff = Infinity;
    for (let si = 0; si < S.length; si++) {
      if (usedS[si]) continue;
      const s = S[si];
      if (s.dir !== bookDir(b)) continue;
      if (Math.abs(s.amount - b.amt) > AMT) continue;
      const dd = Math.abs(dayDiff(s.date, b.date));
      if (dd > 10) continue;
      if (dd < bestDiff) { bestDiff = dd; best = si; }
    }
    if (best >= 0) markMatch(b, best, "amount+date");
  }

  // 3) outstanding amount + date (5 day window)
  for (const b of books) {
    if (b.matched) continue;
    const isOut = b.sec === "OUT_CHK" || b.sec === "OUT_DEP" || b.sec === "OUT_OTH";
    if (!isOut) continue;
    // A cheque that has a real cheque number is matched ONLY by that number
    // (step 1). If it has no number (e.g. tran "wire"/"eft") it can match by
    // amount+date, but only when the wording is compatible, to avoid matching
    // e.g. a $2,000 PAP fee against an unrelated $2,000 outstanding item.
    const needsWording = b.sec === "OUT_CHK" && !/^\d{3,}$/.test(b.tran || "");
    let best = -1, bestDiff = Infinity;
    for (let si = 0; si < S.length; si++) {
      if (usedS[si]) continue;
      const s = S[si];
      if (s.dir !== bookDir(b)) continue;
      if (Math.abs(s.amount - b.amt) > AMT) continue;
      if (needsWording && !descriptionsCompatible(b, s)) continue;
      const dd = Math.abs(dayDiff(s.date, b.date));
      if (dd > 5) continue;
      if (dd < bestDiff) { bestDiff = dd; best = si; }
    }
    if (best >= 0) markMatch(b, best, "amount+date");
  }

  // finalise statement rows
  for (let si = 0; si < S.length; si++) {
    if (!usedS[si]) {
      S[si]._status = "NOT IN BOOKS";
      S[si]._matchBook = null;
    }
  }

  // aggregates
  const notInBooks = S.filter((s) => s._status === "NOT IN BOOKS");
  const notInBooksOut = round2(notInBooks.filter((s) => s.dir === "OUT").reduce((a, s) => a + s.amount, 0));
  const notInBooksIn = round2(notInBooks.filter((s) => s.dir === "IN").reduce((a, s) => a + s.amount, 0));

  const unmatchedBooks = books.filter((b) => !b.matched);
  const booksNotInBank = unmatchedBooks;
  const booksNotInBankTotal = round2(unmatchedBooks.reduce((a, b) => a + Math.abs(b.signed), 0));
  const clearedAnomaly = unmatchedBooks.filter((b) => isClearedBook(b));
  const outstandingCarried = unmatchedBooks.filter((b) => !isClearedBook(b));

  const matchedCleared = books.filter((b) => b.matched && isClearedBook(b));
  const matchedOutstanding = books.filter((b) => b.matched && !isClearedBook(b));

  return {
    stmt: S,
    books,
    meta,
    usedS,
    notInBooks,
    notInBooksOut,
    notInBooksIn,
    unmatchedBooks,
    booksNotInBank,
    booksNotInBankTotal,
    clearedAnomaly,
    outstandingCarried,
    matchedCleared,
    matchedOutstanding,
  };
}

// ---------- High level convenience ----------
export function runAll(lines, csvText) {
  const meta = detectMeta(lines);
  const stmt = parseStatement(lines, meta);
  const { books, clearedSummary, csv } = parseBooks(csvText);
  const result = reconcile(stmt, books, meta);

  result.stmtOpening = stmt.opening;
  result.stmtClosing = stmt.closing;
  result.totalDebits = stmt.totalDebits;
  result.totalCredits = stmt.totalCredits;
  result.debitCount = stmt.debitCount;
  result.creditCount = stmt.creditCount;
  result.txnCount = stmt.txns.length;
  result.csv = csv;
  result.clearedSummary = clearedSummary;
  result.periodEndDate = meta.periodEnd;
  result.meta = meta;
  result.meta.periodEndStr = meta.periodEnd ? fmtDate(meta.periodEnd) : "";
  result.meta.label = `${meta.currency}_${(meta.accountNum || "").replace(/\s+/g, "")}_${meta.periodEnd ? MONTH_NAMES[meta.periodEnd.getUTCMonth()] + meta.periodEnd.getUTCFullYear() : ""}`;
  return result;
}

// ---------- Workbook builder (uses passed SheetJS XLSX) ----------
export function buildWorkbook(XLSX, result, filesInfo = {}) {
  const wb = XLSX.utils.book_new();
  const M = result.meta;

  const addSheet = (name, aoa, opts = {}) => {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    if (opts.widths) ws["!cols"] = opts.widths.map((w) => ({ wch: w }));
    if (opts.freeze) ws["!freeze"] = opts.freeze;
    XLSX.utils.book_append_sheet(wb, ws, name);
    return ws;
  };

  const money = (v) => (typeof v === "number" ? v : v);
  const dstr = (b) => (b.date ? fmtDate(b.date) : b.dateStr || "");

  // ---- Summary ----
  const sum = [];
  sum.push(["BMO BANK RECONCILIATION SUMMARY"]);
  sum.push([]);
  sum.push(["Account", M.accountNum || ""]);
  sum.push(["Currency", M.currency || ""]);
  sum.push(["Period ending", M.periodEndStr || ""]);
  sum.push(["Bank statement file", filesInfo.pdfName || ""]);
  sum.push(["Accounting CSV file", filesInfo.csvName || ""]);
  sum.push([]);
  sum.push(["BANK STATEMENT", ""]);
  sum.push(["Opening balance", result.stmtOpening]);
  sum.push(["Closing balance", result.stmtClosing]);
  sum.push([`Total debits (${result.debitCount})`, result.totalDebits]);
  sum.push([`Total credits (${result.creditCount})`, result.totalCredits]);
  sum.push(["Transactions", result.txnCount]);
  sum.push([]);
  sum.push(["ACCOUNTING SOFTWARE (from CSV)", ""]);
  sum.push(["Statement balance", result.csv.statementBalance]);
  sum.push(["Adjusted balance", result.csv.adjusted]);
  sum.push(["GL bank balance", result.csv.gl]);
  sum.push(["Net difference", result.csv.net]);
  if (result.clearedSummary.CLR_CHK)
    sum.push([`Cleared checks (${result.clearedSummary.CLR_CHK.count})`, result.clearedSummary.CLR_CHK.total]);
  if (result.clearedSummary.CLR_DEP)
    sum.push([`Cleared deposits (${result.clearedSummary.CLR_DEP.count})`, result.clearedSummary.CLR_DEP.total]);
  sum.push([]);
  sum.push(["RECONCILIATION RESULTS", ""]);
  sum.push(["Matched to cleared", result.matchedCleared.length]);
  sum.push(["Matched to outstanding", result.matchedOutstanding.length]);
  sum.push([`ON STATEMENT BUT NOT IN BOOKS (${result.notInBooks.length})`, ""]);
  sum.push(["   of which OUT (debits)", result.notInBooksOut]);
  sum.push(["   of which IN (credits)", result.notInBooksIn]);
  sum.push([`IN BOOKS BUT NOT ON STATEMENT (${result.booksNotInBank.length})`, result.booksNotInBankTotal]);
  sum.push(["   cleared in books but not on statement (problem)", result.clearedAnomaly.length]);
  sum.push(["   still outstanding (carried forward)", result.outstandingCarried.length]);
  const wsSum = addSheet("Summary", sum, { widths: [52, 22] });

  // ---- Statement All ----
  const stmtAoa = [["Date", "Description", "Cheque #", "Amount", "Type", "Status", "Matched To"]];
  for (const s of result.stmt) {
    stmtAoa.push([
      s.dateStr,
      s.desc,
      s.chk || "",
      s.amount,
      s.dir === "OUT" ? "DEBIT" : "CREDIT",
      s._status,
      s._matchBook ? `${s._matchBook.sec} ${dstr(s._matchBook)} ${s._matchBook.desc}` : "",
    ]);
  }
  addSheet("Statement All", stmtAoa, { widths: [11, 52, 9, 14, 9, 15, 50] });

  // ---- In Bank Not In Books ----
  const nib = [["Date", "Description", "Cheque #", "Amount", "Type"]];
  for (const s of result.notInBooks) {
    nib.push([s.dateStr, s.desc, s.chk || "", s.amount, s.dir === "OUT" ? "DEBIT" : "CREDIT"]);
  }
  nib.push([]);
  nib.push(["", "", "TOTAL DEBITS", result.notInBooksOut, ""]);
  nib.push(["", "", "TOTAL CREDITS", result.notInBooksIn, ""]);
  addSheet("In Bank Not In Books", nib, { widths: [11, 60, 9, 14, 9] });

  // ---- In Books Not In Bank ----
  const bnb = [["Source", "Type", "Cheque/Tran #", "Date", "Description", "Amount", "Flag", "Days from period end"]];
  const periodEnd = result.periodEndDate;
  for (const b of result.booksNotInBank) {
    const isClr = b.sec === "CLR_CHK" || b.sec === "CLR_DEP";
    const days = periodEnd && b.date ? dayDiff(periodEnd, b.date) : "";
    bnb.push([
      b.sec,
      b.type,
      b.chk || b.tran || "",
      dstr(b),
      b.desc,
      Math.abs(b.signed),
      isClr ? "Cleared in books, NOT on statement" : "Outstanding (carried forward)",
      days,
    ]);
  }
  bnb.push([]);
  bnb.push(["", "", "", "", "TOTAL", result.booksNotInBankTotal, "", ""]);
  addSheet("In Books Not In Bank", bnb, { widths: [10, 9, 15, 12, 45, 14, 34, 12] });

  // ---- Cheque Recon ----
  const chkAoa = [["Cheque #", "Book date", "Book amount", "Book source", "Statement date", "Statement amount", "Status"]];
  const checkBooks = result.books.filter((b) => b.sec === "CLR_CHK" || b.sec === "OUT_CHK");
  for (const b of checkBooks) {
    let sd = "", sa = "", st;
    if (b.matched) {
      const s = result.stmt[b.matchInfo.si];
      sd = s.dateStr; sa = s.amount;
      st = b.sec === "CLR_CHK" ? "Matched (cleared)" : "Matched (outstanding)";
    } else {
      st = b.sec === "CLR_CHK" ? "CLEARED IN BOOKS, NOT ON STMT" : "Still outstanding";
    }
    chkAoa.push([b.chk || b.tran || "", dstr(b), b.amt, b.sec, sd, sa, st]);
  }
  const bookChkSet = new Set(checkBooks.map((b) => b.chk).filter(Boolean));
  for (const s of result.stmt) {
    if (s.dir !== "OUT" || !s.chk) continue;
    if (bookChkSet.has(s.chk)) continue;
    if (s._status === "CLEARED" || s._status === "OUTSTANDING") continue;
    chkAoa.push([s.chk, "", "", "", s.dateStr, s.amount, "ON STATEMENT, NOT IN BOOKS"]);
  }
  addSheet("Cheque Recon", chkAoa, { widths: [11, 12, 14, 12, 14, 16, 30] });

  // ---- Cleared vs Software (only if cleared exists) ----
  if (result.clearedSummary.CLR_CHK || result.clearedSummary.CLR_DEP) {
    const cs = result.clearedSummary;
    const mcChk = result.matchedCleared.filter((b) => b.sec === "CLR_CHK");
    const mcDep = result.matchedCleared.filter((b) => b.sec === "CLR_DEP");
    const sumArr = (arr) => round2(arr.reduce((a, b) => a + Math.abs(b.signed), 0));
    const rows = [["Metric", "Software count", "Software total", "Matched on statement count", "Matched on statement total", "Difference"]];
    if (cs.CLR_CHK) rows.push(["Cleared checks", cs.CLR_CHK.count, cs.CLR_CHK.total, mcChk.length, sumArr(mcChk), round2((cs.CLR_CHK.total || 0) - sumArr(mcChk))]);
    if (cs.CLR_DEP) rows.push(["Cleared deposits", cs.CLR_DEP.count, cs.CLR_DEP.total, mcDep.length, sumArr(mcDep), round2((cs.CLR_DEP.total || 0) - sumArr(mcDep))]);
    addSheet("Cleared vs Software", rows, { widths: [20, 16, 16, 26, 26, 14] });
  }

  return wb;
}


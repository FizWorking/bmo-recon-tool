import { extractLinesFromPdf, runAll, buildWorkbook } from "./core.js";

const $ = (id) => document.getElementById(id);

const els = {
  pdfInput: $("file-pdf"),
  csvInput: $("file-csv"),
  dzPdf: $("dz-pdf"),
  dzCsv: $("dz-csv"),
  pdfName: $("pdf-filename"),
  csvName: $("csv-filename"),
  pdfClear: $("pdf-clear"),
  csvClear: $("csv-clear"),
  run: $("run"),
  reset: $("reset"),
  status: $("status"),
  error: $("error-box"),
  results: $("results"),
  meta: $("meta-strip"),
  download: $("download"),
  downloadDesc: $("download-desc"),
};

const state = {
  pdf: null,
  csv: null,
  blobUrl: null,
  filename: "reconciliation.xlsx",
};

if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = "vendor/pdf.worker.min.js";
}

// ---------- helpers ----------
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmtMoney(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  const s = Math.abs(n).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (n < 0 ? "-" : "") + "$" + s;
}
function fmtInt(v) {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return Number(v).toLocaleString("en-CA");
}
function showError(msg) {
  els.error.hidden = false;
  els.error.textContent = msg;
}
function clearError() {
  els.error.hidden = true;
  els.error.textContent = "";
}
function setStatus(msg) {
  els.status.textContent = msg || "";
}

function updateRunState() {
  els.run.disabled = !(state.pdf && state.csv);
}

// ---------- file handling ----------
function setFile(kind, file) {
  if (!file) return;
  const name = file.name || "file";
  if (kind === "pdf") {
    if (!/\.pdf$/i.test(name)) return showError("Please choose a PDF file for the bank statement.");
    state.pdf = file;
    els.pdfName.textContent = `${name} · ${(file.size / 1024).toFixed(0)} KB`;
    els.dzPdf.classList.add("ready");
    els.pdfClear.hidden = false;
  } else {
    if (!/\.csv$/i.test(name)) return showError("Please choose a CSV file for the accounting report.");
    state.csv = file;
    els.csvName.textContent = `${name} · ${(file.size / 1024).toFixed(0)} KB`;
    els.dzCsv.classList.add("ready");
    els.csvClear.hidden = false;
  }
  clearError();
  updateRunState();
}

function clearFile(kind) {
  if (kind === "pdf") {
    state.pdf = null;
    els.pdfInput.value = "";
    els.pdfName.textContent = "";
    els.dzPdf.classList.remove("ready");
    els.pdfClear.hidden = true;
  } else {
    state.csv = null;
    els.csvInput.value = "";
    els.csvName.textContent = "";
    els.dzCsv.classList.remove("ready");
    els.csvClear.hidden = true;
  }
  updateRunState();
}

els.pdfInput.addEventListener("change", (e) => setFile("pdf", e.target.files[0]));
els.csvInput.addEventListener("change", (e) => setFile("csv", e.target.files[0]));

els.pdfClear.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); clearFile("pdf"); });
els.csvClear.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); clearFile("csv"); });

for (const [dz, kind] of [[els.dzPdf, "pdf"], [els.dzCsv, "csv"]]) {
  dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("dragover"); });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) setFile(kind, f);
  });
}

els.reset.addEventListener("click", () => {
  clearFile("pdf");
  clearFile("csv");
  clearError();
  setStatus("");
  els.results.hidden = true;
  if (state.blobUrl) { URL.revokeObjectURL(state.blobUrl); state.blobUrl = null; }
});

// ---------- reconcile ----------
els.run.addEventListener("click", async () => {
  clearError();
  if (!state.pdf || !state.csv) return;
  if (!window.pdfjsLib) return showError("PDF engine failed to load (vendor/pdf.min.js).");
  if (!window.XLSX) return showError("Excel engine failed to load (vendor/xlsx.full.min.js).");

  els.run.disabled = true;
  els.run.querySelector(".btn-label").textContent = "Working…";
  els.run.querySelector(".spinner").hidden = false;
  setStatus("Reading statement PDF…");

  try {
    const buf = await state.pdf.arrayBuffer();
    const lines = await extractLinesFromPdf(window.pdfjsLib, new Uint8Array(buf));

    setStatus("Parsing transactions & matching…");
    const csvText = await state.csv.text();
    const result = runAll(lines, csvText);

    if (!result.stmt || result.stmt.length === 0) {
      throw new Error("No transactions were found in the PDF. Please make sure it is a BMO business account statement PDF.");
    }
    if (result.stmtOpening === null || result.stmtClosing === null) {
      throw new Error("Could not read the opening/closing balance. The PDF may not be a supported BMO statement layout.");
    }
    if (!result.books || result.books.length === 0) {
      throw new Error("No entries were found in the CSV. Please make sure it is the reconciliation report (with Outstanding/Cleared sections).");
    }

    setStatus("Building Excel workbook…");
    const wb = buildWorkbook(window.XLSX, result, {
      pdfName: state.pdf.name,
      csvName: state.csv.name,
    });
    const wbout = window.XLSX.write(wb, { bookType: "xlsx", type: "array" });
    const blob = new Blob([wbout], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    if (state.blobUrl) URL.revokeObjectURL(state.blobUrl);
    state.blobUrl = URL.createObjectURL(blob);

    const label = result.meta.label || "reconciliation";
    state.filename = `BGL_Reconciliation_${label}.xlsx`;

    render(result);
    els.results.hidden = false;
    setStatus("Done. Verified against the statement totals.");
    els.results.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (err) {
    console.error(err);
    showError("Reconciliation failed.\n" + (err && err.message ? err.message : String(err)));
    setStatus("");
  } finally {
    els.run.disabled = false;
    els.run.querySelector(".btn-label").textContent = "Reconcile & build Excel";
    els.run.querySelector(".spinner").hidden = true;
  }
});

// ---------- render ----------
function render(r) {
  const M = r.meta;

  // meta chips
  const chips = [];
  if (M.accountNum) chips.push(`Account <b>${esc(M.accountNum)}</b>`);
  if (M.currency) chips.push(`Currency <b>${esc(M.currency)}</b>`);
  if (M.periodEndStr) chips.push(`Period ending <b>${esc(M.periodEndStr)}</b>`);

  // cleared tie-out chip
  const cs = r.clearedSummary || {};
  if (cs.CLR_CHK || cs.CLR_DEP) {
    const sumOf = (arr) => Math.round(arr.reduce((a, b) => a + Math.abs(b.signed), 0) * 100) / 100;
    const mcChk = r.matchedCleared.filter((b) => b.sec === "CLR_CHK");
    const mcDep = r.matchedCleared.filter((b) => b.sec === "CLR_DEP");
    const parts = [];
    const diffs = [];
    if (cs.CLR_CHK) { parts.push(`checks ${mcChk.length}/${cs.CLR_CHK.count}`); diffs.push(Math.round(((cs.CLR_CHK.total || 0) - sumOf(mcChk)) * 100) / 100); }
    if (cs.CLR_DEP) { parts.push(`deposits ${mcDep.length}/${cs.CLR_DEP.count}`); diffs.push(Math.round(((cs.CLR_DEP.total || 0) - sumOf(mcDep)) * 100) / 100); }
    const totalDiff = Math.round(diffs.reduce((a, b) => a + b, 0) * 100) / 100;
    if (Math.abs(totalDiff) < 0.01) {
      chips.push(`Cleared tie-out <b style="color:#0b7a44">✓ ${esc(parts.join(" · "))}</b>`);
    } else {
      chips.push(`Cleared tied on statement <b>${esc(parts.join(" · "))}</b> · <b style="color:#b8860b">${fmtMoney(totalDiff)} in CSV not on statement</b>`);
    }
  }
  els.meta.innerHTML = chips.map((c) => `<span class="meta-chip">${c}</span>`).join("");

  // KPIs
  const matched = r.matchedCleared.length + r.matchedOutstanding.length;
  $("kpi-txn").textContent = fmtInt(r.txnCount);
  $("kpi-txn-sub").textContent = `${fmtInt(r.debitCount)} debits · ${fmtInt(r.creditCount)} credits`;

  $("kpi-matched").textContent = fmtInt(matched);
  $("kpi-matched-sub").textContent = `${fmtInt(r.matchedCleared.length)} cleared + ${fmtInt(r.matchedOutstanding.length)} outstanding`;

  $("kpi-nib").textContent = fmtInt(r.notInBooks.length);
  $("kpi-nib-sub").textContent = `Debits ${fmtMoney(r.notInBooksOut)} · Credits ${fmtMoney(r.notInBooksIn)}`;

  $("kpi-bnb").textContent = fmtInt(r.booksNotInBank.length);
  $("kpi-bnb-sub").textContent = `${fmtMoney(r.booksNotInBankTotal)} · ${fmtInt(r.clearedAnomaly.length)} cleared-not-on-stmt`;

  // statement summary
  const cells = [
    ["Opening balance", fmtMoney(r.stmtOpening), ""],
    ["Closing balance", fmtMoney(r.stmtClosing), ""],
    [`Total debits (${fmtInt(r.debitCount)})`, fmtMoney(r.totalDebits), ""],
    [`Total credits (${fmtInt(r.creditCount)})`, fmtMoney(r.totalCredits), ""],
  ];
  $("stmt-summary").innerHTML = cells.map(([l, v, s]) =>
    `<div class="stat-cell"><span class="s-label">${esc(l)}</span><span class="s-value">${esc(v)}</span><span class="s-sub">${esc(s)}</span></div>`
  ).join("");

  // NIB table
  $("nib-note").textContent = `${fmtInt(r.notInBooks.length)} items · Debits ${fmtMoney(r.notInBooksOut)} · Credits ${fmtMoney(r.notInBooksIn)}`;
  const nibRows = r.notInBooks.slice(0, 12).map((s) => `
    <tr>
      <td>${esc(s.dateStr)}</td>
      <td class="desc">${esc(s.desc)}</td>
      <td><span class="badge ${s.dir === "OUT" ? "badge-debit" : "badge-credit"}">${s.dir === "OUT" ? "DEBIT" : "CREDIT"}</span></td>
      <td class="num">${fmtMoney(s.amount)}</td>
    </tr>`).join("");
  const nibMore = r.notInBooks.length > 12
    ? `<tr class="more-row"><td colspan="4">… and ${fmtInt(r.notInBooks.length - 12)} more — see the Excel file.</td></tr>` : "";
  $("nib-table").innerHTML = `
    <thead><tr><th>Date</th><th>Description</th><th>Type</th><th class="num">Amount</th></tr></thead>
    <tbody>${nibRows || '<tr class="more-row"><td colspan="4">Nothing — every statement line was matched.</td></tr>'}${nibMore}</tbody>`;

  // BNB table
  $("bnb-note").textContent = `${fmtInt(r.booksNotInBank.length)} items · ${fmtMoney(r.booksNotInBankTotal)} · ${fmtInt(r.clearedAnomaly.length)} cleared-but-not-on-statement`;
  const bnbRows = r.booksNotInBank.slice(0, 12).map((b) => {
    const isClr = b.sec === "CLR_CHK" || b.sec === "CLR_DEP";
    const flag = isClr
      ? '<span class="badge badge-flag">Cleared, not on stmt</span>'
      : '<span class="badge">Outstanding</span>';
    return `<tr>
      <td>${esc(b.sec)}</td>
      <td>${esc(b.dateStr)}</td>
      <td class="desc">${esc(b.desc || b.tran || "")}</td>
      <td>${flag}</td>
      <td class="num">${fmtMoney(Math.abs(b.signed))}</td>
    </tr>`;
  }).join("");
  const bnbMore = r.booksNotInBank.length > 12
    ? `<tr class="more-row"><td colspan="5">… and ${fmtInt(r.booksNotInBank.length - 12)} more — see the Excel file.</td></tr>` : "";
  $("bnb-table").innerHTML = `
    <thead><tr><th>Source</th><th>Date</th><th>Description</th><th>Flag</th><th class="num">Amount</th></tr></thead>
    <tbody>${bnbRows || '<tr class="more-row"><td colspan="5">Nothing outstanding in the books.</td></tr>'}${bnbMore}</tbody>`;

  els.downloadDesc.textContent =
    `${state.filename} — Summary, Statement All, In Bank Not In Books, In Books Not In Bank, Cheque Recon` +
    ((cs.CLR_CHK || cs.CLR_DEP) ? " and Cleared-vs-Software" : "") + " sheets.";
}

// ---------- download ----------
els.download.addEventListener("click", () => {
  if (!state.blobUrl) return;
  const a = document.createElement("a");
  a.href = state.blobUrl;
  a.download = state.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
});

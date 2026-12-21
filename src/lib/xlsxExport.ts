/**
 * Excel (.xlsx) exports with a proper format: a title and what the file is,
 * colored column groups (like the sheets in Admin), clear column titles,
 * money / % / dates as real Excel numbers, a TOTAL row, frozen titles and
 * Excel's filter arrows — plus a "Guía" sheet saying what each column means.
 *
 * ExcelJS is loaded only when someone exports (it is big).
 */
import type { Workbook, Worksheet, Fill, Borders } from "exceljs";

export type XType = "text" | "money" | "pct" | "number" | "int" | "date" | "yesno";

export interface XColumn {
  header: string;
  type?: XType;
  /** Character width (Excel units). */
  width?: number;
  /** Id of its group (see XBlock.groups). */
  group?: string;
  /** What the column means — goes to the "Guía" sheet. */
  help?: string;
}

export interface XGroup {
  id: string;
  label: string;
  /** Light fill, ARGB ("FFE0F2FE"). */
  color: string;
}

export interface XBlock {
  /** Small heading above this table (sheets with more than one table). */
  heading?: string;
  groups?: XGroup[];
  columns: XColumn[];
  rows: unknown[][];
  /** The TOTAL row (same columns; the first cell is the label). */
  totals?: unknown[];
}

export interface XSheet {
  name: string;
  title: string;
  /** Lines under the title: period, filters, when it was exported… */
  info?: string[];
  blocks: XBlock[];
  /** A short "Resumen" (label → value) under the title. */
  summary?: { label: string; value: number | string; type?: XType }[];
}

export interface XGuide {
  title: string;
  /** Extra lines at the top of the guide. */
  notes?: string[];
}

const DARK = "FF3F3A33";
const MUTED = "FF6B6459";
const LINE = "FFD9D4CA";
const HEAD = "FFF1EFEA";
const ZEBRA = "FFFAF9F6";
const TOTAL = "FFEAE6DD";

const fill = (argb: string): Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const thin = { style: "thin" as const, color: { argb: LINE } };
const box: Partial<Borders> = { top: thin, left: thin, bottom: thin, right: thin };

export const NUM_FMT: Record<XType, string | undefined> = {
  text: undefined,
  money: '"$"#,##0.00;[Red]-"$"#,##0.00',
  // The values are the % itself (45 → 45%).
  pct: 'General"%"',
  // "General": 2 → 2, 1.5 → 1.5 (no "2," with a comma decimal setting).
  number: "General",
  int: "#,##0",
  date: "dd/mm/yyyy",
  yesno: undefined,
};

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;

/** A value as Excel should hold it (numbers stay numbers; "YYYY-MM-DD" → a date). */
export function cellValue(v: unknown, type: XType = "text"): string | number | Date | null {
  if (v == null || v === "") return null;
  if (type === "yesno") return v === true || v === "Sí" ? "Sí" : v === false ? "" : String(v);
  if (type === "date") {
    const m = DATE_RE.exec(String(v));
    return m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : String(v);
  }
  if (type === "money" || type === "pct" || type === "number" || type === "int") {
    const n = typeof v === "number" ? v : Number(String(v).replace(/[$,%\s]/g, ""));
    return Number.isFinite(n) ? n : String(v);
  }
  return String(v);
}

/** Excel's column letters (1 → A, 27 → AA). */
export function colLetter(n: number): string {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/** A sheet name Excel accepts (≤ 31 characters, none of : \ / ? * [ ]). */
export function sheetName(s: string): string {
  return s.replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) || "Hoja";
}

function widthOf(c: XColumn): number {
  if (c.width) return c.width;
  switch (c.type) {
    case "money": return 13;
    case "pct": return 9;
    case "int": case "number": return 9;
    case "date": return 12;
    case "yesno": return 10;
    default: return Math.max(12, c.header.length + 2);
  }
}

function writeSheet(ws: Worksheet, sheet: XSheet) {
  const ncols = Math.max(1, ...sheet.blocks.map((b) => b.columns.length));
  sheet.blocks[0]?.columns.forEach((c, i) => { ws.getColumn(i + 1).width = widthOf(c); });
  for (const b of sheet.blocks.slice(1)) {
    b.columns.forEach((c, i) => {
      const col = ws.getColumn(i + 1);
      col.width = Math.max(col.width ?? 0, widthOf(c));
    });
  }

  let r = 1;
  const merge = (row: number) => { if (ncols > 1) ws.mergeCells(row, 1, row, ncols); };

  const title = ws.getRow(r);
  title.getCell(1).value = sheet.title;
  title.getCell(1).font = { bold: true, size: 16, color: { argb: DARK } };
  title.height = 26;
  merge(r);
  r++;
  for (const line of sheet.info ?? []) {
    const row = ws.getRow(r);
    row.getCell(1).value = line;
    row.getCell(1).font = { italic: true, size: 10, color: { argb: MUTED } };
    merge(r);
    r++;
  }

  if (sheet.summary?.length) {
    r++;
    const head = ws.getRow(r);
    head.getCell(1).value = "Resumen";
    head.getCell(1).font = { bold: true, size: 12, color: { argb: DARK } };
    r++;
    // Label over the first 3 columns, value over the next 2 (narrow
    // columns like # would cut the label).
    const lab = Math.min(3, Math.max(1, ncols - 1));
    const val = Math.min(ncols, lab + 2);
    for (const s of sheet.summary) {
      const row = ws.getRow(r);
      const a = row.getCell(1);
      a.value = s.label;
      a.font = { color: { argb: DARK } };
      a.fill = fill(HEAD);
      a.border = box;
      if (lab > 1) ws.mergeCells(r, 1, r, lab);
      const v = row.getCell(lab + 1);
      if (val > lab + 1) ws.mergeCells(r, lab + 1, r, val);
      v.value = cellValue(s.value, s.type ?? "number");
      if (s.type && NUM_FMT[s.type]) v.numFmt = NUM_FMT[s.type]!;
      v.font = { bold: true, color: { argb: DARK } };
      v.border = box;
      v.alignment = { horizontal: "right" };
      r++;
    }
  }

  let frozen = false;
  for (const b of sheet.blocks) {
    r++;
    if (b.heading) {
      const h = ws.getRow(r);
      h.getCell(1).value = b.heading;
      h.getCell(1).font = { bold: true, size: 12, color: { argb: DARK } };
      merge(r);
      r++;
    }
    const groupOf = (c: XColumn) => b.groups?.find((g) => g.id === c.group);

    // The group band (Servicio · Terapeuta · Holis · Hotel…).
    if (b.groups?.length) {
      const row = ws.getRow(r);
      let i = 0;
      while (i < b.columns.length) {
        const g = groupOf(b.columns[i]);
        let j = i;
        while (j + 1 < b.columns.length && groupOf(b.columns[j + 1]) === g) j++;
        const cell = row.getCell(i + 1);
        cell.value = g?.label ?? "";
        if (j > i) ws.mergeCells(r, i + 1, r, j + 1);
        for (let k = i; k <= j; k++) {
          const c = row.getCell(k + 1);
          c.fill = fill(g?.color ?? HEAD);
          c.border = box;
        }
        cell.font = { bold: true, size: 11, color: { argb: DARK } };
        cell.alignment = { horizontal: "center", vertical: "middle" };
        i = j + 1;
      }
      row.height = 20;
      r++;
    }

    // Column titles.
    const headRow = r;
    const hr = ws.getRow(r);
    b.columns.forEach((c, i) => {
      const cell = hr.getCell(i + 1);
      cell.value = c.header;
      cell.font = { bold: true, color: { argb: DARK } };
      cell.fill = fill(groupOf(c)?.color ?? HEAD);
      cell.border = { ...box, bottom: { style: "medium", color: { argb: MUTED } } };
      cell.alignment = { horizontal: c.type && c.type !== "text" && c.type !== "yesno" ? "right" : "left", vertical: "middle", wrapText: true };
      if (c.help) cell.note = c.help;
    });
    hr.height = 30;
    r++;

    // The rows.
    const first = r;
    b.rows.forEach((values, n) => {
      const row = ws.getRow(r);
      b.columns.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        cell.value = cellValue(values[i], c.type);
        const fmt = c.type ? NUM_FMT[c.type] : undefined;
        if (fmt) cell.numFmt = fmt;
        cell.border = box;
        if (n % 2 === 1) cell.fill = fill(ZEBRA);
        cell.alignment = { vertical: "top", horizontal: c.type === "yesno" ? "center" : undefined, wrapText: c.type == null || c.type === "text" };
      });
      r++;
    });
    const last = r - 1;

    if (b.rows.length > 0) {
      ws.autoFilter = ws.autoFilter ?? { from: { row: headRow, column: 1 }, to: { row: last, column: b.columns.length } };
      if (!frozen) { ws.views = [{ state: "frozen", ySplit: headRow, xSplit: 0 }]; frozen = true; }
    }

    if (b.totals) {
      const row = ws.getRow(r);
      b.columns.forEach((c, i) => {
        const cell = row.getCell(i + 1);
        const v = b.totals![i];
        const numeric = c.type === "money" || c.type === "number" || c.type === "int";
        const val = cellValue(v, c.type);
        // Totals of numbers are Excel sums (they follow if a value is changed
        // in Excel) — only where the sum of the column gives the same total
        // (e.g. # PAX leaves out the pay rows: then the value stays as is).
        const colSum = b.rows.reduce((acc, row) => {
          const x = cellValue(row[i], c.type);
          return acc + (typeof x === "number" ? x : 0);
        }, 0);
        if (numeric && typeof val === "number" && b.rows.length > 0 && Math.abs(colSum - val) < 0.005) {
          const L = colLetter(i + 1);
          cell.value = { formula: `SUM(${L}${first}:${L}${last})`, result: val };
        } else {
          cell.value = val;
        }
        const fmt = c.type ? NUM_FMT[c.type] : undefined;
        if (fmt) cell.numFmt = fmt;
        cell.font = { bold: true, color: { argb: DARK } };
        cell.fill = fill(TOTAL);
        cell.border = { ...box, top: { style: "double", color: { argb: MUTED } } };
      });
      r++;
    }
  }

  ws.pageSetup = { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
}

function writeGuide(ws: Worksheet, guide: XGuide, sheets: XSheet[]) {
  ws.getColumn(1).width = 24;
  ws.getColumn(2).width = 90;
  let r = 1;
  const t = ws.getRow(r).getCell(1);
  t.value = guide.title;
  t.font = { bold: true, size: 16, color: { argb: DARK } };
  ws.mergeCells(r, 1, r, 2);
  r++;
  for (const n of guide.notes ?? []) {
    const c = ws.getRow(r).getCell(1);
    c.value = n;
    c.font = { italic: true, size: 10, color: { argb: MUTED } };
    c.alignment = { wrapText: true, vertical: "top" };
    ws.mergeCells(r, 1, r, 2);
    r++;
  }
  const seen = new Set<string>();
  for (const s of sheets) {
    for (const b of s.blocks) {
      const cols = b.columns.filter((c) => c.help);
      if (!cols.length) continue;
      const key = `${s.name}|${b.heading ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      r++;
      const h = ws.getRow(r).getCell(1);
      h.value = b.heading ? `${s.name} — ${b.heading}` : s.name;
      h.font = { bold: true, size: 12, color: { argb: DARK } };
      ws.mergeCells(r, 1, r, 2);
      r++;
      const hr = ws.getRow(r);
      ["Columna", "Qué significa"].forEach((v, i) => {
        const c = hr.getCell(i + 1);
        c.value = v;
        c.font = { bold: true, color: { argb: DARK } };
        c.fill = fill(HEAD);
        c.border = box;
      });
      r++;
      for (const c of cols) {
        const row = ws.getRow(r);
        const a = row.getCell(1);
        a.value = c.header;
        a.font = { bold: true, color: { argb: DARK } };
        a.border = box;
        a.alignment = { vertical: "top" };
        if (c.group) a.fill = fill(b.groups?.find((g) => g.id === c.group)?.color ?? HEAD);
        const d = row.getCell(2);
        d.value = c.help!;
        d.border = box;
        d.alignment = { wrapText: true, vertical: "top" };
        r++;
      }
    }
  }
}

/** The workbook (no download) — also what the tests read. */
export async function buildWorkbook(sheets: XSheet[], guide?: XGuide): Promise<Workbook> {
  const mod: any = await import("exceljs");
  const ExcelJS = mod.default ?? mod;
  const wb: Workbook = new ExcelJS.Workbook();
  wb.creator = "Holis Wellness Center";
  wb.created = new Date();
  for (const s of sheets) writeSheet(wb.addWorksheet(sheetName(s.name)), s);
  if (guide) writeGuide(wb.addWorksheet("Guía"), guide, sheets);
  return wb;
}

/** Builds the .xlsx and downloads it. */
export async function downloadXlsx(fileName: string, sheets: XSheet[], guide?: XGuide): Promise<void> {
  const wb = await buildWorkbook(sheets, guide);
  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName.endsWith(".xlsx") ? fileName : `${fileName}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "Exportado el 21/12/2026 10:30". */
export function exportedLine(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `Exportado el ${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

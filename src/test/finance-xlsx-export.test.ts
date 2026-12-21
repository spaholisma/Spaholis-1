import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import { buildWorkbook, cellValue, colLetter, sheetName } from "@/lib/xlsxExport";
import { accountingMonthExport, accountingReportExport, yogaMonthExport } from "@/lib/financeXlsx";
import type { AccountingEntry } from "@/lib/accounting";
import type { YogaEntry } from "@/lib/yogaFinance";

// Contabilidad / Yoga Finance → a formatted .xlsx: title, groups, titles that
// say what each column is, real numbers / dates, a TOTAL row and a Guía sheet.

const acc = (o: Partial<AccountingEntry>): AccountingEntry => ({
  id: Math.random().toString(36).slice(2), year: 2026, month: 12, entry_date: "2026-12-03", client: "Ana", tl: null,
  treatment: "Pure Bliss 60 min", location: "HWC", cost: 100, therapist: "Jenny", points: null, therapist_pct: 40,
  therapist_amount: null, therapist_paid: false, hotel: null, hotel_pct: 0, hotel_amount: null, notes: null,
  sort_order: 0, ...o,
} as AccountingEntry);

const yoga = (o: Partial<YogaEntry>): YogaEntry => ({
  id: Math.random().toString(36).slice(2), year: 2026, month: 12, entry_date: "2026-12-05", time_label: "08:00", pax: 1,
  yoga_class: "Vinyasa", location: "HWC", client_type: "Drop in", paypal: 0, drop_in: 20, instructor: "Evelina",
  teacher_pct: 50, teacher_comm: null, teacher_pay: null, paid: false, taxi: null, concierge: null, concierge_pct: 0,
  concierge_comm: null, iva: false, notes: null, sort_order: 1, ...o,
});

async function roundTrip(sheets: Parameters<typeof buildWorkbook>[0], guide?: Parameters<typeof buildWorkbook>[1]) {
  const wb = await buildWorkbook(sheets, guide);
  const buf = await wb.xlsx.writeBuffer();
  const back = new ExcelJS.Workbook();
  await back.xlsx.load(buf as ArrayBuffer);
  return back;
}
const findRow = (ws: ExcelJS.Worksheet, first: string) => {
  let at = -1;
  ws.eachRow((row, n) => { if (at < 0 && row.getCell(1).value === first) at = n; });
  return at;
};

describe("xlsx helpers", () => {
  it("keeps numbers as numbers and dates as dates", () => {
    expect(cellValue("$1,234.50", "money")).toBe(1234.5);
    expect(cellValue(45, "pct")).toBe(45);
    expect(cellValue("2026-12-03", "date")).toEqual(new Date(Date.UTC(2026, 11, 3)));
    expect(cellValue(true, "yesno")).toBe("Sí");
    expect(cellValue(false, "yesno")).toBe("");
    expect(cellValue(null, "money")).toBeNull();
  });
  it("column letters and safe sheet names", () => {
    expect(colLetter(1)).toBe("A");
    expect(colLetter(17)).toBe("Q");
    expect(colLetter(27)).toBe("AA");
    expect(sheetName("Hoteles / villas [dic]")).toBe("Hoteles villas dic");
  });
});

describe("Contabilidad month → Excel", () => {
  it("has the title, the groups, clear titles, the rows, a TOTAL with sums and a Guía", async () => {
    const rows = [
      acc({ client: "Ana", cost: 100, entry_date: "2026-12-03" }),
      acc({ client: "Luis", cost: 200, hotel: "Makanda", hotel_pct: 10, therapist_paid: true, entry_date: "2026-12-04" }),
    ];
    const x = accountingMonthExport(rows, { year: 2026, month: 12, pointsOf: () => 2, filters: ["Terapeuta: Jenny"], now: new Date(2026, 11, 21, 10, 5) });
    expect(x.fileName).toBe("contabilidad-2026-12-diciembre.xlsx");
    const wb = await roundTrip(x.sheets, x.guide);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Diciembre 2026", "Guía"]);
    const ws = wb.getWorksheet("Diciembre 2026")!;
    expect(ws.getCell("A1").value).toBe("Contabilidad — Diciembre 2026");
    expect(ws.getCell("A2").value).toBe("2 filas · Holis Wellness Center");
    expect(ws.getCell("A3").value).toBe("Solo lo filtrado — Terapeuta: Jenny");
    expect(ws.getCell("A4").value).toBe("Exportado el 21/12/2026 10:05");

    const head = findRow(ws, "#");
    expect(head).toBeGreaterThan(0);
    const titles = (ws.getRow(head).values as unknown[]).slice(1);
    expect(titles).toEqual(["#", "Fecha", "Cliente", "T/L", "Tratamiento", "Lugar", "Costo $", "Terapeuta", "Puntos",
      "Com. terapeuta %", "Com. terapeuta $", "¿Pagado al terapeuta?", "HWC $", "Hotel / Villa / Concierge", "Com. hotel %", "Com. hotel $", "Notas"]);
    // The group band above the titles.
    expect(ws.getRow(head - 1).getCell(1).value).toBe("Servicio");
    expect(ws.getRow(head - 1).getCell(8).value).toBe("Terapeuta");
    expect(ws.getRow(head - 1).getCell(13).value).toBe("Holis");
    expect(ws.getRow(head - 1).getCell(14).value).toBe("Hotel / Villa / Concierge");
    // Each title explains itself.
    expect(String(ws.getRow(head).getCell(13).note ?? "")).toContain("Costo − Com. terapeuta − Com. hotel");

    const r1 = ws.getRow(head + 1);
    expect(r1.getCell(2).value).toEqual(new Date(Date.UTC(2026, 11, 3)));
    expect(r1.getCell(2).numFmt).toBe("dd/mm/yyyy");
    expect(r1.getCell(3).value).toBe("Ana");
    expect(r1.getCell(7).value).toBe(100);
    expect(r1.getCell(7).numFmt).toContain("$");
    expect(r1.getCell(11).value).toBe(40);
    const r2 = ws.getRow(head + 2);
    expect(r2.getCell(12).value).toBe("Sí");
    expect(r2.getCell(16).value).toBe(20);
    expect(r2.getCell(13).value).toBe(108);

    const tot = ws.getRow(head + 3);
    expect(tot.getCell(1).value).toBe("TOTAL");
    expect(tot.getCell(7).value).toMatchObject({ formula: `SUM(G${head + 1}:G${head + 2})`, result: 300 });
    expect(tot.getCell(9).value).toMatchObject({ result: 4 });
    expect(ws.autoFilter).toBeTruthy();

    // The Resumen box.
    const sum = findRow(ws, "Ventas (Costo sin IVA)");
    expect(ws.getRow(sum).getCell(4).value).toBe(300);

    const guide = wb.getWorksheet("Guía")!;
    expect(guide.getCell("A1").value).toBe("Guía — qué es cada columna");
    expect(findRow(guide, "Costo $")).toBeGreaterThan(0);
    expect(findRow(guide, "HWC $")).toBeGreaterThan(0);
  });
});

describe("Yoga Finance month → Excel", () => {
  it("TOTAL # PAX leaves out the pay rows (a value, not a sum) and money totals are sums", async () => {
    const rows = [
      yoga({ pax: 3, drop_in: 60 }),
      yoga({ pax: 1, client_type: "Pago de clase", drop_in: 0, teacher_pay: 25, time_label: null }),
    ];
    const x = yogaMonthExport(rows, { year: 2026, month: 12 });
    expect(x.fileName).toBe("yoga-finance-2026-12-diciembre.xlsx");
    const wb = await roundTrip(x.sheets, x.guide);
    const ws = wb.getWorksheet("Diciembre 2026")!;
    expect(ws.getCell("A1").value).toBe("Yoga Finance — Diciembre 2026");
    const head = findRow(ws, "#");
    expect(ws.getRow(head).getCell(8).value).toBe("PayPal $");
    expect(ws.getRow(head - 1).getCell(8).value).toBe("Pagos");
    const tot = ws.getRow(head + 3);
    expect(tot.getCell(1).value).toBe("TOTAL");
    expect(tot.getCell(6).value).toBe(3);
    expect(tot.getCell(9).value).toMatchObject({ result: 60 });
    expect(tot.getCell(13).value).toMatchObject({ result: 25 });
  });
});

describe("Reportes → Excel", () => {
  it("Tratamientos: TOTAL stays as values (the subtotals are rows too)", async () => {
    const x = accountingReportExport("treatments", {
      periodLabel: "Diciembre 2026", fileStem: "contabilidad-2026-12", hotels: [], therapists: [],
      treatments: [{ category: "Massage", services: 3, sales: 300, hwc: 150, rows: [{ name: "Pure Bliss", services: 3, sales: 300, hwc: 150 }] }],
    });
    expect(x.fileName).toBe("contabilidad-2026-12-tratamientos.xlsx");
    const wb = await roundTrip(x.sheets, x.guide);
    const ws = wb.worksheets[0];
    const tot = findRow(ws, "TOTAL");
    expect(ws.getRow(tot).getCell(3).value).toBe(3);
    expect(ws.getRow(tot).getCell(4).value).toBe(300);
  });

  it("Terapeutas: the ones who only count services show blanks and a note", async () => {
    const x = accountingReportExport("therapists", {
      periodLabel: "Diciembre 2026", fileStem: "c", hotels: [], treatments: [],
      therapists: [
        { name: "Jenny", services: 2, points: 4, sales: 300, treatmentCommission: 120, salary: 0, payrollCommission: 0, total: 120 },
        { name: "Ashley", services: 1, points: 0, sales: 0, treatmentCommission: 0, salary: 0, payrollCommission: 0, total: 0, onlyServices: true },
      ],
    });
    const wb = await roundTrip(x.sheets, x.guide);
    const ws = wb.worksheets[0];
    expect(ws.getCell("A1").value).toBe("Terapeutas — Diciembre 2026");
    expect(ws.getCell("A3").value).toBe("Ashley: solo se cuentan sus servicios; sus montos no se suman aquí.");
    const a = findRow(ws, "Ashley");
    expect(ws.getRow(a).getCell(2).value).toBe(1);
    expect(ws.getRow(a).getCell(4).value).toBeNull();
  });
});

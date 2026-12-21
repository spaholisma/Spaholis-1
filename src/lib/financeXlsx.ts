/**
 * What the Contabilidad and Yoga Finance exports put in the Excel: the same
 * columns, groups and sums as the sheets in Admin, with titles that say what
 * each thing is (see xlsxExport for the format).
 */
import {
  type AccountingEntry, MONTHS_ES, hotelCommission, therapistCommission, hwcAmount, totalsOf,
} from "./accounting";
import {
  type YogaEntry, teacherCommission, conciergeCommission, hwcOf, yogaTotals, IVA_RATE,
} from "./yogaFinance";
import { exportedLine, type XGroup, type XGuide, type XSheet, type XColumn } from "./xlsxExport";

const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const r1 = (n: number) => Math.round(n * 10) / 10;
const r2 = (n: number) => Math.round(n * 100) / 100;

const GRAY = "FFF1EFEA";
const SKY = "FFE0F2FE";
const GREEN = "FFD1FAE5";
const AMBER = "FFFEF3C7";
const ROSE = "FFFCE7F3";
const VIOLET = "FFEDE9FE";

// ── Contabilidad: the month ──────────────────────────────────────────────────

const ACC_GROUPS: XGroup[] = [
  { id: "service", label: "Servicio", color: GRAY },
  { id: "therapist", label: "Terapeuta", color: SKY },
  { id: "holis", label: "Holis", color: GREEN },
  { id: "hotel", label: "Hotel / Villa / Concierge", color: AMBER },
  { id: "notes", label: "Notas", color: GRAY },
];

export const ACC_COLUMNS: XColumn[] = [
  { header: "#", type: "int", width: 5, group: "service", help: "Número de fila (en el orden en que se ve la hoja)." },
  { header: "Fecha", type: "date", group: "service", help: "Día del servicio." },
  { header: "Cliente", width: 26, group: "service", help: "Nombre del cliente." },
  { header: "T/L", width: 10, group: "service", help: "Tipo de cliente: Tourist (turista), Local o Nacional." },
  { header: "Tratamiento", width: 30, group: "service", help: "El tratamiento que se hizo (o la planilla del terapeuta)." },
  { header: "Lugar", width: 14, group: "service", help: "Dónde fue: HWC = en el spa; si fue afuera, el lugar." },
  { header: "Costo $", type: "money", group: "service", help: "Lo que se cobró, sin IVA (el Cobrar de la agenda ÷ 1.13; con precio local o nacional pasa tal cual)." },
  { header: "Terapeuta", width: 14, group: "therapist", help: "Quién hizo el tratamiento." },
  { header: "Puntos", type: "number", width: 8, group: "therapist", help: "Puntos del terapeuta por ese tratamiento. On Call / Out Call y los terapeutas que no suman puntos dan 0." },
  { header: "Com. terapeuta %", type: "pct", width: 11, group: "therapist", help: "El % que gana el terapeuta." },
  { header: "Com. terapeuta $", type: "money", group: "therapist", help: "Lo que gana el terapeuta = (Costo − Com. hotel) × %." },
  { header: "¿Pagado al terapeuta?", type: "yesno", width: 12, group: "therapist", help: "Sí = ya se le pagó." },
  { header: "HWC $", type: "money", group: "holis", help: "Lo que queda para Holis = Costo − Com. terapeuta − Com. hotel." },
  { header: "Hotel / Villa / Concierge", width: 26, group: "hotel", help: "Quién mandó al cliente y cobra comisión." },
  { header: "Com. hotel %", type: "pct", width: 10, group: "hotel", help: "El % de comisión del hotel / villa / concierge." },
  { header: "Com. hotel $", type: "money", group: "hotel", help: "Lo que se le debe = Costo × %." },
  { header: "Notas", width: 34, group: "notes", help: "Notas de la fila." },
];

export function accountingMonthExport(rows: AccountingEntry[], opts: {
  year: number; month: number;
  pointsOf: (e: AccountingEntry) => number | null;
  /** "Terapeuta: Jenny" … when the sheet is filtered. */
  filters?: string[];
  now?: Date;
}): { fileName: string; sheets: XSheet[]; guide: XGuide } {
  const name = `${MONTHS_ES[opts.month - 1]} ${opts.year}`;
  let pts = 0;
  const data = rows.map((e, i) => {
    const p = opts.pointsOf(e);
    if (p != null) pts += num(p);
    return [
      i + 1, e.entry_date, e.client, e.tl, e.treatment, e.location, num(e.cost),
      e.therapist, p, num(e.therapist_pct), therapistCommission(e), !!e.therapist_paid,
      hwcAmount(e), e.hotel, num(e.hotel_pct), hotelCommission(e), e.notes,
    ];
  });
  const t = totalsOf(rows);
  const info = [
    `${rows.length} ${rows.length === 1 ? "fila" : "filas"} · Holis Wellness Center`,
    ...(opts.filters?.length ? [`Solo lo filtrado — ${opts.filters.join(" · ")}`] : []),
    exportedLine(opts.now),
  ];
  return {
    fileName: `contabilidad-${opts.year}-${String(opts.month).padStart(2, "0")}-${MONTHS_ES[opts.month - 1].toLowerCase()}.xlsx`,
    sheets: [{
      name,
      title: `Contabilidad — ${name}`,
      info,
      summary: [
        { label: "Servicios (filas)", value: rows.length, type: "int" },
        { label: "Ventas (Costo sin IVA)", value: t.cost, type: "money" },
        { label: "Comisión terapeutas", value: t.therapist, type: "money" },
        { label: "Comisión hoteles / villas", value: t.hotel, type: "money" },
        { label: "HWC (queda para Holis)", value: t.hwc, type: "money" },
        { label: "Puntos", value: r1(pts), type: "number" },
      ],
      blocks: [{
        groups: ACC_GROUPS,
        columns: ACC_COLUMNS,
        rows: data,
        totals: ["TOTAL", "", "", "", "", "", t.cost, "", r1(pts), "", t.therapist, "", t.hwc, "", "", t.hotel, ""],
      }],
    }],
    guide: {
      title: "Guía — qué es cada columna",
      notes: [`Contabilidad ${name}. Los montos están en dólares.`, "Pasa el mouse sobre un título de columna en la hoja para ver esta misma explicación."],
    },
  };
}

// ── Contabilidad: the reports ────────────────────────────────────────────────

export interface HotelReportRow { name: string; services: number; sales: number; pcts: number[]; commission: number }
export interface TherapistReportRow {
  name: string; services: number; points: number; sales: number; treatmentCommission: number;
  salary: number; payrollCommission: number; total: number; onlyServices?: boolean;
}
export interface TreatmentReportGroup { category: string; services: number; sales: number; hwc: number; rows: { name: string; services: number; sales: number; hwc: number }[] }

const pctText = (pcts: number[]) =>
  pcts.length === 0 ? "" : pcts.length === 1 ? `${pcts[0]}%` : `${pcts[0]}–${pcts[pcts.length - 1]}%`;
const sum = <T,>(rows: T[], f: (r: T) => number) => r2(rows.reduce((s, r) => s + f(r), 0));

export const THERAPIST_COLUMNS: XColumn[] = [
  { header: "Terapeuta", width: 18, help: "Nombre del terapeuta." },
  { header: "Servicios", type: "int", width: 10, help: "Cuántos tratamientos hizo." },
  { header: "Puntos", type: "number", width: 9, help: "Suma de sus puntos (On Call / Out Call no suman)." },
  { header: "Ventas $", type: "money", help: "Suma del Costo de sus tratamientos." },
  { header: "Comisión por tratamientos $", type: "money", width: 15, help: "Lo que ganó por sus tratamientos." },
  { header: "Salario $", type: "money", help: "Su planilla del período." },
  { header: "Comisión quincena $", type: "money", width: 14, help: "Comisión de planilla de la quincena." },
  { header: "Total $", type: "money", help: "Comisión por tratamientos + Salario + Comisión quincena." },
];

export function therapistRows(rows: TherapistReportRow[]): unknown[][] {
  return rows.map((r) => r.onlyServices
    ? [r.name, r.services, null, null, null, null, null, null]
    : [r.name, r.services, r.points, r.sales, r.treatmentCommission, r.salary, r.payrollCommission, r.total]);
}
export function therapistTotals(rows: TherapistReportRow[]): unknown[] {
  return ["TOTAL", sum(rows, (r) => r.services), r1(sum(rows, (r) => r.points)), sum(rows, (r) => r.sales),
    sum(rows, (r) => r.treatmentCommission), sum(rows, (r) => r.salary), sum(rows, (r) => r.payrollCommission), sum(rows, (r) => r.total)];
}
const onlyServicesNote = (rows: TherapistReportRow[]) => {
  const names = rows.filter((r) => r.onlyServices).map((r) => r.name);
  return names.length ? [`${names.join(", ")}: solo se cuentan sus servicios; sus montos no se suman aquí.`] : [];
};

export function accountingReportExport(kind: "hotels" | "therapists" | "treatments", data: {
  periodLabel: string; fileStem: string;
  hotels: HotelReportRow[]; therapists: TherapistReportRow[]; treatments: TreatmentReportGroup[];
  now?: Date;
}): { fileName: string; sheets: XSheet[]; guide: XGuide } {
  const guide: XGuide = { title: "Guía — qué es cada columna", notes: [`Contabilidad · ${data.periodLabel}. Los montos están en dólares.`] };
  if (kind === "hotels") {
    const h = data.hotels;
    return {
      fileName: `${data.fileStem}-hoteles.xlsx`,
      guide,
      sheets: [{
        name: "Hoteles y villas",
        title: `Comisiones de hoteles y villas — ${data.periodLabel}`,
        info: ["Lo que se le debe a cada hotel, villa o concierge.", exportedLine(data.now)],
        blocks: [{
          columns: [
            { header: "Hotel / Villa / Concierge", width: 30, help: "Quién mandó a los clientes." },
            { header: "Servicios", type: "int", width: 10, help: "Cuántos tratamientos de sus clientes." },
            { header: "Ventas $", type: "money", help: "Suma del Costo de esos tratamientos." },
            { header: "Comisión %", width: 11, help: "Su % de comisión (o el rango si cambió)." },
            { header: "Comisión a pagar $", type: "money", width: 15, help: "Lo que se le debe pagar." },
          ],
          rows: h.map((r) => [r.name, r.services, r.sales, pctText(r.pcts), r.commission]),
          totals: ["TOTAL", sum(h, (r) => r.services), sum(h, (r) => r.sales), "", sum(h, (r) => r.commission)],
        }],
      }],
    };
  }
  if (kind === "therapists") {
    const t = data.therapists;
    return {
      fileName: `${data.fileStem}-terapeutas.xlsx`,
      guide,
      sheets: [{
        name: "Terapeutas",
        title: `Terapeutas — ${data.periodLabel}`,
        info: ["Servicios, puntos, comisiones y salarios de cada terapeuta.", ...onlyServicesNote(t), exportedLine(data.now)],
        blocks: [{ columns: THERAPIST_COLUMNS, rows: therapistRows(t), totals: therapistTotals(t) }],
      }],
    };
  }
  const c = data.treatments;
  return {
    fileName: `${data.fileStem}-tratamientos.xlsx`,
    guide,
    sheets: [{
      name: "Tratamientos",
      title: `Tratamientos — ${data.periodLabel}`,
      info: ["Lo que deja cada tratamiento (HWC), por categoría.", exportedLine(data.now)],
      blocks: [{
        columns: [
          { header: "Categoría", width: 22, help: "Categoría del tratamiento (Listas → Tratamientos)." },
          { header: "Tratamiento", width: 34, help: "El tratamiento; «Subtotal» suma su categoría." },
          { header: "Cantidad", type: "int", width: 10, help: "Cuántas veces se hizo." },
          { header: "Ventas $", type: "money", help: "Suma del Costo." },
          { header: "HWC $", type: "money", help: "Lo que quedó para Holis." },
        ],
        rows: c.flatMap((g) => [
          ...g.rows.map((r) => [g.category, r.name, r.services, r.sales, r.hwc]),
          [g.category, "Subtotal", g.services, g.sales, g.hwc],
        ]),
        // Not the column's sum (the subtotals are rows too) — kept as values.
        totals: ["TOTAL", "", sum(c, (g) => g.services), sum(c, (g) => g.sales), sum(c, (g) => g.hwc)],
      }],
    }],
  };
}

// ── Contabilidad: Cálculo de Pts ─────────────────────────────────────────────

export function pointsCalcExport(data: {
  fromLabel: string; toLabel: string; from: string; to: string;
  report: TherapistReportRow[];
  detail: { entry_date: string | null; therapist: string | null; client: string | null; treatment: string | null; points: number | null; cost: number | null }[];
  now?: Date;
}): { fileName: string; sheets: XSheet[]; guide: XGuide } {
  return {
    fileName: `calculo-pts-${data.from}-a-${data.to}.xlsx`,
    guide: { title: "Guía — qué es cada columna", notes: [`Cálculo de Pts del ${data.fromLabel} al ${data.toLabel}.`] },
    sheets: [{
      name: "Cálculo de Pts",
      title: `Cálculo de Pts — ${data.fromLabel} al ${data.toLabel}`,
      info: ["Puntos de cada terapeuta en esos días. On Call y Out Call no suman puntos.", ...onlyServicesNote(data.report), exportedLine(data.now)],
      blocks: [
        { heading: "Por terapeuta", columns: THERAPIST_COLUMNS, rows: therapistRows(data.report), totals: therapistTotals(data.report) },
        {
          heading: "Detalle: cada tratamiento",
          columns: [
            { header: "Fecha", type: "date", help: "Día del tratamiento." },
            { header: "Terapeuta", width: 18, help: "Quién lo hizo." },
            { header: "Cliente", width: 26, help: "Nombre del cliente." },
            { header: "Tratamiento", width: 34, help: "El tratamiento." },
            { header: "Puntos", type: "number", width: 9, help: "Puntos de ese tratamiento." },
            { header: "Costo $", type: "money", help: "Lo que se cobró, sin IVA." },
          ],
          rows: data.detail.map((d) => [d.entry_date, d.therapist, d.client, d.treatment, d.points, d.cost]),
        },
      ],
    }],
  };
}

// ── Yoga Finance: the month ──────────────────────────────────────────────────

const YOGA_GROUPS: XGroup[] = [
  { id: "cls", label: "Clase", color: GRAY },
  { id: "money", label: "Pagos", color: GREEN },
  { id: "teacher", label: "Teacher", color: SKY },
  { id: "holis", label: "Holis", color: VIOLET },
  { id: "concierge", label: "Concierge", color: AMBER },
  { id: "notes", label: "Notas", color: ROSE },
];

const iva = Math.round(IVA_RATE * 100);

export const YOGA_COLUMNS: XColumn[] = [
  { header: "#", type: "int", width: 5, group: "cls", help: "Número de fila (en el orden en que se ve la hoja)." },
  { header: "Fecha", type: "date", group: "cls", help: "Día de la clase." },
  { header: "Hora", width: 8, group: "cls", help: "Hora de la clase." },
  { header: "Clase", width: 24, group: "cls", help: "La clase (o la venta: membresía, pase…)." },
  { header: "Lugar", width: 12, group: "cls", help: "Dónde fue: HWC = el Studio; si fue afuera, el lugar." },
  { header: "# PAX", type: "int", width: 7, group: "cls", help: "Cuántas personas." },
  { header: "Tipo de cliente", width: 20, group: "cls", help: "Drop in, Local Member, pase, Private class, Pago de clase…" },
  { header: "PayPal $", type: "money", group: "money", help: "Lo que se pagó por PayPal." },
  { header: "Drop In $", type: "money", group: "money", help: "Lo que se pagó en el estudio (efectivo, tarjeta, SINPE…)." },
  { header: "Instructor", width: 16, group: "teacher", help: "Quién dio la clase." },
  { header: "Com. teacher %", type: "pct", width: 10, group: "teacher", help: "El % del teacher." },
  { header: "Com. teacher $", type: "money", group: "teacher", help: `Lo que gana el teacher = (PayPal + Drop In − IVA ${iva}% si aplica − Com. concierge) × %.` },
  { header: "Salario teacher $", type: "money", group: "teacher", help: "Pago fijo al teacher (Pago de clase / NO SHOW)." },
  { header: "¿Pagado?", type: "yesno", width: 10, group: "teacher", help: "Sí = ya se le pagó al teacher." },
  { header: "Taxi $", type: "money", width: 10, group: "holis", help: "Taxi de la clase (va aparte, no se resta en HWC)." },
  { header: "HWC $", type: "money", group: "holis", help: "Lo que queda para Holis = PayPal + Drop In − Com. teacher − Com. concierge." },
  { header: "Concierge", width: 18, group: "concierge", help: "Quién mandó al cliente y cobra comisión." },
  { header: "Com. concierge %", type: "pct", width: 11, group: "concierge", help: "El % del concierge." },
  { header: "Com. concierge $", type: "money", group: "concierge", help: `Lo que se le debe = (PayPal + Drop In − IVA ${iva}% si aplica) × %.` },
  { header: "IVA", type: "yesno", width: 7, group: "concierge", help: `Sí = las comisiones se calculan después de quitar el IVA ${iva}%.` },
  { header: "Notas", width: 30, group: "notes", help: "Notas de la fila (p. ej. el nombre del cliente)." },
];

export function yogaMonthExport(rows: YogaEntry[], opts: { year: number; month: number; filters?: string[]; now?: Date }): { fileName: string; sheets: XSheet[]; guide: XGuide } {
  const name = `${MONTHS_ES[opts.month - 1]} ${opts.year}`;
  const t = yogaTotals(rows);
  const data = rows.map((e, i) => [
    i + 1, e.entry_date, e.time_label, e.yoga_class, e.location, e.pax, e.client_type, num(e.paypal), num(e.drop_in),
    e.instructor, num(e.teacher_pct), teacherCommission(e), e.teacher_pay, !!e.paid, e.taxi, hwcOf(e),
    e.concierge, num(e.concierge_pct), conciergeCommission(e), !!e.iva, e.notes,
  ]);
  return {
    fileName: `yoga-finance-${opts.year}-${String(opts.month).padStart(2, "0")}-${MONTHS_ES[opts.month - 1].toLowerCase()}.xlsx`,
    sheets: [{
      name,
      title: `Yoga Finance — ${name}`,
      info: [
        `${rows.length} ${rows.length === 1 ? "fila" : "filas"} · ${t.classes} ${t.classes === 1 ? "clase" : "clases"} · Holis Wellness Center`,
        ...(opts.filters?.length ? [`Solo lo filtrado — ${opts.filters.join(" · ")}`] : []),
        exportedLine(opts.now),
      ],
      summary: [
        { label: "Clases dadas", value: t.classes, type: "int" },
        { label: "Personas (PAX)", value: t.pax, type: "int" },
        { label: "Ingresos (PayPal + Drop In)", value: t.income, type: "money" },
        { label: "Comisión teachers", value: t.teacherComm, type: "money" },
        { label: "Salario teachers", value: t.teacherPay, type: "money" },
        { label: "Comisión concierge", value: t.concierge, type: "money" },
        { label: "Taxi", value: t.taxi, type: "money" },
        { label: "HWC (queda para Holis)", value: t.hwc, type: "money" },
      ],
      blocks: [{
        groups: YOGA_GROUPS,
        columns: YOGA_COLUMNS,
        rows: data,
        totals: ["TOTAL", "", "", "", "", t.pax, "", t.paypal, t.dropIn, "", "", t.teacherComm, t.teacherPay, "", t.taxi, t.hwc, "", "", t.concierge, "", ""],
      }],
    }],
    guide: {
      title: "Guía — qué es cada columna",
      notes: [`Yoga Finance ${name}. Los montos están en dólares.`, "Pasa el mouse sobre un título de columna en la hoja para ver esta misma explicación."],
    },
  };
}

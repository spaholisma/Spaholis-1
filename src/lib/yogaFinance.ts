/**
 * Yoga Finance — the "Finance Yoga Studio" Excel, worked out the same way:
 *
 *   base             = PayPal + Drop In                      (× 0.87 when the row has IVA)
 *   Com. concierge $ = base × concierge %                    (unless typed by hand)
 *   Com. teacher $   = (base − Com. concierge) × teacher %   (unless typed by hand)
 *   HWC              = PayPal + Drop In − Com. teacher − Com. concierge
 *
 * The month (the Excel's "Income" sheet):
 *   Ganancia neta = HWC − Salario teachers − Gastos mensuales − Depreciación
 *   and in colones: × the month's exchange rate.
 *
 * e.g. a private class, $100 drop-in, Recepción 15%, teacher 50% → concierge
 * $15, teacher $42.50, HWC $42.50. With IVA ($85): concierge $11.09, teacher
 * $31.43, HWC $42.48 (Octubre, row 88).
 */
import { type Asset, equipmentMonthly, normName } from "@/lib/accounting";

export interface YogaEntry {
  id: string;
  year: number;
  month: number;
  entry_date: string | null;
  time_label: string | null;
  pax: number | null;
  yoga_class: string | null;
  location: string | null;
  client_type: string | null;
  paypal: number;
  drop_in: number;
  instructor: string | null;
  teacher_pct: number;
  teacher_comm: number | null;
  teacher_pay: number | null;
  paid: boolean;
  taxi: number | null;
  concierge: string | null;
  concierge_pct: number;
  concierge_comm: number | null;
  iva: boolean;
  notes: string | null;
  sort_order: number;
  source_schedule_id?: string | null;
  source_entry_id?: string | null;
  source_offering_id?: string | null;
  source_key?: string | null;
  created_at?: string;
}

export type YogaListKind = "class" | "client_type" | "instructor" | "concierge" | "location" | "pct";

export interface YogaListItem {
  id: string;
  kind: YogaListKind;
  label: string;
  calendar_names: string | null;
  pay_per_class: number | null;
  pay_no_show: number | null;
  default_pct: number | null;
  sort_order: number;
  active: boolean;
}

export interface YogaExpenseItem {
  id: string;
  year: number;
  section: string | null;
  label: string;
  amounts: (number | null)[];
  sort_order: number;
}

export interface YogaMonthSetting {
  year: number;
  month: number;
  exchange_rate: number | null;
  depreciation: number | null;
}

export interface YogaPayout {
  id: string;
  year: number;
  month: number;
  week_start: string | null;
  week_label: string | null;
  instructor: string;
  amount: number | null;
  paid_by: string | null;
  note: string | null;
}

export const IVA_RATE = 0.13;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const num = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** What the client paid on the row (PayPal + Drop In). */
export const income = (e: Pick<YogaEntry, "paypal" | "drop_in">) => round2(num(e.paypal) + num(e.drop_in));

const base = (e: Pick<YogaEntry, "paypal" | "drop_in" | "iva">) => income(e) * (e.iva ? 1 - IVA_RATE : 1);

export function conciergeCommission(e: Pick<YogaEntry, "paypal" | "drop_in" | "iva" | "concierge_pct" | "concierge_comm">): number {
  if (e.concierge_comm != null) return num(e.concierge_comm);
  return round2(base(e) * num(e.concierge_pct) / 100);
}

export function teacherCommission(
  e: Pick<YogaEntry, "paypal" | "drop_in" | "iva" | "concierge_pct" | "concierge_comm" | "teacher_pct" | "teacher_comm">,
): number {
  if (e.teacher_comm != null) return num(e.teacher_comm);
  return round2((base(e) - conciergeCommission(e)) * num(e.teacher_pct) / 100);
}

/** What stays with Holis (the Excel's HWC EARNINGS). */
export function hwcOf(e: Pick<YogaEntry, "paypal" | "drop_in" | "iva" | "concierge_pct" | "concierge_comm" | "teacher_pct" | "teacher_comm">): number {
  return round2(income(e) - teacherCommission(e) - conciergeCommission(e));
}

/** The rows that are the teacher's pay, not people: "Pago de clase" / a NO SHOW pay. */
export const isPayRow = (e: Pick<YogaEntry, "client_type">) => ["pago de clase", "no show"].includes(normName(e.client_type));

export interface YogaTotals {
  rows: number;
  /** Classes given: different date + time + class. */
  classes: number;
  pax: number;
  paypal: number;
  dropIn: number;
  income: number;
  teacherComm: number;
  teacherPay: number;
  concierge: number;
  taxi: number;
  hwc: number;
}

export function yogaTotals(entries: YogaEntry[]): YogaTotals {
  const t: YogaTotals = { rows: entries.length, classes: 0, pax: 0, paypal: 0, dropIn: 0, income: 0, teacherComm: 0, teacherPay: 0, concierge: 0, taxi: 0, hwc: 0 };
  const sessions = new Set<string>();
  for (const e of entries) {
    if (e.yoga_class && e.entry_date && (e.time_label || isPayRow(e))) sessions.add(`${e.entry_date}|${e.time_label ?? ""}|${normName(e.yoga_class)}`);
    if (!isPayRow(e)) t.pax += num(e.pax);
    t.paypal += num(e.paypal);
    t.dropIn += num(e.drop_in);
    t.teacherComm += teacherCommission(e);
    t.teacherPay += num(e.teacher_pay);
    t.concierge += conciergeCommission(e);
    t.taxi += num(e.taxi);
    t.hwc += hwcOf(e);
  }
  t.classes = sessions.size;
  t.income = t.paypal + t.dropIn;
  for (const k of ["paypal", "dropIn", "income", "teacherComm", "teacherPay", "concierge", "taxi", "hwc"] as const) t[k] = round2(t[k]);
  return t;
}

/** The month's expenses (Monthly Expences, dollars). */
export function monthExpenses(items: YogaExpenseItem[], month: number): number {
  return round2(items.reduce((s, it) => s + num(it.amounts?.[month - 1]), 0));
}

export interface YogaIncomeRow {
  month: number;
  hwc: number;
  teacherPay: number;
  expenses: number;
  depreciation: number;
  net: number;
  rate: number | null;
  netCrc: number | null;
}

/** One line of the "Income" sheet. */
export function yogaIncomeRow(month: number, entries: YogaEntry[], items: YogaExpenseItem[], setting: YogaMonthSetting | undefined, assets: Asset[]): YogaIncomeRow {
  const t = yogaTotals(entries);
  const expenses = monthExpenses(items, month);
  const depreciation = round2(setting?.depreciation != null ? num(setting.depreciation) : equipmentMonthly(assets));
  const net = round2(t.hwc - t.teacherPay - expenses - depreciation);
  const rate = setting?.exchange_rate != null ? num(setting.exchange_rate) : null;
  return { month, hwc: t.hwc, teacherPay: t.teacherPay, expenses, depreciation, net, rate, netCrc: rate ? Math.round(net * rate) : null };
}

// ── Weekly teacher payments (the "Pagado Por" blocks) ───────────────────────

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The month's weeks, Monday to Sunday, cut at the month's edges. */
export function weeksOfMonth(year: number, month: number): { start: string; from: string; to: string }[] {
  const out: { start: string; from: string; to: string }[] = [];
  const first = new Date(year, month - 1, 1);
  const last = new Date(year, month, 0);
  const monday = new Date(first);
  monday.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  for (let m = monday; m <= last; m = new Date(m.getFullYear(), m.getMonth(), m.getDate() + 7)) {
    const sunday = new Date(m.getFullYear(), m.getMonth(), m.getDate() + 6);
    out.push({ start: iso(m), from: iso(m < first ? first : m), to: iso(sunday > last ? last : sunday) });
  }
  return out;
}

/** What each teacher earns: the class pay + the % of private classes. */
export const owedOf = (e: YogaEntry) => round2(num(e.teacher_pay) + teacherCommission(e));

/** Each teacher's pay per week of the month (only teachers with something). */
export function weeklyPay(entries: YogaEntry[], year: number, month: number) {
  const weeks = weeksOfMonth(year, month);
  const names = new Map<string, string>();
  const amounts = new Map<string, number[]>();
  for (const e of entries) {
    const owed = owedOf(e);
    if (!owed || !e.entry_date) continue;
    const k = normName(e.instructor) || "—";
    if (!names.has(k)) names.set(k, (e.instructor ?? "").trim() || "Sin teacher");
    const w = weeks.findIndex((wk) => e.entry_date! >= wk.from && e.entry_date! <= wk.to);
    if (w < 0) continue;
    const arr = amounts.get(k) ?? weeks.map(() => 0);
    arr[w] = round2(arr[w] + owed);
    amounts.set(k, arr);
  }
  const teachers = [...amounts.entries()]
    .map(([k, a]) => ({ key: k, name: names.get(k)!, amounts: a, total: round2(a.reduce((s, x) => s + x, 0)) }))
    .sort((a, b) => b.total - a.total);
  return { weeks, teachers };
}

// ── Reports ──────────────────────────────────────────────────────────────────

function group<T>(entries: YogaEntry[], keyOf: (e: YogaEntry) => string | null | undefined, empty: string, init: () => T, add: (acc: T, e: YogaEntry) => void) {
  const groups = new Map<string, { names: Map<string, number>; acc: T }>();
  for (const e of entries) {
    const raw = (keyOf(e) ?? "").replace(/\s+/g, " ").trim() || empty;
    const k = normName(raw);
    let g = groups.get(k);
    if (!g) { g = { names: new Map(), acc: init() }; groups.set(k, g); }
    g.names.set(raw, (g.names.get(raw) ?? 0) + 1);
    add(g.acc, e);
  }
  return [...groups.values()].map((g) => ({ name: [...g.names.entries()].sort((a, b) => b[1] - a[1])[0][0], ...g.acc }));
}

export function teacherReport(entries: YogaEntry[]) {
  return group(entries.filter((e) => normName(e.instructor) !== ""), (e) => e.instructor, "—",
    () => ({ classes: 0, noShows: 0, pay: 0, commission: 0, total: 0, income: 0 }),
    (a, e) => {
      if (normName(e.client_type) === "pago de clase") a.classes += 1;
      if (normName(e.client_type) === "no show") a.noShows += 1;
      a.pay = round2(a.pay + num(e.teacher_pay));
      a.commission = round2(a.commission + teacherCommission(e));
      a.income = round2(a.income + income(e));
      a.total = round2(a.pay + a.commission);
    }).sort((a, b) => b.total - a.total);
}

export function clientTypeReport(entries: YogaEntry[]) {
  return group(entries.filter((e) => !isPayRow(e)), (e) => e.client_type, "Sin tipo",
    () => ({ rows: 0, pax: 0, income: 0, hwc: 0 }),
    (a, e) => { a.rows += 1; a.pax += num(e.pax); a.income = round2(a.income + income(e)); a.hwc = round2(a.hwc + hwcOf(e)); })
    .sort((a, b) => b.income - a.income || b.pax - a.pax);
}

/**
 * The Excel writes a membership / pass / towel / studio-rent SALE in the class
 * column ("Local Monthly Membership", "5 Class Pass Tourist", "Towel Rent"…).
 * Those are not classes: the reports list them apart.
 */
export const isProductName = (name: string | null | undefined) =>
  /\b(membership|membres[ií]a|pass|unlimited|towel|alquiler)\b/i.test(name ?? "");

/** Membership / pass / other sales, by product: how many sales and the money. */
export function productReport(entries: YogaEntry[]) {
  return group(entries.filter((e) => isProductName(e.yoga_class)), (e) => e.yoga_class, "—",
    () => ({ sales: 0, income: 0 }),
    (a, e) => { if (income(e) > 0) a.sales += 1; a.income = round2(a.income + income(e)); })
    .sort((a, b) => b.income - a.income || b.sales - a.sales);
}

export function classReport(entries: YogaEntry[]) {
  const sessions = new Map<string, Set<string>>();
  const rows = group(entries.filter((e) => normName(e.yoga_class) !== "" && !isProductName(e.yoga_class)), (e) => e.yoga_class, "—",
    () => ({ sessions: 0, pax: 0, income: 0, pay: 0 }),
    (a, e) => {
      const k = normName(e.yoga_class);
      if (!sessions.has(k)) sessions.set(k, new Set());
      if (e.entry_date) sessions.get(k)!.add(`${e.entry_date}|${e.time_label ?? ""}`);
      if (!isPayRow(e)) a.pax += num(e.pax);
      a.income = round2(a.income + income(e));
      a.pay = round2(a.pay + num(e.teacher_pay) + teacherCommission(e));
    });
  return rows.map((r) => ({ ...r, sessions: sessions.get(normName(r.name))?.size ?? 0 })).sort((a, b) => b.income - a.income || b.pax - a.pax);
}

// ── CSV ──────────────────────────────────────────────────────────────────────

const CSV_HEADERS = [
  "Hora", "# PAX", "Clase", "Lugar", "Fecha", "Tipo de cliente", "PayPal $", "Drop In $", "Instructor", "Com. teacher %",
  "Com. teacher $", "Salario teacher", "Pagado", "Taxi", "HWC", "Concierge", "Com. concierge %", "Com. concierge $", "IVA", "Notas",
];
const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function yogaEntriesToCsv(entries: YogaEntry[]): string {
  const lines = [CSV_HEADERS.join(",")];
  for (const e of entries) {
    lines.push([
      e.time_label, e.pax, e.yoga_class, e.location, e.entry_date, e.client_type, num(e.paypal), num(e.drop_in), e.instructor,
      num(e.teacher_pct), teacherCommission(e), e.teacher_pay ?? "", e.paid ? "Sí" : "", e.taxi ?? "", hwcOf(e), e.concierge,
      num(e.concierge_pct), conciergeCommission(e), e.iva ? "Sí" : "", e.notes,
    ].map(csvCell).join(","));
  }
  const t = yogaTotals(entries);
  lines.push(["TOTAL", t.pax, "", "", "", "", t.paypal, t.dropIn, "", "", t.teacherComm, t.teacherPay, "", t.taxi, t.hwc, "", "", t.concierge, "", ""].map(csvCell).join(","));
  return "﻿" + lines.join("\r\n");
}

/** Rows in the order of the Excel: by day, then hour, then the class's own order. */
export function sortEntries(entries: YogaEntry[]): YogaEntry[] {
  return [...entries].sort((a, b) =>
    (a.entry_date ?? "9999").localeCompare(b.entry_date ?? "9999")
    || (a.time_label ?? "99").localeCompare(b.time_label ?? "99")
    || normName(a.yoga_class).localeCompare(normName(b.yoga_class))
    || num(a.sort_order) - num(b.sort_order)
    || (a.created_at ?? "").localeCompare(b.created_at ?? ""));
}

// ── The class window (Add attendee) → Yoga Finance ───────────────────────────
// The attendee's label IS the Tipo de cliente; picking it fills the price and
// the payment method the studio always uses for it. The payment method decides
// the column: PayPal → PayPal $, anything else paid → Drop In $.

export const DROP_IN_LOCAL_PRICE = 11;
export const DROP_IN_TOURIST_PRICE = 23;

export interface AttendeeDefaults { total_price: number; payment_method: string; payment_status: string }

/** What a label sets in the Add attendee window (null = leave the price/method alone). */
export function attendeeDefaults(label: string | null | undefined): AttendeeDefaults | null {
  const n = normName(label);
  if (!n || n === "no show") return null;
  if (n === "drop in local") return { total_price: DROP_IN_LOCAL_PRICE, payment_method: "cash", payment_status: "paid" };
  if (n === "pendiente local") return { total_price: DROP_IN_LOCAL_PRICE, payment_method: "cash", payment_status: "pending" };
  if (n === "drop in turist" || n === "drop in tourist") return { total_price: DROP_IN_TOURIST_PRICE, payment_method: "cash", payment_status: "paid" };
  if (["staff", "free", "free buddy pass", "free amigos eve"].includes(n)) return { total_price: 0, payment_method: "complimentary", payment_status: "waived" };
  // Members, passes, credits: the class is already paid by what they bought.
  return { total_price: 0, payment_method: "offering", payment_status: "paid" };
}

/** Where an attendee's money lands in Yoga Finance (same rule as the sync). */
export function yogaColumnOf(method: string | null | undefined, status: string | null | undefined, price: number): "PayPal" | "Drop In" | "none" | "pending" {
  if (!(Number(price) > 0)) return "none";
  if (status !== "paid") return "pending";
  return method === "paypal" ? "PayPal" : "Drop In";
}

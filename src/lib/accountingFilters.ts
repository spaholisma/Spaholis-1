import { type AccountingEntry, hotelCommission, hwcAmount, money, normName, therapistCommission } from "@/lib/accounting";

/**
 * The month's sheet, filtered by column like Excel's header arrows: tick the
 * names wanted (or a from–to on numbers and dates), several columns at once,
 * and sort. Only what is shown changes — never the rows saved.
 */

export type FilterColumn =
  | "client" | "tl" | "treatment" | "location" | "entry_date" | "cost"
  | "therapist" | "points" | "therapist_pct" | "therapist_amount" | "paid" | "hwc"
  | "hotel" | "hotel_pct" | "hotel_amount" | "notes";

export type FilterKind = "text" | "number" | "date";

export const FILTER_COLUMNS: Record<FilterColumn, { label: string; kind: FilterKind }> = {
  client: { label: "Cliente", kind: "text" },
  tl: { label: "T/L", kind: "text" },
  treatment: { label: "Tratamiento", kind: "text" },
  location: { label: "Lugar", kind: "text" },
  entry_date: { label: "Fecha", kind: "date" },
  cost: { label: "Costo", kind: "number" },
  therapist: { label: "Terapeuta", kind: "text" },
  points: { label: "Puntos", kind: "number" },
  therapist_pct: { label: "Com. % terapeuta", kind: "number" },
  therapist_amount: { label: "Com. $ terapeuta", kind: "number" },
  paid: { label: "¿Pagado?", kind: "text" },
  hwc: { label: "HWC", kind: "number" },
  hotel: { label: "Hotel / Villa", kind: "text" },
  hotel_pct: { label: "Com. % hotel", kind: "number" },
  hotel_amount: { label: "Com. $ hotel", kind: "number" },
  notes: { label: "Notas", kind: "text" },
};

/** values = the ticked ones (their keys); min / max = a range, both ends included. */
export interface ColumnFilter { values?: string[]; min?: number | string; max?: number | string }
export type SheetFilters = Partial<Record<FilterColumn, ColumnFilter>>;

export const EMPTY_LABEL = "(Vacías)";

type PointsOf = (e: AccountingEntry) => number | null;

/** What the cell shows: a number, a date (yyyy-MM-dd), a text, or null when empty. */
export function cellValue(e: AccountingEntry, col: FilterColumn, pointsOf: PointsOf): string | number | null {
  switch (col) {
    case "cost": return Number(e.cost) || 0;
    case "points": return pointsOf(e);
    case "therapist_pct": return Number(e.therapist_pct) || 0;
    case "hotel_pct": return Number(e.hotel_pct) || 0;
    case "therapist_amount": return therapistCommission(e);
    case "hotel_amount": return hotelCommission(e);
    case "hwc": return hwcAmount(e);
    case "paid": return e.therapist_paid ? "Sí" : "No";
    case "entry_date": return e.entry_date || null;
    default: return (e[col] ?? "").replace(/\s+/g, " ").trim() || null;
  }
}

/** The same name typed in different ways (capitals, accents, spaces) is one value. */
const keyOf = (v: string | number | null) => (v == null ? "" : typeof v === "number" ? String(v) : normName(v));

export const fmtDay = (d: string) => d.split("-").reverse().join("/");

function labelOf(v: string | number | null, col: FilterColumn): string {
  if (v == null) return EMPTY_LABEL;
  if (typeof v === "number") return col === "points" ? String(v) : col.endsWith("_pct") ? `${v}%` : money(v);
  return col === "entry_date" ? fmtDay(v) : v;
}

export const isFilterActive = (f: ColumnFilter | undefined) => !!f && (!!f.values || f.min != null || f.max != null);

function passes(e: AccountingEntry, col: FilterColumn, f: ColumnFilter, pointsOf: PointsOf): boolean {
  const v = cellValue(e, col, pointsOf);
  if (f.values && !f.values.includes(keyOf(v))) return false;
  if (f.min != null && (v == null || v < f.min)) return false;
  if (f.max != null && (v == null || v > f.max)) return false;
  return true;
}

/** The rows that meet every column's filter (but `except`'s, to list its choices). */
export function filterEntries(rows: AccountingEntry[], filters: SheetFilters, pointsOf: PointsOf, except?: FilterColumn): AccountingEntry[] {
  const on = (Object.keys(filters) as FilterColumn[]).filter((c) => c !== except && isFilterActive(filters[c]));
  return on.length === 0 ? rows : rows.filter((e) => on.every((c) => passes(e, c, filters[c]!, pointsOf)));
}

export interface FilterOption { key: string; label: string; count: number }

const compare = (a: string | number | null, b: string | number | null) =>
  a == null || b == null ? (a == null ? 1 : 0) - (b == null ? 1 : 0)
    : typeof a === "number" && typeof b === "number" ? a - b
      : String(a).localeCompare(String(b), "es", { numeric: true, sensitivity: "base" });

/** The different values of a column, with how many rows have each; the empty ones last. */
export function filterOptions(rows: AccountingEntry[], col: FilterColumn, pointsOf: PointsOf): FilterOption[] {
  const m = new Map<string, { v: string | number | null; spellings: Map<string, number>; count: number }>();
  for (const e of rows) {
    const v = cellValue(e, col, pointsOf);
    const k = keyOf(v);
    if (!m.has(k)) m.set(k, { v, spellings: new Map(), count: 0 });
    const o = m.get(k)!;
    o.count += 1;
    const l = labelOf(v, col);
    o.spellings.set(l, (o.spellings.get(l) ?? 0) + 1);
  }
  return [...m.entries()]
    .sort(([, a], [, b]) => compare(a.v, b.v))
    .map(([key, o]) => ({ key, count: o.count, label: [...o.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0] }));
}

/** The ids in the order of a column (empty cells always last, as in Excel). */
export function sortedIds(rows: AccountingEntry[], col: FilterColumn, dir: "asc" | "desc", pointsOf: PointsOf): string[] {
  return rows
    .map((e, i) => ({ id: e.id, i, v: cellValue(e, col, pointsOf) }))
    .sort((a, b) => {
      const c = compare(a.v, b.v);
      return (dir === "desc" && a.v != null && b.v != null ? -c : c) || a.i - b.i;
    })
    .map((x) => x.id);
}

/** "Terapeuta: Jenny, Susana" — for the line over the sheet. */
export function describeFilter(col: FilterColumn, f: ColumnFilter, rows: AccountingEntry[], pointsOf: PointsOf): string {
  const parts: string[] = [];
  if (f.values) {
    const labels = new Map(filterOptions(rows, col, pointsOf).map((o) => [o.key, o.label]));
    const names = f.values.map((k) => labels.get(k) ?? (k || EMPTY_LABEL));
    parts.push(names.length > 3 ? `${names.slice(0, 2).join(", ")} y ${names.length - 2} más` : names.join(", "));
  }
  const show = (v: number | string) => labelOf(v, col);
  if (f.min != null && f.max != null) parts.push(f.min === f.max ? show(f.min) : `${show(f.min)} a ${show(f.max)}`);
  else if (f.min != null) parts.push(`desde ${show(f.min)}`);
  else if (f.max != null) parts.push(`hasta ${show(f.max)}`);
  return `${FILTER_COLUMNS[col].label}: ${parts.join(" · ")}`;
}

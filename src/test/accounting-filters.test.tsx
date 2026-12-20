import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { AccountingEntry } from "@/lib/accounting";
import { describeFilter, filterEntries, filterOptions, sortedIds } from "@/lib/accountingFilters";
import { ColumnFilterHeader } from "@/components/admin/accounting/ColumnFilter";

// Contabilidad: Excel-like filters on the sheet's column titles.

const row = (id: string, p: Partial<AccountingEntry>): AccountingEntry => ({
  id, year: 2026, month: 12, client: null, tl: null, treatment: null, location: "HWC", entry_date: null,
  cost: 0, therapist: null, therapist_pct: 0, therapist_amount: null, therapist_paid: false,
  hotel: null, hotel_pct: 0, hotel_amount: null, notes: null, ...p,
});
const rows = [
  row("a", { therapist: "Jenny", cost: 100, entry_date: "2026-12-03", therapist_pct: 40, treatment: "Couples 60 min" }),
  row("b", { therapist: "jenny ", cost: 90, entry_date: "2026-12-10", treatment: "Pure Bliss 60 min", therapist_paid: true }),
  row("c", { therapist: "Susana", cost: 200, entry_date: "2026-12-05", treatment: "Couples 90 min" }),
  row("d", { cost: 50 }),
];
const pts = (e: AccountingEntry) => (e.treatment ? 1 : null);
const ids = (l: AccountingEntry[]) => l.map((e) => e.id).join("");

describe("accounting filters", () => {
  it("one column: the same name typed differently is one choice; empty ones can be picked", () => {
    expect(filterOptions(rows, "therapist", pts)).toEqual([
      { key: "jenny", label: "Jenny", count: 2 }, { key: "susana", label: "Susana", count: 1 }, { key: "", label: "(Vacías)", count: 1 },
    ]);
    expect(ids(filterEntries(rows, { therapist: { values: ["jenny"] } }, pts))).toBe("ab");
    expect(ids(filterEntries(rows, { therapist: { values: [""] } }, pts))).toBe("d");
  });
  it("several columns at once; a column's own filter doesn't limit its choices", () => {
    const f = { therapist: { values: ["jenny"] }, paid: { values: ["no"] } };
    expect(ids(filterEntries(rows, f, pts))).toBe("a");
    expect(filterOptions(filterEntries(rows, f, pts, "therapist"), "therapist", pts).map((o) => o.label)).toEqual(["Jenny", "Susana", "(Vacías)"]);
  });
  it("from–to on money (also the calculated ones) and dates; empty cells are left out", () => {
    expect(ids(filterEntries(rows, { cost: { min: 90, max: 100 } }, pts))).toBe("ab");
    expect(ids(filterEntries(rows, { therapist_amount: { min: 1 } }, pts))).toBe("a");
    expect(ids(filterEntries(rows, { hwc: { max: 60 } }, pts))).toBe("ad");
    expect(ids(filterEntries(rows, { entry_date: { min: "2026-12-04", max: "2026-12-31" } }, pts))).toBe("bc");
  });
  it("sorts with the empty cells last both ways", () => {
    expect(sortedIds(rows, "entry_date", "asc", pts).join("")).toBe("acbd");
    expect(sortedIds(rows, "entry_date", "desc", pts).join("")).toBe("bcad");
    expect(sortedIds(rows, "cost", "desc", pts).join("")).toBe("cabd");
  });
  it("says what is filtered", () => {
    expect(describeFilter("therapist", { values: ["jenny", "susana"] }, rows, pts)).toBe("Terapeuta: Jenny, Susana");
    expect(describeFilter("entry_date", { min: "2026-12-01", max: "2026-12-15" }, rows, pts)).toBe("Fecha: 01/12/2026 a 15/12/2026");
    expect(describeFilter("cost", { min: 90 }, rows, pts)).toBe("Costo: desde $90");
  });
});

describe("the column's window", () => {
  const open = (col: any, filter?: any) => {
    const onFilter = vi.fn();
    render(<ColumnFilterHeader col={col} title="X" filter={filter} sort={null} getOptions={() => filterOptions(rows, col, pts)} onFilter={onFilter} onSort={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Filtrar/ }));
    return onFilter;
  };
  it("search + Aplicar keeps what was found", () => {
    const f = open("treatment");
    fireEvent.change(screen.getByLabelText("Buscar en Tratamiento"), { target: { value: "coup" } });
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(f).toHaveBeenCalledWith({ values: ["couples 60 min", "couples 90 min"] });
  });
  it("unticking one, 'solo', and nothing changed", () => {
    const f = open("therapist");
    fireEvent.click(screen.getByRole("checkbox", { name: /Susana/ }));
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(f).toHaveBeenLastCalledWith({ values: ["jenny", ""] });
    fireEvent.click(screen.getByRole("button", { name: /Filtrar/ }));
    fireEvent.click(screen.getByRole("button", { name: "Solo Jenny" }));
    expect(f).toHaveBeenLastCalledWith({ values: ["jenny"] });
    fireEvent.click(screen.getByRole("button", { name: /Filtrar/ }));
    fireEvent.click(screen.getByRole("button", { name: "Aplicar" }));
    expect(f).toHaveBeenLastCalledWith(null);
  });
  it("Aplicar is off with nothing ticked or a backwards range", () => {
    open("cost");
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "200" } });
    fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "100" } });
    expect((screen.getByRole("button", { name: "Aplicar" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "" } });
    expect((screen.getByRole("button", { name: "Aplicar" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("checkbox", { name: "Seleccionar todo" }));
    expect((screen.getByRole("button", { name: "Aplicar" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

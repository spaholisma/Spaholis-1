import { describe, expect, it, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { periodRange, type AccountingListItem } from "@/lib/accounting";

// 1) Precio local in the database (Agenda → Contabilidad).
// 2) Contabilidad → Reportes → Terapeutas → "Cálculo de Pts" (points between two dates).

const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const sql = read("supabase/migrations/20261213120000_calendar_local_price.sql");

describe("Precio local → Contabilidad (migration)", () => {
  it("adds the flag, defaulting to normal price", () => {
    expect(sql).toContain("add column if not exists local_price boolean not null default false");
  });
  it("local: Costo = Cobrar as it is; otherwise ÷ 1.13 as before", () => {
    expect(sql).toContain("when v_local then round(v_cost, 2)\n                else round(v_cost / 1.13, 2) end;");
    expect(sql).toContain("(case when v_local then round(v_am, 2) else round(v_am / 1.13, 2) end)");
  });
  it("website bookings are never local", () => {
    expect(sql).toMatch(/where b\.id = _booking_id;\n\s+v_found := found;\n\s+v_local := false;/);
  });
  it("T/L = Local only on local entries; rows never local are left alone", () => {
    expect(sql).toContain("v_tl := case when v_local then coalesce(public.acc_list_label('tl', 'Local'), 'Local') else null end;");
    expect(sql).toContain("and x.source_snapshot ? 'tl')) then");
    expect(sql).toContain("tl = v_row.tl,");
  });
});

describe("periodRange", () => {
  it("gives a month's first and last day, or the whole year", () => {
    expect(periodRange(2026, 12)).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(periodRange(2026, 2)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(periodRange(2028, 2)).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(periodRange(2026, null)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });
});

// ── Cálculo de Pts ──────────────────────────────────────────────────────────
const queries: { gte?: [string, string]; lte?: [string, string] }[] = [];
let rows: any[] = [];

vi.mock("@/integrations/supabase/client", () => {
  const from = () => {
    const call: any = {};
    queries.push(call);
    const chain: any = {
      select: () => chain,
      gte: (c: string, v: string) => { call.gte = [c, v]; return chain; },
      lte: (c: string, v: string) => { call.lte = [c, v]; return chain; },
      order: () => chain,
      range: () => Promise.resolve({
        data: rows.filter((r) => r.entry_date >= call.gte[1] && r.entry_date <= call.lte[1]),
        error: null,
      }),
    };
    return chain;
  };
  return { supabase: { from } };
});

import { TherapistPointsCalc } from "@/components/admin/accounting/TherapistPointsCalc";

const row = (o: Partial<any>) => ({
  id: o.id, year: 2026, month: 12, client: "C", tl: null, treatment: "Pure Bliss 60 min", location: null,
  entry_date: "2026-12-01", cost: 100, therapist: "Jenny", therapist_pct: 0, therapist_amount: null, therapist_paid: false,
  hotel: null, hotel_pct: 0, hotel_amount: null, notes: null, points: null, ...o,
});
const lists = [
  { id: "a", kind: "treatment", label: "Pure Bliss 60 min", points: 1 },
  { id: "b", kind: "treatment", label: "Somato Awareness System 120", points: 2 },
] as unknown as AccountingListItem[];

describe("Cálculo de Pts", () => {
  beforeEach(() => {
    queries.length = 0;
    rows = [
      row({ id: "1", entry_date: "2026-11-29", therapist: "Jenny", treatment: "Somato Awareness System 120" }),
      row({ id: "2", entry_date: "2026-12-05", therapist: "Jenny" }),
      row({ id: "3", entry_date: "2026-12-10", therapist: "Susana", treatment: "Somato Awareness System 120" }),
      row({ id: "4", entry_date: "2026-12-20", therapist: "Susana" }), // outside 29 nov – 13 dic
      row({ id: "5", entry_date: "2026-12-12", therapist: "Thiara", points: 3 }), // own points win
      row({ id: "6", entry_date: "2026-12-12", therapist: "Thiara", treatment: "Salary", cost: 0 }), // payroll: no points
    ];
  });

  it("adds up each therapist's points between the two dates, across months", async () => {
    render(<TherapistPointsCalc lists={lists} defaultRange={{ from: "2026-12-01", to: "2026-12-31" }} />);
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2026-11-29" } });
    fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "2026-12-13" } });
    await waitFor(() => expect(queries.at(-1)).toMatchObject({ gte: ["entry_date", "2026-11-29"], lte: ["entry_date", "2026-12-13"] }));

    const table = await screen.findByRole("table");
    await waitFor(() => expect(within(table).getByRole("button", { name: /Jenny/ })).toBeTruthy());
    const line = (name: RegExp) => within(table).getByRole("button", { name }).closest("tr")!;
    // Jenny: Somato 2 + Pure Bliss 1 = 3 · Susana: only the 10th (2) · Thiara: own 3
    expect(within(line(/Jenny/)).getAllByRole("cell")[1].textContent).toBe("3");
    expect(within(line(/Susana/)).getAllByRole("cell")[1].textContent).toBe("2");
    expect(within(line(/Thiara/)).getAllByRole("cell")[1].textContent).toBe("3");
    const foot = table.querySelector("tfoot tr")!;
    expect(within(foot as HTMLElement).getAllByRole("cell")[1].textContent).toBe("8");

    // Tapping a name lists her treatments in those dates.
    fireEvent.click(within(table).getByRole("button", { name: /Jenny/ }));
    expect(within(table).getByText("29/11/2026")).toBeTruthy();
    expect(within(table).getByText("05/12/2026")).toBeTruthy();
  });

  it("a therapist who doesn't sum points shows only her services, and no money in the totals", async () => {
    rows = [
      row({ id: "1", therapist: "Jenny", cost: 100, therapist_pct: 10 }),
      row({ id: "2", therapist: "Ashley", cost: 200, therapist_pct: 40, treatment: "Somato Awareness System 120" }),
    ];
    const noPts = [...lists, { id: "c", kind: "therapist", label: "Ashley", points: 0 }] as unknown as AccountingListItem[];
    render(<TherapistPointsCalc lists={noPts} defaultRange={{ from: "2026-12-01", to: "2026-12-31" }} />);
    const table = await screen.findByRole("table");
    const ashley = (await within(table).findByRole("button", { name: /Ashley/ })).closest("tr")!;
    const text = (tr: Element) => within(tr as HTMLElement).getAllByRole("cell").slice(1).map((c) => c.textContent);
    expect(text(ashley)).toEqual(["—", "1", "—", "—", "—", "—", "—"]);
    expect(text(table.querySelector("tfoot tr")!)).toEqual(["1", "2", "$100", "$10", "$0", "$0", "$10"]);
    fireEvent.click(within(table).getByRole("button", { name: /Ashley/ }));
    expect(within(table).getByText("Somato Awareness System 120")).toBeTruthy();
    expect(within(table).queryByText(/\$200/)).toBeNull();
  });

  it("asks for valid dates when Desde is after Hasta", () => {
    render(<TherapistPointsCalc lists={lists} defaultRange={{ from: "2026-12-01", to: "2026-12-31" }} />);
    fireEvent.change(screen.getByLabelText("Desde"), { target: { value: "2027-01-05" } });
    expect(screen.getByText(/no puede ser después de/)).toBeTruthy();
  });
});

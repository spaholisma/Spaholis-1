import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  entryAccountingRows, extrasToForm, extrasToSave, nextExtraSlot, type ExtraTreatment,
} from "@/components/admin/calendar/AccountingFields";
import { bookingDetailsLine, extraTreatmentsOf, parseCharge } from "@/components/admin/AdminInternalCalendars";

const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const sql = read("supabase/migrations/20261204120000_calendar_multi_treatments.sql");
const x = (slot: number, t: 1 | 2, treatment: string, amount: string): ExtraTreatment => ({ slot, t, treatment, amount });

describe("Agenda: up to 4 treatments per therapist", () => {
  it("gives each new treatment a fixed slot — Terapeuta 2–4, 2º terapeuta 5–8", () => {
    expect(nextExtraSlot([], 1)).toBe(2);
    expect(nextExtraSlot([x(2, 1, "", ""), x(4, 1, "", "")], 1)).toBe(3);
    expect(nextExtraSlot([x(2, 1, "", ""), x(3, 1, "", ""), x(4, 1, "", "")], 1)).toBeNull();
    expect(nextExtraSlot([x(2, 1, "", "")], 2)).toBe(5);
    expect(nextExtraSlot([5, 6, 7, 8].map((s) => x(s, 2, "", "")), 2)).toBeNull();
  });

  it("saves only filled lines, drops the 2º terapeuta's when there is none, and stops on a bad amount", () => {
    const extras = [x(2, 1, " Pure  Bliss 60 min ", "101.50"), x(3, 1, "", ""), x(5, 2, "Couples 60 min", "98")];
    expect(extrasToSave(extras, true, parseCharge).items).toEqual([
      { slot: 2, t: 1, treatment: "Pure Bliss 60 min", amount: 101.5 },
      { slot: 5, t: 2, treatment: "Couples 60 min", amount: 98 },
    ]);
    expect(extrasToSave(extras, false, parseCharge).items).toHaveLength(1);
    expect(extrasToSave([x(2, 1, "Pure Bliss", "abc")], false, parseCharge).badSlot).toBe(2);
  });

  it("reads back what was saved (bad items ignored)", () => {
    expect(extrasToForm([{ slot: 3, t: 1, treatment: "B", amount: 97 }, { slot: 9, t: 1, treatment: "x", amount: 1 }, { slot: 2, t: 1, treatment: "A", amount: null }, "junk"]))
      .toEqual([x(2, 1, "A", ""), x(3, 1, "B", "97")]);
    expect(extrasToForm(null)).toEqual([]);
  });

  it("counts the rows of Contabilidad like the database does", () => {
    const base = { client: "Ana", therapist: "Susana", therapist2: "", treatment: "Holisynergie 90 min", cost: 97, parse: parseCharge };
    expect(entryAccountingRows({ ...base, extras: [] })).toEqual({ rows: 1, missing: [], charged: 97, cost: 85.84 });
    expect(entryAccountingRows({ ...base, extras: [x(2, 1, "Holisynergie 90 min", "97"), x(3, 1, "Pure Bliss", "101")] }).rows).toBe(3);
    // 2º terapeuta without his own: shares the first (2 rows); with his own: one per treatment.
    expect(entryAccountingRows({ ...base, therapist2: "Jenny", extras: [] }).rows).toBe(2);
    expect(entryAccountingRows({ ...base, therapist2: "Jenny", extras: [x(5, 2, "Couples 60 min", "98")] }).rows).toBe(2);
    expect(entryAccountingRows({ ...base, client: "", extras: [] })).toEqual({ rows: 0, missing: ["Cliente"], charged: 0, cost: 0 });
    expect(entryAccountingRows({ ...base, treatment: "", cost: null, extras: [] }).missing).toEqual(["Tratamiento", "Cobrar"]);
    expect(entryAccountingRows({ ...base, treatment: "", cost: null, extras: [x(2, 1, "Pure Bliss", "101")] }).rows).toBe(1);
  });

  it("the one-line summary lists every treatment and the total", () => {
    expect(bookingDetailsLine({ client_name: "Ana", treatment_label: "Holisynergie 90 min", therapist: "Susana", charge_amount: 97,
      extra_treatments: [{ slot: 2, t: 1, treatment: "Pure Bliss 60 min", amount: 101.5 }] }))
      .toBe("Ana · Holisynergie 90 min + Pure Bliss 60 min · Susana · Cobrar $198.5 en total");
    expect(extraTreatmentsOf([{ slot: 2, t: 1, treatment: "", amount: "" }])).toEqual([]);
  });
});

describe("Agenda: several treatments — the database side", () => {
  it("only adds one column (an empty list by default) and replaces the sync", () => {
    expect(sql).toContain("add column if not exists extra_treatments jsonb not null default '[]'::jsonb");
    expect(sql).toContain("jsonb_array_length(extra_treatments) <= 7");
    expect(sql).not.toMatch(/drop column|drop table|truncate|update public\.(bookings|admin_calendar_entries)\b/i);
    for (const m of sql.matchAll(/delete from public\.accounting_entries([\s\S]*?);/g)) {
      expect(m[1]).toMatch(/source_entry_id|source_booking_id/);
    }
  });

  it("keeps the slots apart and the first treatment where it was", () => {
    expect(sql).toContain("continue when (v_t = 1 and v_s not between 2 and 4) or (v_t = 2 and v_s not between 5 and 8);");
    expect(sql).toContain("a_slot := a_slot || 1; a_name := a_name || v_t1; a_treat := a_treat || v_treat; a_cost := a_cost || v_cost;");
    // Website bookings: as before.
    expect(sql).toContain("a_slot := array[1, 2]; a_name := array[v_t1, v_t2];");
    // Hand edits in Contabilidad are kept.
    expect(sql).toContain("if (v_want -> v_key) is distinct from (coalesce(v_row.source_snapshot, '{}'::jsonb) -> v_key) then");
    expect(sql).toContain("revoke all on function public.accounting_sync_source(uuid, uuid) from public, anon, authenticated;");
  });

  it("the agenda form saves the list", () => {
    const ui = read("src/components/admin/AdminInternalCalendars.tsx");
    expect(ui).toContain("extra_treatments: extras.items,");
    expect(ui).toContain("<TherapistTreatments");
    expect(ui).toContain("extra_treatments: extrasToForm(entry.extra_treatments),");
  });
});

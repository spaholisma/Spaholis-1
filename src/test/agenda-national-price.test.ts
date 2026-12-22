import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Precio Nacional (−25%) next to Precio local (−35%), and "Repeats" out of the
// agenda entry form.

const read = (p: string) => readFileSync(resolve(__dirname, "..", "..", p), "utf8");
const cal = read("src/components/admin/AdminInternalCalendars.tsx");
const mig = read("supabase/migrations/20261221120000_calendar_national_price.sql");

describe("agenda: Precio Nacional", () => {
  it("saves and loads national_price, never together with local_price", () => {
    expect(cal).toContain("national_price: !entry.local_price && !!entry.national_price,");
    expect(cal).toContain("national_price: !form.local_price && !!form.national_price,");
    expect(cal).toContain("nationalPrice={form.national_price}");
  });

  it("Contabilidad takes the IVA out of local and nacional too, and keeps the T/L", () => {
    const now = read("supabase/migrations/20261222180000_accounting_local_national_without_iva.sql").replace(/\r\n/g, "\n");
    expect(now).toContain("v_net := case when v_cost is null then null\n                else round(v_cost / 1.13, 2) end;");
    expect(now).toContain("a_cost := a_cost || round(v_am / 1.13, 2);");
    expect(now).not.toContain("v_asis");
    expect(now).toContain("when v_nat then coalesce(public.acc_list_label('tl', 'Nacional'), 'Nacional')");
  });

  it("first version (replaced 2026-12-22): Cobrar as it was, T/L Nacional", () => {
    expect(mig).toContain("add column if not exists national_price boolean not null default false");
    expect(mig).toContain("check (not (local_price and national_price))");
    expect(mig).toContain("when v_nat then coalesce(public.acc_list_label('tl', 'Nacional'), 'Nacional')");
    expect(mig).toContain("when v_asis then round(v_cost, 2)");
    expect(mig).toContain("case when v_asis then round(v_am, 2) else round(v_am / 1.13, 2) end");
    expect(mig).toContain("select 'tl', 'Nacional', 3");
  });
});

describe("agenda: no Repeats in the entry form", () => {
  it("the Repeats select is gone; entries already in a series keep their scope control", () => {
    expect(cal).not.toContain("<Label>Repeats</Label>");
    expect(cal).toContain("This entry repeats — apply changes to");
  });
});

describe("agenda: STUDIO HWC / Private Class location", () => {
  it("a class offers Studio HWC and Off-site, not the spa rooms", () => {
    expect(cal).toContain('<option value="">{STUDIO_WHERE_LABEL}</option>');
    expect(cal).toContain("rooms.filter((r) => r.id === form.location).map((r) => (");
    expect(cal).toContain("const toStudio = isStudioGroup(group_id) && !!form.location && form.location !== OFFSITE;");
    expect(cal).toContain("entryWhereLine(form, rooms, OFFSITE, isStudioGroup(form.group_id))");
  });
});

describe("classes (STUDIO HWC / Private Class): Precio local / Nacional", () => {
  const sql = read("supabase/migrations/20261222200000_yoga_finance_price_kind_with_iva.sql");
  it("the entry keeps its price kind and Yoga Finance works out the commissions after the IVA", () => {
    expect(cal).not.toContain("extra_treatments: [], local_price: false, national_price: false");
    expect(sql).toContain("'iva', true,");
    expect(sql).toContain("when coalesce(e.local_price, false) then 'Precio local'");
    expect(sql).toContain("when coalesce(e.national_price, false) then 'Precio nacional'");
  });
});

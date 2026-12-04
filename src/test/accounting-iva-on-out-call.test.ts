import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { callPayLabel, ON_CALL_PCT, OUT_CALL_PCT } from "@/components/admin/calendar/AccountingFields";

const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");
const sql = read("supabase/migrations/20261204130000_accounting_iva_on_out_call.sql");

describe("Agenda → Contabilidad: IVA and On / Out call", () => {
  it("labels: On call 40% at the Spa, Out call 45% outside, nothing in normal hours", () => {
    expect(ON_CALL_PCT).toBe(40);
    expect(OUT_CALL_PCT).toBe(45);
    expect(callPayLabel(true, "on")).toBe("On Call · 40%");
    expect(callPayLabel(true, "")).toBe("On Call · 40%");
    expect(callPayLabel(true, "out")).toBe("Out Call · 45%");
    expect(callPayLabel(false, "out")).toBeNull();
  });

  it("the database uses the same 40 / 45 and her usual % otherwise", () => {
    expect(sql).toContain("select case _pay when 'on' then 40::numeric when 'out' then 45::numeric");
    expect(sql).toContain("else public.acc_therapist_normal_pct(_therapist) end");
    // Out call only when the treatment is outside.
    expect(sql).toContain("v_p1 := case when coalesce(v_c1, false) then case when v_call = 'out' then 'out' else 'on' end else 'normal' end;");
  });

  it("Costo = Cobrar ÷ 1.13, rounded to the cent, split after", () => {
    expect(sql).toContain("v_net := case when v_cost is null then null else round(v_cost / 1.13, 2) end;");
    expect(sql).toContain("a_cost := a_cost || round(v_am / 1.13, 2)");
    expect(sql).toContain("v_each := round(v_net / 2, 2);");
    expect(sql).not.toMatch(/v_cost\s*\/\s*2/);
  });

  it("only adds columns, keeps hand edits, and changes the % only when the therapist / llamado / place change", () => {
    expect(sql).toContain("add column if not exists therapist_called boolean not null default false");
    expect(sql).not.toMatch(/drop column|drop table|truncate|delete from public\.(bookings|admin_calendar_entries)/i);
    expect(sql).toContain("if v_patch ? 'therapist' or v_patch ? 'pay' then");
    expect(sql).toContain("if (v_want -> v_key) is distinct from (coalesce(v_row.source_snapshot, '{}'::jsonb) -> v_key) then");
    expect(sql).toContain("v_row := jsonb_populate_record(v_row, v_patch - 'pay');");
    // The commission % is left as it was.
    expect(sql).toContain("if v_patch ? 'hotel' then v_patch := v_patch || jsonb_build_object('hotel_pct', public.acc_hotel_pct(v_hotel)); end if;");
    for (const f of ["accounting_sync_source(uuid, uuid)", "acc_therapist_normal_pct(text)", "acc_call_pct(text, text)"]) {
      expect(sql).toContain(`revoke all on function public.${f} from public, anon, authenticated;`);
    }
  });

  it("both forms save who was called", () => {
    const cal = read("src/components/admin/AdminInternalCalendars.tsx");
    expect(cal).toContain("therapist_called: !!form.therapist.trim() && form.therapist_called,");
    expect(cal).toContain("therapist2_called: !!(form.therapist.trim() && form.therapist2.trim()) && form.therapist2_called,");
    const bk = read("src/components/admin/calendar/BookingEditModal.tsx");
    expect(bk).toContain("therapist_called: !!details.therapist.trim() && details.therapist_called,");
    expect(bk).toContain("call_place, therapist_called, therapist2_called\" as any)");
  });

  it("2A: Comisiona uses the % of the list, else Recepción 10, N/A 0, others 20", () => {
    expect(sql).toContain("where l.kind = 'hotel' and public.acc_norm(l.label) = public.acc_norm(_hotel) and l.default_pct is not null");
    expect(sql).toContain("when 'recepcion' then 10::numeric");
    expect(sql).toContain("when 'n/a' then 0::numeric when 'na' then 0::numeric");
    expect(sql).toContain("else 20::numeric end)");
    expect(sql).toContain("revoke all on function public.acc_hotel_pct(text) from public, anon, authenticated;");
  });
});

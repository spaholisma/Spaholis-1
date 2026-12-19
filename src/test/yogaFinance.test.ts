import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  type YogaEntry, type YogaExpenseItem, attendeeDefaults, yogaColumnOf, classReport, clientTypeReport, conciergeCommission, hwcOf, income, isPayRow, isProductName, productReport,
  sortEntries, teacherCommission, teacherReport, weeklyPay, weeksOfMonth, yogaEntriesToCsv, yogaIncomeRow, yogaTotals,
} from "@/lib/yogaFinance";

// 2026-12-05: Admin → Finance → Yoga Finance replaces "_Finance Yoga Studio 2026".
// The sums must behave like the Excel's columns (HWC = PayPal + Drop In − teacher % − concierge $).

const row = (p: Partial<YogaEntry>): YogaEntry => ({
  id: "x", year: 2026, month: 12, entry_date: "2026-12-01", time_label: "09:00", pax: 1, yoga_class: "Vinyasa", location: "HWC",
  client_type: "DROP IN TURIST", paypal: 0, drop_in: 0, instructor: "Melanie Moss", teacher_pct: 0, teacher_comm: null, teacher_pay: null,
  paid: false, taxi: null, concierge: null, concierge_pct: 0, concierge_comm: null, iva: false, notes: null, sort_order: 0, ...p,
});
const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");

describe("Yoga Finance math (the Excel's columns)", () => {
  it("a private class of $100 with Recepción 15% and the teacher at 50%", () => {
    const e = row({ client_type: "Private class", drop_in: 100, concierge: "RECEPCION HWC", concierge_pct: 15, teacher_pct: 50 });
    expect(income(e)).toBe(100);
    expect(conciergeCommission(e)).toBe(15);
    expect(teacherCommission(e)).toBe(42.5);
    expect(hwcOf(e)).toBe(42.5);
  });

  it("from October the commissions are taken after IVA 13%", () => {
    const e = row({ client_type: "Private class", drop_in: 85, concierge_pct: 15, teacher_pct: 50, iva: true });
    expect(conciergeCommission(e)).toBe(11.09);
    expect(teacherCommission(e)).toBe(31.43);
    expect(hwcOf(e)).toBe(42.48);
  });

  it("an amount typed by hand wins over the %", () => {
    const e = row({ drop_in: 250, concierge_pct: 15, concierge_comm: 37.5, teacher_pct: 50, teacher_comm: 106 });
    expect(hwcOf(e)).toBe(106.5);
  });

  it("group classes: people are income, the 'Pago de clase' row is the teacher's Salario (not taken from HWC)", () => {
    const rows = [
      row({ client_type: "DROP IN TURIST", pax: 3, drop_in: 60 }),
      row({ client_type: "LOCAL MONTHLY MEMBER", pax: 2 }),
      row({ client_type: "PayPal", pax: 1, paypal: 22 }),
      row({ client_type: "Pago de clase", pax: null, teacher_pay: 35 }),
    ];
    expect(isPayRow(rows[3])).toBe(true);
    expect(isPayRow(row({ client_type: "  no show " }))).toBe(true);
    const t = yogaTotals(rows);
    expect(t).toMatchObject({ pax: 6, paypal: 22, dropIn: 60, income: 82, teacherPay: 35, hwc: 82, classes: 1 });
  });

  it("the month's line of the Income sheet: HWC − Salario − expenses − depreciation, and colones", () => {
    const rows = [row({ drop_in: 1000 }), row({ client_type: "Pago de clase", teacher_pay: 300 })];
    const items: YogaExpenseItem[] = [
      { id: "a", year: 2026, label: "Alquiler", section: "Gastos fijos", amounts: [null, null, 500, ...Array(9).fill(null)], sort_order: 1 } as YogaExpenseItem,
    ];
    const r = yogaIncomeRow(3, rows, items, { year: 2026, month: 3, exchange_rate: 470, depreciation: 93.04 } as any, []);
    expect(r).toMatchObject({ hwc: 1000, teacherPay: 300, expenses: 500, depreciation: 93.04, net: 106.96, rate: 470, netCrc: 50271 });
  });

  it("weeks go Monday to Sunday, cut at the month's edges; teachers are paid by week", () => {
    const w = weeksOfMonth(2026, 12);
    expect(w[0]).toEqual({ start: "2026-11-30", from: "2026-12-01", to: "2026-12-06" });
    expect(w[w.length - 1].to).toBe("2026-12-31");
    const { teachers } = weeklyPay([
      row({ entry_date: "2026-12-01", client_type: "Pago de clase", teacher_pay: 35 }),
      row({ entry_date: "2026-12-03", client_type: "NO SHOW", teacher_pay: 10, instructor: "melanie moss " }),
      row({ entry_date: "2026-12-08", client_type: "Private class", drop_in: 100, teacher_pct: 50 }),
    ], 2026, 12);
    expect(teachers).toHaveLength(1);
    expect(teachers[0].amounts.slice(0, 2)).toEqual([45, 50]);
    expect(teachers[0].total).toBe(95);
  });

  it("reports group names written differently and leave pay rows out of the client types", () => {
    const rows = [
      row({ instructor: "Melanie Moss", client_type: "Pago de clase", teacher_pay: 35 }),
      row({ instructor: "melanie moss ", client_type: "NO SHOW", teacher_pay: 10 }),
      row({ client_type: "DROP IN TURIST", pax: 2, drop_in: 40 }),
      row({ client_type: "drop in turist", pax: 1, drop_in: 20 }),
    ];
    expect(teacherReport(rows)).toEqual([expect.objectContaining({ name: "Melanie Moss", classes: 1, noShows: 1, pay: 45, total: 45 })]);
    expect(clientTypeReport(rows)).toEqual([expect.objectContaining({ name: "DROP IN TURIST", pax: 3, income: 60 })]);
    expect(classReport(rows)[0]).toMatchObject({ name: "Vinyasa", sessions: 1, pax: 3, income: 60, pay: 45 });
  });

  it("membership / pass sales written in the class column are listed apart from the classes", () => {
    expect(["Local Monthly Membership", "5 Class Pass Tourist", "10 Class Pass Local", "Monthly Unlimited", "Towel Rent", "Alquiler de studio"].every(isProductName)).toBe(true);
    expect(["Vinyasa Flow", "Sound Bath", "Kinesiology", "Private Class", "Gyrotonic"].some(isProductName)).toBe(false);
    const rows = [
      row({ yoga_class: "Vinyasa Flow", client_type: "DROP IN TURIST", pax: 1, drop_in: 23 }),
      row({ yoga_class: "Local Monthly Membership", client_type: "Local Membership", pax: null, drop_in: 99, time_label: null }),
      row({ yoga_class: "Local Monthly Membership", client_type: "Local Membership", pax: null, drop_in: 99, time_label: null }),
    ];
    expect(classReport(rows).map((r) => r.name)).toEqual(["Vinyasa Flow"]);
    expect(productReport(rows)).toEqual([expect.objectContaining({ name: "Local Monthly Membership", sales: 2, income: 198 })]);
  });

  it("rows sort like the Excel and export to CSV with a total line", () => {
    const sorted = sortEntries([row({ id: "b", time_label: "17:00" }), row({ id: "a", time_label: "09:00" }), row({ id: "c", entry_date: null })]);
    expect(sorted.map((e) => e.id)).toEqual(["a", "b", "c"]);
    const csv = yogaEntriesToCsv([row({ drop_in: 20, notes: 'dice "hola", ok' })]);
    expect(csv.startsWith("﻿Hora,# PAX,Clase")).toBe(true);
    expect(csv).toContain('"dice ""hola"", ok"');
    expect(csv.split("\r\n").pop()).toMatch(/^TOTAL,1,/);
  });
});

describe("Yoga Finance wiring", () => {
  it("the class session window saves the finance columns and shows the Yoga Finance box", () => {
    const cal = read("src/components/admin/AdminClassCalendarWithAttendees.tsx");
    expect(cal).toContain("<SessionFinanceFields");
    expect(cal.match(/\.\.\.financeColumns\(form\)/g)?.length).toBeGreaterThanOrEqual(3);
    expect(cal).toContain("is_private, private_teacher_pct, concierge, concierge_pct, taxi_cost, pay_override");
    // taxi_cost is NOT NULL in class_schedule: an empty Taxi box must save 0, never null.
    expect(cal).toContain("taxi_cost: numOrNull(f.taxi) ?? 0,");
  });

  it("Equipos reuses the Contabilidad panel with its own table", () => {
    const assets = read("src/components/admin/accounting/AccountingAssets.tsx");
    expect(assets).toMatch(/table\?: "accounting_assets" \| "yoga_finance_assets"/);
    expect(read("src/components/admin/AdminYogaFinance.tsx")).toContain('table="yoga_finance_assets"');
  });

  it("the tables are closed to everyone but full admins, and the sync never blocks a save", () => {
    const sql = read("supabase/migrations/20261206120000_yoga_finance.sql");
    expect(sql).not.toMatch(/to anon/);
    expect(sql).toMatch(/has_role\(auth\.uid\(\), 'super_admin'\)/);
    expect(sql).toMatch(/exception when others/i);
  });

  it("the Add attendee window: the Tipo de cliente fills the price and method, the method picks the column", () => {
    expect(attendeeDefaults("DROP IN LOCAL")).toEqual({ total_price: 11, payment_method: "cash", payment_status: "paid" });
    expect(attendeeDefaults("DROP IN TURIST")).toEqual({ total_price: 23, payment_method: "cash", payment_status: "paid" });
    expect(attendeeDefaults("PENDIENTE LOCAL")).toMatchObject({ total_price: 11, payment_status: "pending" });
    expect(attendeeDefaults("STAFF")).toEqual({ total_price: 0, payment_method: "complimentary", payment_status: "waived" });
    expect(attendeeDefaults("Local Membership")).toEqual({ total_price: 0, payment_method: "offering", payment_status: "paid" });
    expect(attendeeDefaults("Local Member")).toEqual({ total_price: 0, payment_method: "offering", payment_status: "paid" });
    expect(attendeeDefaults("NO SHOW")).toBeNull();
    expect(attendeeDefaults(null)).toBeNull();
    expect(yogaColumnOf("paypal", "paid", 23)).toBe("PayPal");
    expect(yogaColumnOf("cash", "paid", 11)).toBe("Drop In");
    expect(yogaColumnOf("card", "paid", 23)).toBe("Drop In");
    expect(yogaColumnOf("cash", "pending", 11)).toBe("pending");
    expect(yogaColumnOf("offering", "paid", 0)).toBe("none");

    const cal = readFileSync(resolve(process.cwd(), "src/components/admin/AdminClassCalendarWithAttendees.tsx"), "utf8");
    expect(cal).toContain('{ value: "paypal", label: "PayPal" }');
    expect(cal).toContain('aria-label="Tipo de cliente"');
    expect(cal.match(/label_id: attendeeForm\.label_id/g)?.length).toBe(3); // edit, add, add with a pass
    expect(cal).toContain("<YogaColumnHint");
  });

  it("an attendee labelled NO SHOW is not a person of the class (teacher gets the no-show pay)", () => {
    const sql = readFileSync(resolve(process.cwd(), "supabase/migrations/20261206130000_yoga_finance_no_show_label.sql"), "utf8");
    expect(sql).toContain("and public.acc_norm(coalesce(al.name, '')) <> 'no show'");
    expect(sql).toContain("'paypal', v_ns_paypal, 'drop_in', v_ns_drop");
    expect(sql).toMatch(/revoke all on function public\.yoga_finance_sync_session\(uuid\) from public, anon, authenticated;/);
  });
});

describe("Treatments agenda → Yoga Finance (STUDIO HWC / Private Class)", () => {
  it("only those two calendars are classes, however they are written", async () => {
    const { isStudioCalendarName } = await import("@/components/admin/calendar/StudioClassFields");
    expect(["STUDIO HWC", " studio  hwc ", "Private Class", "PRIVATE CLASS"].every(isStudioCalendarName)).toBe(true);
    expect(["Holis Spa", "Eve", "Out Call (Planilla)", "", null].some(isStudioCalendarName)).toBe(false);
  });

  it("the window saves numbers (empty = null) and refuses a bad one", async () => {
    const { studioColumns, studioTypeDefaults } = await import("@/components/admin/calendar/StudioClassFields");
    const base = {
      client_name: "Donna", client_email: "", client_phone: " +506 8888 ", charge_amount: "85", yf_client_type: "", yf_class: "Gyrotonic",
      yf_teacher: "", yf_pax: "2", yf_payment_status: "paid", yf_payment_method: "paypal", yf_teacher_pct: "", yf_concierge: "RECEPCION HWC",
      yf_concierge_pct: "15%", yf_taxi: "",
    };
    expect(studioColumns(base)).toEqual({ columns: {
      client_phone: "+506 8888", yf_client_type: null, yf_class: "Gyrotonic", yf_teacher: null, yf_pax: 2, yf_payment_status: "paid",
      yf_payment_method: "paypal", yf_teacher_pct: null, yf_concierge: "RECEPCION HWC", yf_concierge_pct: 15, yf_taxi: null,
    } });
    expect(studioColumns({ ...base, yf_pax: "1.5" })).toEqual({ bad: "# PAX" });
    expect(studioColumns({ ...base, yf_teacher_pct: "abc" })).toEqual({ bad: "% teacher" });
    expect(studioColumns({ ...base, yf_concierge_pct: "120" })).toEqual({ bad: "% comisión" });
    // Without a commission the % is not kept.
    expect((studioColumns({ ...base, yf_concierge: "" }) as any).columns.yf_concierge_pct).toBeNull();
    // A drop-in fills its price; a private class keeps the price typed.
    expect(studioTypeDefaults("DROP IN TURIST")).toMatchObject({ total_price: 23, payment_method: "cash" });
    expect(studioTypeDefaults("Private class")).toBeNull();
  });

  it("the entry window shows the class fields on those calendars and clears the treatment ones", () => {
    const cal = read("src/components/admin/AdminInternalCalendars.tsx");
    expect(cal).toContain("<StudioClassFields");
    expect(cal).toContain("!form.is_all_day && !isStudioGroup(form.group_id) && (");
    expect(cal).toMatch(/therapist: null, therapist2: null, call_type: null, call_place: null,/);
  });

  it("the sync: only started entries since December, hand edits kept, never blocks a save, reception can read the names", () => {
    const sql = read("supabase/migrations/20261207100000_yoga_finance_studio_entries.sql");
    expect(sql).toContain("in ('studio hwc', 'private class')");
    expect(sql).toContain("c_start constant timestamptz := '2026-12-01 00:00:00-06'");
    expect(sql).toContain("or v_start > now() or v_start < c_start then");
    expect(sql).toContain("'iva', true");
    expect(sql).toMatch(/exception when others then\s+raise warning 'Yoga Finance sync failed for calendar entry/);
    expect(sql).toMatch(/revoke all on function public\.yoga_finance_sync_entry\(uuid\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.yoga_finance_pick_lists\(\) to authenticated;/);
    // The hourly job still runs the Classes calendar's sessions.
    expect(sql).toContain("perform public.yoga_finance_sync_session(r.id);");
  });
});

describe("Memberships sold → Yoga Finance", () => {
  const sql = read("supabase/migrations/20261207120000_yoga_finance_memberships.sql");
  const cal = read("src/components/admin/AdminClassCalendarWithAttendees.tsx");

  it("syncs every membership / pass from December 1 into one sale row", () => {
    expect(sql).toMatch(/create trigger yoga_finance_sync after insert or update or delete on public\.user_offerings/);
    expect(sql).toMatch(/c_start constant timestamptz := '2026-12-01 00:00:00-06'/);
    expect(sql).toMatch(/unique index if not exists yoga_finance_entries_source_offering_idx/);
    // Cancelled or free → no row; hand edits stay (snapshot patch).
    expect(sql).toMatch(/u\.status = 'cancelled' or coalesce\(u\.price_paid, 0\) <= 0/);
    expect(sql).toMatch(/is distinct from \(coalesce\(v_row\.source_snapshot/);
    // A failing sync never blocks saving the membership.
    expect(sql).toMatch(/exception when others then\s+raise warning 'Yoga Finance sync failed for membership/);
  });

  it("keeps New Order's old call working and adds the sale fields", () => {
    expect(sql).toMatch(/_price_paid numeric default null, _client_type text default null, _payment_method text default null/);
    expect(sql).toMatch(/coalesce\(_price_paid, v_off\.price, 0\)/);
    expect(cal).toMatch(/orderSaleArgs\(orderForm\)/);
    expect(cal).toMatch(/\.\.\.sale\.args/);
  });
});

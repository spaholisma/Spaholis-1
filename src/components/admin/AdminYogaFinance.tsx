import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BarChart3, CalendarDays, Copy, CreditCard, Download, ListChecks, Loader2, Plus, Search, Table2, Trash2, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { yogaMonthExport } from "@/lib/financeXlsx";
import { downloadXlsx } from "@/lib/xlsxExport";
import { type Asset, MONTHS_ES, money, normName } from "@/lib/accounting";
import {
  type YogaEntry, type YogaExpenseItem, type YogaListItem, type YogaMonthSetting, type YogaPayout,
  conciergeCommission, hwcOf, isPayRow, sortEntries, teacherCommission, yogaIncomeRow, yogaTotals,
} from "@/lib/yogaFinance";
import { AccountingAssets } from "@/components/admin/accounting/AccountingAssets";
import { DateCell, NumberCell, TD, TH, TextCell } from "@/components/admin/accounting/Cells";
import { YogaExpenses } from "@/components/admin/yoga/YogaExpenses";
import { YogaLists } from "@/components/admin/yoga/YogaLists";
import { YogaPayouts } from "@/components/admin/yoga/YogaPayouts";
import { YogaReports } from "@/components/admin/yoga/YogaReports";

// Admin → Finance → Yoga Finance. The "Finance Yoga Studio" Excel on the
// website, built like Contabilidad: a year → its months → each month's rows
// with the Excel's columns and sums, its dropdowns (Listas), Monthly Expenses,
// Initial Expenses (Equipos) and Income (Resumen).
// From December 2026 each class of the Classes calendar writes its own rows
// (see the yoga_finance migration); January–November 2026 are the Excel's rows.
// Full admins only (the tables' RLS refuses anyone else).

const sb = supabase as any;
const SUMMARY = 0;
const LISTS = -1;
const EXPENSES = -2;
const ASSETS = -3;

const COLUMNS =
  "id, year, month, entry_date, time_label, pax, yoga_class, location, client_type, paypal, drop_in, instructor, teacher_pct, teacher_comm, teacher_pay, paid, taxi, concierge, concierge_pct, concierge_comm, iva, notes, sort_order, source_schedule_id, source_entry_id, source_offering_id, source_key, created_at";

const pad2 = (n: number) => String(n).padStart(2, "0");

async function fetchYear(year: number): Promise<YogaEntry[]> {
  const out: YogaEntry[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("yoga_finance_entries").select(COLUMNS).eq("year", year)
      .order("month").order("entry_date", { ascending: true, nullsFirst: false }).order("sort_order").order("id")
      .range(from, from + 999);
    if (error) throw error;
    out.push(...((data ?? []) as YogaEntry[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

// Column groups, colored like the Excel's.
const G = { cls: "bg-muted", money: "bg-sky-50", teacher: "bg-violet-50", holis: "bg-emerald-50", concierge: "bg-amber-50", notes: "bg-muted" };

export function AdminYogaFinance() {
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState<number | null>(null);
  const [tab, setTab] = useState<number>(SUMMARY);
  const [view, setView] = useState<"rows" | "weekly" | "reports">("rows");
  const [entries, setEntries] = useState<YogaEntry[]>([]);
  const [lists, setLists] = useState<YogaListItem[]>([]);
  const [settings, setSettings] = useState<YogaMonthSetting[]>([]);
  const [items, setItems] = useState<YogaExpenseItem[]>([]);
  const [payouts, setPayouts] = useState<YogaPayout[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");

  const loadYears = useCallback(async () => {
    const { data, error } = await sb.from("yoga_finance_years").select("year").order("year");
    if (error) { toast.error(error.message); return []; }
    const list = ((data ?? []) as { year: number }[]).map((r) => r.year);
    setYears(list);
    return list;
  }, []);

  useEffect(() => {
    (async () => {
      const list = await loadYears();
      const now = new Date();
      const pick = list.includes(now.getFullYear()) ? now.getFullYear() : list[list.length - 1] ?? null;
      setYear(pick);
      setTab(pick === now.getFullYear() ? now.getMonth() + 1 : SUMMARY);
      if (pick == null) setLoading(false);
    })();
    sb.from("yoga_finance_lists").select("*").order("kind").order("sort_order").then(({ data, error }: any) => {
      if (error) toast.error(`Listas: ${error.message}`); else setLists((data ?? []) as YogaListItem[]);
    });
    sb.from("yoga_finance_assets").select("*").order("sort_order").then(({ data, error }: any) => {
      if (error) toast.error(`Equipos: ${error.message}`); else setAssets((data ?? []) as Asset[]);
    });
  }, [loadYears]);

  useEffect(() => {
    if (year == null) return;
    let alive = true;
    setLoading(true);
    Promise.all([
      fetchYear(year),
      sb.from("yoga_finance_month_settings").select("*").eq("year", year),
      sb.from("yoga_finance_expense_items").select("*").eq("year", year).order("sort_order"),
      sb.from("yoga_finance_payouts").select("*").eq("year", year).order("month").order("week_start").order("created_at"),
    ])
      .then(([rows, st, it, po]: any[]) => {
        if (!alive) return;
        setEntries(rows);
        for (const r of [st, it, po]) if (r.error) toast.error(r.error.message);
        setSettings((st.data ?? []) as YogaMonthSetting[]);
        setItems((it.data ?? []) as YogaExpenseItem[]);
        setPayouts((po.data ?? []) as YogaPayout[]);
      })
      .catch((e) => toast.error(e.message ?? String(e)))
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [year]);

  const options = useMemo(() => {
    const of = (k: YogaListItem["kind"]) => lists.filter((l) => l.active && l.kind === k).sort((a, b) => a.sort_order - b.sort_order).map((l) => l.label);
    return { cls: of("class"), client: of("client_type"), teacher: of("instructor"), concierge: of("concierge"), location: of("location"), pct: of("pct") };
  }, [lists]);
  const conciergePct = useCallback((name: string) => {
    const hit = lists.find((l) => l.kind === "concierge" && normName(l.label) === normName(name));
    return hit?.default_pct != null ? Number(hit.default_pct) : null;
  }, [lists]);
  const teacherPayFor = useCallback((name: string, noShow: boolean) => {
    const hit = lists.find((l) => l.kind === "instructor" && normName(l.label) === normName(name));
    const v = noShow ? hit?.pay_no_show : hit?.pay_per_class;
    return v != null ? Number(v) : noShow ? 10 : 35;
  }, [lists]);

  const saveSetting = useCallback(async (month: number, patch: Partial<YogaMonthSetting>) => {
    if (year == null) return;
    const before = settings.find((s) => s.month === month);
    const row = { year, month, exchange_rate: before?.exchange_rate ?? null, depreciation: before?.depreciation ?? null, ...patch };
    setSettings((prev) => (before ? prev.map((s) => (s.month === month ? row : s)) : [...prev, row]));
    const { error } = await sb.from("yoga_finance_month_settings").upsert(row, { onConflict: "year,month" });
    if (error) {
      toast.error(`No se guardó: ${error.message}`);
      setSettings((prev) => (before ? prev.map((s) => (s.month === month ? before : s)) : prev.filter((s) => s.month !== month)));
    }
  }, [year, settings]);

  const saveRow = useCallback(async (id: string, patch: Partial<YogaEntry>) => {
    let before: YogaEntry | undefined;
    setEntries((prev) => prev.map((e) => { if (e.id === id) { before = e; return { ...e, ...patch }; } return e; }));
    const { error } = await sb.from("yoga_finance_entries").update(patch).eq("id", id);
    if (error) {
      toast.error(`No se guardó: ${error.message}`);
      if (before) { const b = before; setEntries((prev) => prev.map((e) => (e.id === id ? b : e))); }
    }
  }, []);

  const addRow = async (copyOf?: YogaEntry) => {
    if (year == null || tab < 1) return;
    const today = new Date();
    const inMonth = today.getFullYear() === year && today.getMonth() + 1 === tab;
    const base = copyOf
      // A copy is the team's own row: it does not follow the calendar.
      ? (({ id: _i, created_at: _c, source_schedule_id: _s, source_entry_id: _se, source_offering_id: _so, source_key: _k, ...rest }) => ({ ...rest, sort_order: rest.sort_order + 1 }))(copyOf)
      : { year, month: tab, entry_date: `${year}-${pad2(tab)}-${pad2(inMonth ? today.getDate() : 1)}`, location: "HWC", paypal: 0, drop_in: 0, sort_order: 999 };
    const { data, error } = await sb.from("yoga_finance_entries").insert(base).select(COLUMNS).single();
    if (error) { toast.error(error.message); return; }
    setEntries((prev) => [...prev, data as YogaEntry]);
    setQuery("");
  };

  const deleteRow = async (e: YogaEntry) => {
    const label = [e.yoga_class, e.client_type].filter(Boolean).join(" · ") || "esta fila";
    if (!confirm(e.source_schedule_id
      ? `¿Eliminar ${label}?\n\nEsta fila viene del calendario de clases: si esa clase cambia, la fila vuelve a aparecer. Para quitarla del todo, cancela la clase o quita al asistente en el calendario.`
      : e.source_entry_id
      ? `¿Eliminar ${label}?\n\nEsta fila viene de la agenda de Treatments (STUDIO HWC / Private Class): si esa entrada cambia, la fila vuelve a aparecer. Para quitarla del todo, borra la entrada o pásala a otro calendario.`
      : e.source_offering_id
      ? `¿Eliminar ${label}?

Esta fila es la venta de una membresía / pase: si esa membresía cambia, la fila vuelve a aparecer. Para quitarla del todo, cancela la membresía en Memberships.`
      : `¿Eliminar ${label}?`)) return;
    const { error } = await sb.from("yoga_finance_entries").delete().eq("id", e.id);
    if (error) { toast.error(error.message); return; }
    setEntries((prev) => prev.filter((x) => x.id !== e.id));
    toast.success("Fila eliminada");
  };

  const addYear = async () => {
    const suggestion = years.length ? Math.max(...years) + 1 : new Date().getFullYear();
    const typed = prompt("¿Qué año quieres agregar?", String(suggestion));
    if (typed == null) return;
    const y = Number(typed.trim());
    if (!Number.isInteger(y) || y < 2000 || y > 2100) { toast.error("Escribe un año, por ejemplo 2027"); return; }
    if (years.includes(y)) { setYear(y); setTab(SUMMARY); return; }
    const { error } = await sb.from("yoga_finance_years").insert({ year: y });
    if (error) { toast.error(error.message); return; }
    await loadYears();
    setYear(y);
    setTab(SUMMARY);
    toast.success(`Año ${y} agregado`);
  };

  const deleteYear = async () => {
    if (year == null) return;
    const typed = prompt(`Esto elimina el año ${year}${entries.length ? ` y sus ${entries.length} filas` : ""}. No se puede deshacer.\n\nPara confirmar, escribe ${year}:`);
    if (typed == null) return;
    if (typed.trim() !== String(year)) { toast.error("No coincide; no se eliminó nada"); return; }
    const { error } = await sb.from("yoga_finance_years").delete().eq("year", year);
    if (error) { toast.error(error.message); return; }
    const list = await loadYears();
    setYear(list[list.length - 1] ?? null);
    setEntries([]);
    setTab(SUMMARY);
    toast.success(`Año ${year} eliminado`);
  };

  const monthAll = useMemo(() => (tab >= 1 ? sortEntries(entries.filter((e) => e.month === tab)) : []), [entries, tab]);
  const monthRows = useMemo(() => {
    const q = normName(query);
    if (!q) return monthAll;
    return monthAll.filter((e) => [e.yoga_class, e.client_type, e.instructor, e.location, e.concierge, e.notes, e.entry_date].some((v) => normName(v).includes(q)));
  }, [monthAll, query]);
  const totals = useMemo(() => yogaTotals(monthRows), [monthRows]);
  // Each text column is as wide as its longest value of the month, so nothing is
  // cut: the text is measured in real pixels with the page's own font (capitals
  // are wider than a "ch"), plus the cell's padding and the dropdown arrow.
  const [fontsReady, setFontsReady] = useState(0);
  useEffect(() => {
    let alive = true;
    document.fonts?.ready.then(() => { if (alive) setFontsReady((n) => n + 1); });
    return () => { alive = false; };
  }, []);
  const colW = useMemo(() => {
    const ctx = typeof document !== "undefined" ? document.createElement("canvas").getContext("2d") : null;
    if (ctx) ctx.font = `500 14px ${getComputedStyle(document.body).fontFamily}`;
    const px = (t: string) => (ctx ? ctx.measureText(t).width : t.length * 9);
    // input padding 16 + datalist arrow ~24 + cell padding/border ~8 + air 8
    const EXTRA = 56;
    const w = (pick: (e: YogaEntry) => string | null | undefined, min: number, max = 420) => {
      const widest = monthAll.reduce((m, e) => Math.max(m, px(pick(e) ?? "")), 0);
      return { minWidth: `${Math.round(Math.min(max, Math.max(min, widest + EXTRA)))}px` };
    };
    return {
      cls: w((e) => e.yoga_class, 160), loc: w((e) => e.location, 80), client: w((e) => e.client_type, 150),
      teacher: w((e) => e.instructor, 140), concierge: w((e) => e.concierge, 130), notes: w((e) => e.notes, 180, 520),
    };
  }, [monthAll, fontsReady]);

  // Excel with format: title, column groups, totals, filter arrows and a Guía
  // sheet (see financeXlsx). It exports what is shown.
  const [exporting, setExporting] = useState(false);
  const exportXlsx = async () => {
    if (year == null || tab < 1 || exporting) return;
    setExporting(true);
    try {
      const x = yogaMonthExport(monthRows, { year, month: tab, filters: query.trim() ? [`Búsqueda: “${query.trim()}”`] : [] });
      await downloadXlsx(x.fileName, x.sheets, x.guide);
    } catch (err: any) {
      toast.error(`No se pudo exportar: ${err?.message ?? err}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-heading font-bold text-foreground">Yoga Finance</h2>
          <p className="font-body text-sm text-muted-foreground">
            Como el Excel del estudio: cada año tiene sus 12 meses. Desde diciembre 2026 las clases del calendario llenan sus filas solas.
          </p>
        </div>
        <Button type="button" variant={tab === LISTS ? "default" : "outline"} onClick={() => setTab(tab === LISTS ? SUMMARY : LISTS)}>
          <ListChecks className="h-4 w-4 mr-1" /> Listas (dropdowns)
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {years.map((y) => (
          <button
            key={y}
            type="button"
            onClick={() => { if (y !== year) { setYear(y); setTab(SUMMARY); setQuery(""); } }}
            className={cn("rounded-full px-4 py-1.5 text-sm font-body font-semibold border transition-colors",
              y === year ? "bg-foreground text-background border-foreground" : "border-border text-muted-foreground hover:text-foreground")}
          >
            {y}
          </button>
        ))}
        <Button type="button" variant="outline" size="sm" className="rounded-full" onClick={addYear}><Plus className="h-4 w-4 mr-1" /> Año</Button>
      </div>

      {tab === LISTS ? (
        <YogaLists lists={lists} setLists={setLists} />
      ) : year == null ? (
        <p className="font-body text-sm text-muted-foreground">Todavía no hay ningún año. Agrega uno con “+ Año”.</p>
      ) : (
        <>
          <div className="flex gap-1 overflow-x-auto pb-1 -mx-1 px-1">
            {[SUMMARY, EXPENSES, ASSETS, ...MONTHS_ES.map((_, i) => i + 1)].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => { setTab(m); setQuery(""); }}
                className={cn("shrink-0 rounded-lg px-3 py-1.5 text-sm font-body font-medium transition-colors",
                  m === tab ? "bg-spa-sage/20 text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  m === ASSETS && "mr-3 relative after:absolute after:-right-2 after:top-1.5 after:bottom-1.5 after:w-px after:bg-border")}
              >
                {m === SUMMARY ? `Resumen ${year}` : m === EXPENSES ? "Gastos mensuales" : m === ASSETS ? "Equipos" : MONTHS_ES[m - 1]}
              </button>
            ))}
          </div>

          {loading ? (
            <div className="flex items-center gap-2 py-10 justify-center text-muted-foreground font-body text-sm">
              <Loader2 className="h-4 w-4 animate-spin" /> Cargando…
            </div>
          ) : tab === SUMMARY ? (
            <YearSummary year={year} entries={entries} items={items} settings={settings} assets={assets} saveSetting={saveSetting}
              onOpenMonth={(m) => { setTab(m); setView("rows"); }} onDeleteYear={deleteYear} />
          ) : tab === EXPENSES ? (
            <YogaExpenses year={year} items={items} setItems={setItems} teacherPayOf={(m) => yogaTotals(entries.filter((e) => e.month === m)).teacherPay} />
          ) : tab === ASSETS ? (
            <AccountingAssets assets={assets} setAssets={setAssets} table="yoga_finance_assets" />
          ) : (
            <div className="space-y-4">
              <TotalsCards entries={monthAll} />
              <MonthNet row={yogaIncomeRow(tab, monthAll, items, settings.find((s) => s.month === tab), assets)}
                onOpen={(v) => setTab(v === "expenses" ? EXPENSES : ASSETS)} />

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-border p-0.5 bg-muted/40">
                  {([["rows", "Filas", Table2], ["weekly", "Pagos a teachers", Wallet], ["reports", "Reportes", BarChart3]] as const).map(([id, label, Icon]) => (
                    <button key={id} type="button" onClick={() => setView(id)}
                      className={cn("inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-body font-medium transition-colors",
                        view === id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                      <Icon className="h-4 w-4" /> {label}
                    </button>
                  ))}
                </div>
                {view === "rows" && (
                  <>
                    <Button type="button" onClick={() => addRow()}><Plus className="h-4 w-4 mr-1" /> Agregar fila</Button>
                    <div className="relative flex-1 min-w-[200px] max-w-sm">
                      <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                      <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar clase, teacher, tipo de cliente…" className="pl-8" />
                    </div>
                    <Button type="button" variant="outline" className="ml-auto" onClick={exportXlsx} disabled={monthRows.length === 0 || exporting}>
                      <Download className="h-4 w-4 mr-1" /> {exporting ? "Exportando…" : "Exportar a Excel"}
                    </Button>
                  </>
                )}
              </div>

              {view === "weekly" ? (
                <YogaPayouts year={year} month={tab} entries={monthAll} payouts={payouts} setPayouts={setPayouts} />
              ) : view === "reports" ? (
                <YogaReports entries={monthAll} periodLabel={`${MONTHS_ES[tab - 1]} ${year}`} onFilter={(t) => { setQuery(t); setView("rows"); }} />
              ) : (
                <>
                  <datalist id="yf-classes">{options.cls.map((v) => <option key={v} value={v} />)}</datalist>
                  <datalist id="yf-clients">{options.client.map((v) => <option key={v} value={v} />)}</datalist>
                  <datalist id="yf-teachers">{options.teacher.map((v) => <option key={v} value={v} />)}</datalist>
                  <datalist id="yf-concierges">{options.concierge.map((v) => <option key={v} value={v} />)}</datalist>
                  <datalist id="yf-locations">{options.location.map((v) => <option key={v} value={v} />)}</datalist>
                  <datalist id="yf-pct">{options.pct.map((v) => <option key={v} value={v} />)}</datalist>
                  <div className="overflow-auto max-h-[72vh] rounded-xl border border-border bg-card">
                    <table className="w-full border-separate border-spacing-0 font-body text-sm">
                      <thead className="sticky top-0 z-20">
                        <tr className="text-[11px] font-semibold uppercase tracking-wider text-foreground/80">
                          <th className={cn(GH, G.cls, "sticky left-0 z-30")} />
                          <th className={cn(GH, G.cls)} colSpan={6}>Clase</th>
                          <th className={cn(GH, G.money)} colSpan={2}>Pagos</th>
                          <th className={cn(GH, G.teacher)} colSpan={5}>Teacher</th>
                          <th className={cn(GH, G.holis)} colSpan={2}>Holis</th>
                          <th className={cn(GH, G.concierge)} colSpan={4}>Concierge</th>
                          <th className={cn(GH, G.notes)} colSpan={2}>Notas</th>
                        </tr>
                        <tr className="text-[11px] uppercase tracking-wider text-muted-foreground">
                          <Th className={cn(G.cls, "sticky left-0 z-30 w-10 text-center")}>#</Th>
                          <Th className={cn(G.cls, "min-w-[140px]")}>Fecha</Th>
                          <Th className={cn(G.cls, "min-w-[72px]")}>Hora</Th>
                          <Th className={G.cls} style={colW.cls}>Clase</Th>
                          <Th className={G.cls} style={colW.loc}>Lugar</Th>
                          <Th className={cn(G.cls, "min-w-[64px] text-right")}># PAX</Th>
                          <Th className={G.cls} style={colW.client}>Tipo de cliente</Th>
                          <Th className={cn(G.money, "min-w-[90px] text-right")}>PayPal $</Th>
                          <Th className={cn(G.money, "min-w-[90px] text-right")}>Drop In $</Th>
                          <Th className={G.teacher} style={colW.teacher}>Instructor</Th>
                          <Th className={cn(G.teacher, "min-w-[70px] text-right")}>Com. %</Th>
                          <Th className={cn(G.teacher, "min-w-[90px] text-right")}>Com. $</Th>
                          <Th className={cn(G.teacher, "min-w-[90px] text-right")}>Salario</Th>
                          <Th className={cn(G.teacher, "min-w-[60px] text-center")}>¿Pagado?</Th>
                          <Th className={cn(G.holis, "min-w-[80px] text-right")}>Taxi</Th>
                          <Th className={cn(G.holis, "min-w-[95px] text-right text-foreground")}>HWC</Th>
                          <Th className={G.concierge} style={colW.concierge}>Concierge</Th>
                          <Th className={cn(G.concierge, "min-w-[70px] text-right")}>Com. %</Th>
                          <Th className={cn(G.concierge, "min-w-[90px] text-right")}>Com. $</Th>
                          <Th className={cn(G.concierge, "min-w-[50px] text-center")} title="Comisiones después del IVA 13%">IVA</Th>
                          <Th className={G.notes} style={colW.notes}>Notas</Th>
                          <Th className={cn(G.notes, "w-[72px]")} />
                        </tr>
                      </thead>
                      <tbody>
                        {monthRows.map((e, i) => {
                          const newClass = i === 0 || classKey(monthRows[i - 1]) !== classKey(e);
                          return (
                            <EntryRow key={e.id} n={i + 1} entry={e} firstOfClass={newClass}
                              onSave={saveRow} onDuplicate={() => addRow(e)} onDelete={() => deleteRow(e)}
                              conciergePct={conciergePct} teacherPayFor={teacherPayFor} />
                          );
                        })}
                        {monthRows.length === 0 && (
                          <tr><td colSpan={22} className="py-10 text-center text-muted-foreground">
                            {query.trim() ? "Nada coincide con la búsqueda." : `Todavía no hay filas en ${MONTHS_ES[tab - 1]} ${year}.`}
                          </td></tr>
                        )}
                      </tbody>
                      {monthRows.length > 0 && (
                        <tfoot className="sticky bottom-0 z-20">
                          <tr className="font-semibold bg-muted">
                            <td className={cn(TF, "sticky left-0 z-30 bg-muted")} />
                            <td className={TF} colSpan={4}>Total ({totals.classes} clases){query.trim() ? " — de la búsqueda" : ""}</td>
                            <td className={cn(TF, "text-right tabular-nums")}>{totals.pax}</td>
                            <td className={TF} />
                            <td className={cn(TF, "text-right")}>{money(totals.paypal)}</td>
                            <td className={cn(TF, "text-right")}>{money(totals.dropIn)}</td>
                            <td className={TF} colSpan={2} />
                            <td className={cn(TF, "text-right")}>{money(totals.teacherComm)}</td>
                            <td className={cn(TF, "text-right")}>{money(totals.teacherPay)}</td>
                            <td className={TF} />
                            <td className={cn(TF, "text-right")}>{money(totals.taxi)}</td>
                            <td className={cn(TF, "text-right bg-emerald-50", totals.hwc < 0 && "text-destructive")}>{money(totals.hwc)}</td>
                            <td className={TF} colSpan={2} />
                            <td className={cn(TF, "text-right")}>{money(totals.concierge)}</td>
                            <td className={TF} colSpan={3} />
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                  <p className="font-body text-xs text-muted-foreground">
                    Como en el Excel: Com. concierge = (PayPal + Drop In) × %; Com. teacher = (PayPal + Drop In − Com. concierge) × %;
                    HWC = PayPal + Drop In − Com. teacher − Com. concierge. Con IVA, las comisiones se calculan sobre el monto sin el 13%.
                    El Salario (Pago de clase) se resta en la ganancia neta, como “Pago teachers mensual”. Si escribes un monto en $, se usa ese — bórralo para volver al cálculo.
                    Las filas con <CalendarDays className="inline h-3 w-3 text-primary" /> vienen del calendario de clases;
                    las de <CreditCard className="inline h-3 w-3 text-emerald-600" /> son ventas de membresías y pases.
                  </p>
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

const classKey = (e: YogaEntry) => `${e.entry_date}|${e.time_label ?? ""}|${normName(e.yoga_class)}`;

const GH = "px-2 h-7 text-center border-b border-r border-border";
const TF = "px-2 py-2 border-t-2 border-r border-border";

function Th({ className, children, title, style }: { className?: string; children?: React.ReactNode; title?: string; style?: React.CSSProperties }) {
  return <th className={cn(TH, className)} title={title} style={style}>{children}</th>;
}

function TotalsCards({ entries }: { entries: YogaEntry[] }) {
  const t = yogaTotals(entries);
  const cards = [
    { label: "Clases · personas", text: `${t.classes} · ${t.pax}` },
    { label: "Ingresos (PayPal + Drop In)", value: t.income },
    { label: "Pago teachers (salario + %)", value: t.teacherPay + t.teacherComm },
    { label: "Comisión concierge", value: t.concierge },
    { label: "HWC (queda para Holis)", value: t.hwc, strong: true },
  ];
  return (
    <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
      {cards.map((c) => (
        <div key={c.label} className={cn("rounded-xl border border-border bg-card p-4", c.strong && "bg-spa-sage/10 border-spa-sage/40")}>
          <p className="font-body text-xs text-muted-foreground">{c.label}</p>
          <p className={cn("font-heading text-xl font-semibold text-foreground", (c.value ?? 0) < 0 && "text-destructive")}>
            {c.text ?? money(Math.round((c.value ?? 0) * 100) / 100)}
          </p>
        </div>
      ))}
    </div>
  );
}

function MonthNet({ row, onOpen }: { row: ReturnType<typeof yogaIncomeRow>; onOpen: (v: "expenses" | "assets") => void }) {
  const part = (label: string, value: number, v?: "expenses" | "assets") => (
    <span className="inline-flex items-baseline gap-1">
      {v ? <button type="button" onClick={() => onOpen(v)} className="text-muted-foreground hover:text-foreground hover:underline underline-offset-2">{label}</button> : <span className="text-muted-foreground">{label}</span>}
      <span className="font-medium tabular-nums text-foreground">{money(value)}</span>
    </span>
  );
  return (
    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-2.5 font-body text-sm">
      {part("HWC", row.hwc)}<span className="text-muted-foreground">−</span>
      {part("Salario teachers", row.teacherPay)}<span className="text-muted-foreground">−</span>
      {part("Gastos mensuales", row.expenses, "expenses")}<span className="text-muted-foreground">−</span>
      {part("Depreciación", row.depreciation, "assets")}<span className="text-muted-foreground">=</span>
      <span className="inline-flex items-baseline gap-1">
        <span className="font-semibold text-foreground">Ganancia neta</span>
        <span className={cn("font-heading text-base font-semibold tabular-nums", row.net < 0 ? "text-destructive" : "text-foreground")}>{money(row.net)}</span>
      </span>
      {row.netCrc != null && <span className="text-xs text-muted-foreground">(₡{Math.abs(row.netCrc).toLocaleString("en-US")}{row.netCrc < 0 ? " en contra" : ""})</span>}
    </div>
  );
}

function YearSummary({
  year, entries, items, settings, assets, saveSetting, onOpenMonth, onDeleteYear,
}: {
  year: number; entries: YogaEntry[]; items: YogaExpenseItem[]; settings: YogaMonthSetting[]; assets: Asset[];
  saveSetting: (month: number, patch: Partial<YogaMonthSetting>) => void; onOpenMonth: (m: number) => void; onDeleteYear: () => void;
}) {
  const rows = MONTHS_ES.map((_, i) => yogaIncomeRow(i + 1, entries.filter((e) => e.month === i + 1), items, settings.find((s) => s.month === i + 1), assets));
  const sum = (k: "hwc" | "teacherPay" | "expenses" | "depreciation" | "net") => Math.round(rows.reduce((s, r) => s + r[k], 0) * 100) / 100;
  const crc = rows.reduce((s, r) => s + (r.netCrc ?? 0), 0);
  const th = "px-3 py-2 font-semibold border-b-2 border-r border-border last:border-r-0 whitespace-nowrap text-right";
  const td = "px-3 py-2 border-b border-r border-border/70 last:border-r-0 text-right tabular-nums";
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <h3 className="font-heading text-lg font-medium text-foreground">Ganancia neta {year} (Income)</h3>
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full border-separate border-spacing-0 font-body text-sm">
            <thead>
              <tr className="bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className={cn(th, "text-left")}>Mes</th>
                <th className={th}>HWC (net income)</th>
                <th className={th}>Salario teachers</th>
                <th className={th}>Gastos mensuales</th>
                <th className={th}>Depreciación</th>
                <th className={cn(th, "bg-spa-sage/20 text-foreground")}>Ganancia neta $</th>
                <th className={th}>Tipo de cambio</th>
                <th className={th}>Ganancia neta ₡</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.month} className={cn(i % 2 && "bg-muted/20")}>
                  <td className={cn(td, "text-left")}>
                    <button type="button" className="font-medium text-foreground hover:underline underline-offset-2" onClick={() => onOpenMonth(r.month)}>{MONTHS_ES[i]}</button>
                  </td>
                  <td className={td}>{money(r.hwc)}</td>
                  <td className={td}>{money(r.teacherPay)}</td>
                  <td className={td}>{money(r.expenses)}</td>
                  <td className={td}>{money(r.depreciation)}</td>
                  <td className={cn(td, "bg-spa-sage/10 font-medium", r.net < 0 && "text-destructive")}>{money(r.net)}</td>
                  <td className={cn(td, "p-0.5 w-[110px]")}>
                    <NumberCell value={r.rate} kind="plain" placeholder="₡ por $" ariaLabel={`Tipo de cambio ${MONTHS_ES[i]}`}
                      onCommit={(v) => saveSetting(r.month, { exchange_rate: v && v > 0 ? v : null })} />
                  </td>
                  <td className={cn(td, (r.netCrc ?? 0) < 0 && "text-destructive")}>{r.netCrc == null ? "—" : `${r.netCrc < 0 ? "−" : ""}₡${Math.abs(r.netCrc).toLocaleString("en-US")}`}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-muted/50 font-semibold">
                <td className={cn(td, "text-left")}>Total {year}</td>
                <td className={td}>{money(sum("hwc"))}</td>
                <td className={td}>{money(sum("teacherPay"))}</td>
                <td className={td}>{money(sum("expenses"))}</td>
                <td className={td}>{money(sum("depreciation"))}</td>
                <td className={cn(td, "bg-spa-sage/20", sum("net") < 0 && "text-destructive")}>{money(sum("net"))}</td>
                <td className={td} />
                <td className={cn(td, crc < 0 && "text-destructive")}>{`${crc < 0 ? "−" : ""}₡${Math.abs(crc).toLocaleString("en-US")}`}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="font-body text-xs text-muted-foreground">
          Como la hoja “Income”: Ganancia neta = HWC − Salario teachers (“Pago teachers mensual”) − Gastos mensuales − Depreciación (Equipos). En colones: × el tipo de cambio del mes.
        </p>
      </div>
      <div className="space-y-3">
        <h3 className="font-heading text-lg font-medium text-foreground">Reportes de {year}</h3>
        <YogaReports entries={entries} periodLabel={`Todo ${year}`} />
      </div>
      <div className="flex justify-end">
        <Button type="button" variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={onDeleteYear}>
          <Trash2 className="h-4 w-4 mr-1" /> Eliminar el año {year}
        </Button>
      </div>
    </div>
  );
}

// ── One editable row ─────────────────────────────────────────────────────────

function EntryRow({
  n, entry: e, firstOfClass, onSave, onDuplicate, onDelete, conciergePct, teacherPayFor,
}: {
  n: number;
  entry: YogaEntry;
  firstOfClass: boolean;
  onSave: (id: string, patch: Partial<YogaEntry>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  conciergePct: (name: string) => number | null;
  teacherPayFor: (name: string, noShow: boolean) => number;
}) {
  const save = (patch: Partial<YogaEntry>) => onSave(e.id, patch);
  const pay = isPayRow(e);
  const hwc = hwcOf(e);
  const owed = pay || e.teacher_pay != null || teacherCommission(e) > 0;
  // The teacher's pay row ("Pago de clase" / NO SHOW) stands out in a clear violet.
  const rowBg = pay ? "bg-violet-100" : n % 2 === 0 ? "bg-muted/20" : "bg-card";
  return (
    <tr className={cn("group hover:[&>td:not(:first-child)]:bg-muted/40", rowBg, firstOfClass && n > 1 && "[&>td]:border-t-2 [&>td]:border-t-border")}>
      <td className={cn(TD, "sticky left-0 z-10 w-10 text-center text-[11px] tabular-nums text-muted-foreground",
        pay ? "bg-violet-200 text-violet-900 shadow-[inset_4px_0_0_0_rgb(124_58_237)]" : n % 2 === 0 ? "bg-muted" : "bg-card")}>
        {n}
        {e.source_schedule_id && (
          <span title="Viene del calendario de clases: si allá cambian los asistentes, sus etiquetas, lo pagado, el teacher o la clase, se actualiza aquí sola. Lo demás que escribas aquí es tuyo.">
            <CalendarDays className="inline h-3 w-3 ml-0.5 text-primary" aria-label="Del calendario" />
          </span>
        )}
        {e.source_entry_id && (
          <span title="Viene de la agenda de Treatments (STUDIO HWC / Private Class): si allá cambian el cliente, el tipo, lo pagado, la clase, la teacher o los %, se actualiza aquí sola. Lo demás que escribas aquí es tuyo.">
            <CalendarDays className="inline h-3 w-3 ml-0.5 text-violet-600" aria-label="De la agenda de Treatments" />
          </span>
        )}
        {e.source_offering_id && (
          <span title="Venta de una membresía / pase (New Order): si cambian el nombre, el tipo o el precio, se actualiza aquí sola; si se cancela, la fila se quita. Lo demás que escribas aquí es tuyo.">
            <CreditCard className="inline h-3 w-3 ml-0.5 text-emerald-600" aria-label="Venta de membresía" />
          </span>
        )}
      </td>
      <td className={TD}><DateCell value={e.entry_date} ariaLabel="Fecha" onCommit={(v) => save({ entry_date: v })} /></td>
      <td className={TD}><TextCell value={e.time_label} placeholder="08:00" ariaLabel="Hora" onCommit={(v) => save({ time_label: v })} /></td>
      <td className={TD}><TextCell value={e.yoga_class} list="yf-classes" ariaLabel="Clase" onCommit={(v) => save({ yoga_class: v })} /></td>
      <td className={TD}><TextCell value={e.location} list="yf-locations" ariaLabel="Lugar" onCommit={(v) => save({ location: v })} /></td>
      <td className={TD}><NumberCell value={e.pax} kind="plain" ariaLabel="# PAX" onCommit={(v) => save({ pax: v == null ? null : Math.max(0, Math.round(v)) })} /></td>
      <td className={TD}>
        <TextCell value={e.client_type} list="yf-clients" ariaLabel="Tipo de cliente" className={pay ? "font-semibold text-violet-900" : undefined}
          onCommit={(v) => {
            const patch: Partial<YogaEntry> = { client_type: v };
            // Turned into the teacher's pay row → the teacher's usual pay.
            if (v && isPayRow({ client_type: v }) && e.teacher_pay == null && e.instructor) patch.teacher_pay = teacherPayFor(e.instructor, normName(v) === "no show");
            save(patch);
          }} />
      </td>
      <td className={TD}><NumberCell value={Number(e.paypal) || null} placeholder="$0" ariaLabel="PayPal $" onCommit={(v) => save({ paypal: v ?? 0 })} /></td>
      <td className={TD}><NumberCell value={Number(e.drop_in) || null} placeholder="$0" ariaLabel="Drop In $" onCommit={(v) => save({ drop_in: v ?? 0 })} /></td>
      <td className={TD}><TextCell value={e.instructor} list="yf-teachers" ariaLabel="Instructor" onCommit={(v) => save({ instructor: v })} /></td>
      <td className={TD}><NumberCell value={Number(e.teacher_pct) || null} kind="pct" placeholder="0%" ariaLabel="Com. teacher %" onCommit={(v) => save({ teacher_pct: Math.min(200, Math.max(0, v ?? 0)) })} /></td>
      <td className={TD}>
        <NumberCell value={e.teacher_comm} placeholder={money(teacherCommission(e))} ariaLabel="Com. teacher $"
          className={e.teacher_comm != null ? "font-semibold" : "placeholder:text-foreground/70"}
          title={e.teacher_comm != null ? "Monto escrito a mano (bórralo para volver al cálculo)" : "Calculado del %"}
          onCommit={(v) => save({ teacher_comm: v })} />
      </td>
      <td className={cn(TD, pay && "bg-violet-200/70")}><NumberCell value={e.teacher_pay} placeholder="—" ariaLabel="Salario teacher" className={pay ? "font-semibold text-violet-900" : "font-medium"} onCommit={(v) => save({ teacher_pay: v })} /></td>
      <td className={cn(TD, "text-center")}>
        {/* Only rows where the teacher is owed something (salary or a %) get the box. */}
        {(owed || e.paid) && (
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={e.paid} onChange={(ev) => save({ paid: ev.target.checked })} aria-label="Pagado al teacher" />
        )}
      </td>
      <td className={TD}><NumberCell value={Number(e.taxi) || null} placeholder="—" ariaLabel="Taxi" onCommit={(v) => save({ taxi: v })} /></td>
      <td className={cn(TD, "px-2 text-right tabular-nums font-medium bg-spa-sage/10", hwc < 0 && "text-destructive")}>{money(hwc)}</td>
      <td className={TD}>
        <TextCell value={e.concierge} list="yf-concierges" ariaLabel="Concierge"
          onCommit={(v) => {
            const patch: Partial<YogaEntry> = { concierge: v };
            if (v && !Number(e.concierge_pct)) { const p = conciergePct(v); if (p) patch.concierge_pct = p; }
            save(patch);
          }} />
      </td>
      <td className={TD}><NumberCell value={Number(e.concierge_pct) || null} kind="pct" placeholder="0%" ariaLabel="Com. concierge %" onCommit={(v) => save({ concierge_pct: Math.min(100, Math.max(0, v ?? 0)) })} /></td>
      <td className={TD}>
        <NumberCell value={e.concierge_comm} placeholder={money(conciergeCommission(e))} ariaLabel="Com. concierge $"
          className={e.concierge_comm != null ? "font-semibold" : "placeholder:text-foreground/70"}
          title={e.concierge_comm != null ? "Monto escrito a mano (bórralo para volver al cálculo)" : "Calculado del %"}
          onCommit={(v) => save({ concierge_comm: v })} />
      </td>
      <td className={cn(TD, "text-center")}>
        <input type="checkbox" className="h-4 w-4 accent-primary" checked={e.iva} onChange={(ev) => save({ iva: ev.target.checked })} aria-label="Comisiones después del IVA" title="Comisiones después del IVA 13%" />
      </td>
      <td className={TD}><TextCell value={e.notes} ariaLabel="Notas" onCommit={(v) => save({ notes: v })} /></td>
      <td className={cn(TD, "whitespace-nowrap text-center")}>
        <button type="button" onClick={onDuplicate} title="Duplicar fila" className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted"><Copy className="h-3.5 w-3.5" /></button>
        <button type="button" onClick={onDelete} title="Eliminar fila" className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-muted"><Trash2 className="h-3.5 w-3.5" /></button>
      </td>
    </tr>
  );
}

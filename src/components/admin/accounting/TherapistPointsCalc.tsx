import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Download, Loader2, Calculator } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import {
  ACCOUNTING_ENTRY_COLUMNS, type AccountingEntry, type AccountingListItem, isCalled, isPayroll, listIndex, money, normName, pointsFromLists, therapistSumsPoints, therapistTable,
} from "@/lib/accounting";

// Contabilidad → Reportes → Terapeutas → "Cálculo de Pts": each therapist's
// points (and the rest of the report) between two dates — they may cross
// months or years, e.g. a quincena 29 nov – 13 dic. Read straight from the
// rows of Contabilidad by their date.

const sb = supabase as any;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function fetchRange(from: string, to: string): Promise<AccountingEntry[]> {
  const out: AccountingEntry[] = [];
  for (let start = 0; ; start += 1000) {
    const { data, error } = await sb
      .from("accounting_entries")
      .select(ACCOUNTING_ENTRY_COLUMNS)
      .gte("entry_date", from)
      .lte("entry_date", to)
      .order("entry_date", { ascending: true })
      .order("created_at")
      .order("id")
      .range(start, start + 999);
    if (error) throw error;
    out.push(...((data ?? []) as AccountingEntry[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const fmtDate = (d: string) => {
  const [y, m, day] = d.split("-");
  return `${day}/${m}/${y}`;
};

const csvCell = (v: unknown) => {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function TherapistPointsCalc({ lists, defaultRange }: {
  lists: AccountingListItem[];
  defaultRange: { from: string; to: string };
}) {
  const [from, setFrom] = useState(defaultRange.from);
  const [to, setTo] = useState(defaultRange.to);
  const [rows, setRows] = useState<AccountingEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const valid = DATE_RE.test(from) && DATE_RE.test(to) && from <= to;

  useEffect(() => {
    if (!valid) return;
    let alive = true;
    setLoading(true);
    setError(null);
    fetchRange(from, to)
      .then((r) => { if (alive) setRows(r); })
      .catch(() => { if (alive) { setRows([]); setError("No se pudieron cargar las filas. Intenta de nuevo."); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [from, to, valid]);

  const pointsOf = useMemo(() => pointsFromLists(lists), [lists]);
  // Ashley, Dila: only their services (see therapistTable).
  const onlyServices = useMemo(() => {
    const of = listIndex(lists, "therapist");
    return (name: string | null) => !therapistSumsPoints(of(name));
  }, [lists]);
  const report = useMemo(
    () => therapistTable(rows, lists).sort((a, b) => Number(a.onlyServices) - Number(b.onlyServices) || b.points - a.points || b.total - a.total),
    [rows, lists],
  );
  const rowsOf = (name: string) =>
    rows.filter((e) => normName(e.therapist) === normName(name) && !isPayroll(e.treatment));
  const sum = (f: (r: (typeof report)[number]) => number, dp = 2) => {
    const k = 10 ** dp;
    return Math.round(report.reduce((s, r) => s + f(r), 0) * k) / k;
  };

  const exportCsv = () => {
    const lines: unknown[][] = [
      [`Cálculo de Pts ${fmtDate(from)} – ${fmtDate(to)}`],
      ["Terapeuta", "Servicios", "Puntos", "Ventas", "Comisión por tratamientos", "Salario", "Comisión quincena", "Total"],
      ...report.map((r) => r.onlyServices ? [r.name, r.services, "", "", "", "", "", ""] : [r.name, r.services, r.points, r.sales, r.treatmentCommission, r.salary, r.payrollCommission, r.total]),
      ["TOTAL", sum((r) => r.services, 0), sum((r) => r.points, 1), sum((r) => r.sales), sum((r) => r.treatmentCommission),
        sum((r) => r.salary), sum((r) => r.payrollCommission), sum((r) => r.total)],
      [],
      ["Fecha", "Terapeuta", "Cliente", "Tratamiento", "Puntos", "Costo"],
      ...rows.filter((e) => normName(e.therapist) !== "" && !isPayroll(e.treatment))
        .map((e) => [e.entry_date, e.therapist, e.client, e.treatment, ...(onlyServices(e.therapist) ? ["", ""] : [pointsOf(e) ?? "", e.cost])]),
    ];
    const csv = "﻿" + lines.map((r) => r.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `calculo-pts-${from}-a-${to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const th = "px-3 py-2 text-left font-semibold border-b border-r border-border last:border-r-0 whitespace-nowrap";
  const td = "px-3 py-1.5 border-b border-r border-border/70 last:border-r-0";
  const tdNum = cn(td, "text-right tabular-nums whitespace-nowrap");

  const none = <span className="font-normal text-muted-foreground" title="Solo se cuentan sus servicios (Listas → Terapeutas: no suma puntos)">—</span>;

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-3 sm:p-4" aria-labelledby="calc-pts-title">
      <div className="flex flex-wrap items-center gap-2">
        <Calculator className="h-5 w-5 text-primary" />
        <h4 id="calc-pts-title" className="font-heading text-lg font-medium text-foreground">Cálculo de Pts</h4>
        <Button type="button" variant="outline" size="sm" className="ml-auto" onClick={exportCsv} disabled={!valid || loading || report.length === 0}>
          <Download className="h-4 w-4 mr-1" /> Exportar (CSV)
        </Button>
      </div>
      <p className="font-body text-xs text-muted-foreground">
        Elige de qué fecha a qué fecha y ve cuántos puntos tuvo cada terapeuta en esos días, con todos sus datos. On Call y Out Call no suman puntos. Puede cruzar meses (ej. 29 nov – 13 dic). Toca un nombre para ver sus tratamientos.
      </p>

      <div className="grid grid-cols-2 gap-2 sm:flex sm:items-end sm:gap-3">
        <div className="min-w-0 space-y-1">
          <Label htmlFor="calc-pts-from" className="text-xs">Desde</Label>
          <Input id="calc-pts-from" type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="h-9 w-full min-w-0 px-2 text-sm sm:w-44 sm:px-3" />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor="calc-pts-to" className="text-xs">Hasta</Label>
          <Input id="calc-pts-to" type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="h-9 w-full min-w-0 px-2 text-sm sm:w-44 sm:px-3" />
        </div>
        {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground sm:mb-2.5" aria-label="Calculando" />}
      </div>
      {!valid && <p className="font-body text-xs text-amber-700">Elige las dos fechas; "Desde" no puede ser después de "Hasta".</p>}
      {error && <p className="font-body text-xs text-destructive">{error}</p>}

      {valid && !error && (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-separate border-spacing-0 font-body text-sm">
            <thead>
              <tr className="bg-violet-500/10 text-[11px] uppercase tracking-wider text-muted-foreground">
                <th className={th}>Terapeuta</th>
                <th className={cn(th, "text-right text-foreground")}>Puntos</th>
                <th className={cn(th, "text-right")}>Servicios</th>
                <th className={cn(th, "text-right")}>Ventas</th>
                <th className={cn(th, "text-right")}>Com. por tratamientos</th>
                <th className={cn(th, "text-right")}>Salario</th>
                <th className={cn(th, "text-right")}>Com. quincena</th>
                <th className={cn(th, "text-right")}>Total</th>
              </tr>
            </thead>
            <tbody>
              {report.map((r, i) => {
                const isOpen = open === r.name;
                const mine = isOpen ? rowsOf(r.name) : [];
                return (
                  <Fragment key={r.name}>
                    <tr className={i % 2 ? "bg-muted/25" : ""}>
                      <td className={td}>
                        <button
                          type="button"
                          className="flex items-center gap-1 text-left font-medium text-foreground hover:underline underline-offset-2"
                          onClick={() => setOpen(isOpen ? null : r.name)}
                          aria-expanded={isOpen}
                        >
                          {isOpen ? <ChevronDown className="h-3.5 w-3.5 shrink-0" /> : <ChevronRight className="h-3.5 w-3.5 shrink-0" />}
                          {r.name}
                        </button>
                      </td>
                      <td className={cn(tdNum, "font-semibold")} title={r.missingPoints ? `${r.missingPoints} tratamiento(s) sin puntos en la lista` : undefined}>
                        {r.onlyServices ? none : r.points}{r.missingPoints ? <span className="text-amber-600"> *</span> : null}
                      </td>
                      <td className={tdNum}>{r.services}</td>
                      <td className={tdNum}>{r.onlyServices ? none : money(r.sales)}</td>
                      <td className={tdNum}>{r.onlyServices ? none : money(r.treatmentCommission)}</td>
                      <td className={tdNum}>{r.onlyServices ? none : money(r.salary)}</td>
                      <td className={tdNum}>{r.onlyServices ? none : money(r.payrollCommission)}</td>
                      <td className={tdNum}>{r.onlyServices ? none : money(r.total)}</td>
                    </tr>
                    {isOpen && (
                      <tr>
                        <td colSpan={8} className="border-b border-border/70 bg-muted/30 px-3 py-2">
                          {mine.length === 0 ? (
                            <p className="text-xs text-muted-foreground">Solo filas de planilla (salario / comisión) en estas fechas.</p>
                          ) : (
                            <ul className="divide-y divide-border/60 text-xs">
                              {mine.map((e) => {
                                const p = pointsOf(e);
                                return (
                                  <li key={e.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1">
                                    <span className="tabular-nums text-muted-foreground">{e.entry_date ? fmtDate(e.entry_date) : "—"}</span>
                                    <span className="font-medium text-foreground">{e.treatment || "(sin tratamiento)"}</span>
                                    <span className="text-muted-foreground">{e.client || ""}</span>
                                    {!r.onlyServices && <span className="ml-auto tabular-nums">
                                      {p == null ? <span className="text-amber-600">sin puntos</span> : <>{p} pt{p === 1 ? "" : "s"}</>}
                                      {isCalled(e) && <span className="text-muted-foreground"> ({e.call_pay === "out" ? "Out Call" : "On Call"})</span>}
                                      <span className="text-muted-foreground"> · {money(Number(e.cost) || 0)}</span>
                                    </span>}
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {!loading && report.length === 0 && (
                <tr><td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">No hay filas con terapeuta entre estas fechas.</td></tr>
              )}
            </tbody>
            {report.length > 0 && (
              <tfoot>
                <tr className="bg-muted/50 font-semibold">
                  <td className={td}>Total</td>
                  <td className={tdNum}>{sum((r) => r.points, 1)}</td>
                  <td className={tdNum}>{sum((r) => r.services, 0)}</td>
                  <td className={tdNum}>{money(sum((r) => r.sales))}</td>
                  <td className={tdNum}>{money(sum((r) => r.treatmentCommission))}</td>
                  <td className={tdNum}>{money(sum((r) => r.salary))}</td>
                  <td className={tdNum}>{money(sum((r) => r.payrollCommission))}</td>
                  <td className={tdNum}>{money(sum((r) => r.total))}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      {report.some((r) => r.onlyServices) && (
        <p className="font-body text-xs text-muted-foreground">
          {report.filter((r) => r.onlyServices).map((r) => r.name).join(", ")}: solo se muestran sus servicios; sus montos no se suman aquí (en la hoja de Contabilidad siguen igual).
        </p>
      )}
      {report.some((r) => r.missingPoints > 0) && (
        <p className="font-body text-xs text-amber-700">* Tiene tratamientos sin puntos: su nombre no está en Listas → Tratamientos (o no tiene puntos ahí). Agrégalo con sus puntos y se suman.</p>
      )}
    </section>
  );
}

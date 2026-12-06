import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { money, normName } from "@/lib/accounting";
import { type YogaEntry, type YogaPayout, weeklyPay } from "@/lib/yogaFinance";
import { TD, TH, TextCell } from "@/components/admin/accounting/Cells";

// Yoga Finance → a month → Pagos a teachers: the Excel's weekly "Pagado Por"
// blocks. What each teacher earned each week (Mon–Sun) comes from the rows
// (Salario + % of private classes); "Pagado por" is typed (who paid, when).
// Months imported from the Excel also keep the blocks as they were written.

const sb = supabase as any;

const fmt = (iso: string) => {
  const [, m, d] = iso.split("-").map(Number);
  return `${d}/${m}`;
};

export function YogaPayouts({
  year, month, entries, payouts, setPayouts,
}: {
  year: number;
  month: number;
  entries: YogaEntry[];
  payouts: YogaPayout[];
  setPayouts: React.Dispatch<React.SetStateAction<YogaPayout[]>>;
}) {
  const { weeks, teachers } = weeklyPay(entries, year, month);
  const mine = payouts.filter((p) => p.month === month);
  const fromExcel = mine.filter((p) => !p.week_start);
  const find = (weekStart: string, teacher: string) => mine.find((p) => p.week_start === weekStart && normName(p.instructor) === normName(teacher));

  const savePaidBy = async (weekStart: string, teacher: string, paidBy: string | null) => {
    const existing = find(weekStart, teacher);
    if (existing) {
      const { error } = await sb.from("yoga_finance_payouts").update({ paid_by: paidBy }).eq("id", existing.id);
      if (error) { toast.error(`No se guardó: ${error.message}`); return; }
      setPayouts((prev) => prev.map((p) => (p.id === existing.id ? { ...p, paid_by: paidBy } : p)));
    } else if (paidBy) {
      const { data, error } = await sb.from("yoga_finance_payouts")
        .insert({ year, month, week_start: weekStart, instructor: teacher, paid_by: paidBy }).select("*").single();
      if (error) { toast.error(`No se guardó: ${error.message}`); return; }
      setPayouts((prev) => [...prev, data as YogaPayout]);
    }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <p className="font-body text-xs text-muted-foreground">
          Lo que ganó cada teacher por semana (lunes a domingo): Salario de sus clases + el % de clases privadas. Escribe quién le pagó y cuándo (por ejemplo “Eve 2/2”).
        </p>
        {teachers.length === 0 ? (
          <p className="font-body text-sm text-muted-foreground py-6 text-center border border-dashed border-border rounded-xl">Este mes no hay pagos a teachers en las filas.</p>
        ) : (
          <div className="overflow-auto rounded-xl border border-border bg-card">
            <table className="w-full border-separate border-spacing-0 font-body text-sm">
              <thead className="bg-muted">
                <tr className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className={cn(TH, "min-w-[160px]")}>Teacher</th>
                  {weeks.map((w) => <th key={w.start} className={cn(TH, "min-w-[170px] text-center")}>Semana {fmt(w.from)} – {fmt(w.to)}</th>)}
                  <th className={cn(TH, "min-w-[100px] text-right")}>Total mes</th>
                </tr>
              </thead>
              <tbody>
                {teachers.map((t, i) => (
                  <tr key={t.key} className={cn(i % 2 ? "bg-muted/20" : "bg-card")}>
                    <td className={cn(TD, "px-2 font-medium")}>{t.name}</td>
                    {weeks.map((w, wi) => {
                      const p = find(w.start, t.name);
                      return (
                        <td key={w.start} className={cn(TD, "align-top")}>
                          {t.amounts[wi] ? (
                            <div className="space-y-0.5 px-1 py-1">
                              <p className={cn("text-right tabular-nums font-medium", p?.paid_by ? "text-emerald-700" : "text-foreground")}>{money(t.amounts[wi])}</p>
                              <TextCell value={p?.paid_by ?? null} placeholder="Pagado por…" ariaLabel={`Pagado por ${t.name}`} className="h-7 text-xs"
                                onCommit={(v) => savePaidBy(w.start, t.name, v)} />
                            </div>
                          ) : <p className="px-2 py-2 text-center text-muted-foreground">—</p>}
                        </td>
                      );
                    })}
                    <td className={cn(TD, "px-2 text-right tabular-nums font-semibold")}>{money(t.total)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {fromExcel.length > 0 && (
        <div className="space-y-2">
          <h4 className="font-heading text-base font-medium text-foreground">Como quedó en el Excel</h4>
          <div className="overflow-auto rounded-xl border border-border bg-card">
            <table className="w-full border-separate border-spacing-0 font-body text-sm">
              <thead className="bg-muted">
                <tr className="text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className={TH}>Semana</th><th className={TH}>Teacher</th><th className={cn(TH, "text-right")}>Monto</th><th className={TH}>Pagado por</th><th className={TH}>Nota</th>
                </tr>
              </thead>
              <tbody>
                {fromExcel.map((p, i) => (
                  <tr key={p.id} className={cn(i % 2 ? "bg-muted/20" : "bg-card")}>
                    <td className={cn(TD, "px-2")}>{p.week_label}</td>
                    <td className={cn(TD, "px-2")}>{p.instructor}</td>
                    <td className={cn(TD, "px-2 text-right tabular-nums")}>{p.amount != null ? money(Number(p.amount)) : "—"}</td>
                    <td className={cn(TD, "px-2")}>{p.paid_by}</td>
                    <td className={cn(TD, "px-2 text-muted-foreground")}>{p.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

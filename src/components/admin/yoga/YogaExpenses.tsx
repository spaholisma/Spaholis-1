import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { MONTHS_ES, money } from "@/lib/accounting";
import { type YogaExpenseItem, monthExpenses } from "@/lib/yogaFinance";
import { NumberCell, TD, TH, TextCell } from "@/components/admin/accounting/Cells";

// Yoga Finance → Gastos mensuales: the Excel's "Monthly Expences 2026", in
// dollars, one line per concept and a column per month. The teachers' pay
// ("Pago teachers mensual") is not typed here: it is the month's Salario
// Teacher, added at the bottom by itself.

const sb = supabase as any;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function YogaExpenses({
  year, items, setItems, teacherPayOf,
}: {
  year: number;
  items: YogaExpenseItem[];
  setItems: React.Dispatch<React.SetStateAction<YogaExpenseItem[]>>;
  teacherPayOf: (month: number) => number;
}) {
  const sorted = [...items].sort((a, b) => a.sort_order - b.sort_order);

  const save = async (id: string, patch: Partial<YogaExpenseItem>) => {
    let before: YogaExpenseItem | undefined;
    setItems((prev) => prev.map((it) => { if (it.id === id) { before = it; return { ...it, ...patch }; } return it; }));
    const { error } = await sb.from("yoga_finance_expense_items").update(patch).eq("id", id);
    if (error) {
      toast.error(`No se guardó: ${error.message}`);
      if (before) { const b = before; setItems((prev) => prev.map((it) => (it.id === id ? b : it))); }
    }
  };
  const setAmount = (it: YogaExpenseItem, month: number, v: number | null) => {
    const amounts = Array.from({ length: 12 }, (_, i) => it.amounts?.[i] ?? null);
    amounts[month - 1] = v;
    save(it.id, { amounts });
  };
  const add = async () => {
    const label = prompt("¿Qué gasto quieres agregar? (por ejemplo: Alquiler (30% Studio))");
    if (!label?.trim()) return;
    const { data, error } = await sb.from("yoga_finance_expense_items")
      .insert({ year, label: label.trim(), section: "Gastos fijos", sort_order: Math.max(0, ...items.map((i) => i.sort_order)) + 1 })
      .select("*").single();
    if (error) { toast.error(error.message); return; }
    setItems((prev) => [...prev, data as YogaExpenseItem]);
  };
  const copyPrevious = async (it: YogaExpenseItem) => {
    // Fill the empty months with the last amount written before them.
    const amounts = Array.from({ length: 12 }, (_, i) => it.amounts?.[i] ?? null);
    let last: number | null = null;
    for (let i = 0; i < 12; i++) { if (amounts[i] != null) last = Number(amounts[i]); else if (last != null) amounts[i] = last; }
    save(it.id, { amounts });
  };
  const remove = async (it: YogaExpenseItem) => {
    if (!confirm(`¿Eliminar “${it.label}” de los gastos de ${year}?`)) return;
    const { error } = await sb.from("yoga_finance_expense_items").delete().eq("id", it.id);
    if (error) { toast.error(error.message); return; }
    setItems((prev) => prev.filter((x) => x.id !== it.id));
  };

  const months = MONTHS_ES.map((_, i) => i + 1);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={add}><Plus className="h-4 w-4 mr-1" /> Agregar gasto</Button>
        <p className="font-body text-xs text-muted-foreground">
          En dólares, como “Monthly Expences”. El pago a teachers no se escribe: es el Salario Teacher de cada mes (última línea).
        </p>
      </div>
      <div className="overflow-auto max-h-[72vh] rounded-xl border border-border bg-card">
        <table className="w-full border-separate border-spacing-0 font-body text-sm">
          <thead className="sticky top-0 z-20 bg-muted">
            <tr className="text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className={cn(TH, "sticky left-0 z-30 bg-muted min-w-[260px]")}>Gasto</th>
              <th className={cn(TH, "min-w-[130px]")}>Sección</th>
              {months.map((m) => <th key={m} className={cn(TH, "min-w-[92px] text-right")}>{MONTHS_ES[m - 1].slice(0, 3)}</th>)}
              <th className={cn(TH, "w-[72px]")} />
            </tr>
          </thead>
          <tbody>
            {sorted.map((it, i) => (
              <tr key={it.id} className={cn(i % 2 ? "bg-muted/20" : "bg-card")}>
                <td className={cn(TD, "sticky left-0 z-10", i % 2 ? "bg-muted" : "bg-card")}>
                  <TextCell value={it.label} ariaLabel="Gasto" onCommit={(v) => { if (v) save(it.id, { label: v }); }} />
                </td>
                <td className={TD}><TextCell value={it.section} list="yf-exp-sections" ariaLabel="Sección" onCommit={(v) => save(it.id, { section: v })} /></td>
                {months.map((m) => (
                  <td key={m} className={TD}>
                    <NumberCell value={it.amounts?.[m - 1] ?? null} placeholder="—" ariaLabel={`${it.label} ${MONTHS_ES[m - 1]}`} onCommit={(v) => setAmount(it, m, v)} />
                  </td>
                ))}
                <td className={cn(TD, "whitespace-nowrap text-center")}>
                  <button type="button" onClick={() => copyPrevious(it)} title="Llenar los meses vacíos con el monto anterior" className="px-1.5 py-1 rounded-md text-[11px] text-muted-foreground hover:text-foreground hover:bg-muted">→</button>
                  <button type="button" onClick={() => remove(it)} title="Eliminar" className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-muted"><Trash2 className="h-3.5 w-3.5" /></button>
                </td>
              </tr>
            ))}
            <tr className="bg-violet-100">
              <td className={cn(TD, "sticky left-0 z-10 bg-violet-100 px-2 py-2 font-medium text-violet-900")}>Pago teachers mensual (Salario Teacher)</td>
              <td className={cn(TD, "px-2 text-xs text-muted-foreground")}>automático</td>
              {months.map((m) => <td key={m} className={cn(TD, "px-2 text-right tabular-nums")}>{money(teacherPayOf(m))}</td>)}
              <td className={TD} />
            </tr>
          </tbody>
          <tfoot className="sticky bottom-0 z-20">
            <tr className="bg-muted font-semibold">
              <td className={cn(TD, "sticky left-0 z-10 bg-muted px-2 py-2")}>Total</td>
              <td className={TD} />
              {months.map((m) => <td key={m} className={cn(TD, "px-2 text-right tabular-nums")}>{money(r2(monthExpenses(items, m) + teacherPayOf(m)))}</td>)}
              <td className={TD} />
            </tr>
          </tfoot>
        </table>
      </div>
      <datalist id="yf-exp-sections"><option value="Gastos fijos" /><option value="Gastos variables" /></datalist>
    </div>
  );
}

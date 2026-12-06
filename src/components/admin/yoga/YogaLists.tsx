import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { type YogaListItem, type YogaListKind } from "@/lib/yogaFinance";
import { NumberCell, TD, TH, TextCell } from "@/components/admin/accounting/Cells";

// Yoga Finance → Listas: the Excel's dropdowns. Each also says how the Classes
// calendar writes that name, so the rows that come from the calendar use the
// Excel's spelling (teacher "Melanie" → Melanie Moss; attendee label
// "DROP IN TOURIST" → DROP IN TURIST). Teachers carry their class pay.

const sb = supabase as any;

const KINDS: { kind: YogaListKind; label: string; help: string }[] = [
  { kind: "instructor", label: "Teachers", help: "Pago de clase = lo que gana por clase ($35; Victoria $20). Sin nadie = cuando nadie llegó ($10). “En el calendario” = cómo aparece el nombre en el calendario de clases (separa con comas)." },
  { kind: "client_type", label: "Tipos de cliente", help: "“En el calendario” = la etiqueta del asistente en la ventanilla de la clase (LOCAL MONTHLY MEMBER, DROP IN TOURIST…). Esa etiqueta se convierte en este tipo." },
  { kind: "class", label: "Clases", help: "Los nombres de las clases como en el Excel." },
  { kind: "concierge", label: "Concierges", help: "Quién manda clientes a clases privadas y su % de comisión." },
  { kind: "location", label: "Lugares", help: "HWC o el lugar de la clase." },
  { kind: "pct", label: "Porcentajes", help: "Los % que salen en el dropdown." },
];

export function YogaLists({ lists, setLists }: { lists: YogaListItem[]; setLists: React.Dispatch<React.SetStateAction<YogaListItem[]>> }) {
  const [kind, setKind] = useState<YogaListKind>("instructor");
  const meta = KINDS.find((k) => k.kind === kind)!;
  const rows = lists.filter((l) => l.kind === kind).sort((a, b) => a.sort_order - b.sort_order);

  const save = async (id: string, patch: Partial<YogaListItem>) => {
    let before: YogaListItem | undefined;
    setLists((prev) => prev.map((l) => { if (l.id === id) { before = l; return { ...l, ...patch }; } return l; }));
    const { error } = await sb.from("yoga_finance_lists").update(patch).eq("id", id);
    if (error) {
      toast.error(`No se guardó: ${error.message}`);
      if (before) { const b = before; setLists((prev) => prev.map((l) => (l.id === id ? b : l))); }
    }
  };
  const add = async () => {
    const label = prompt(`Nuevo en “${meta.label}”:`);
    if (!label?.trim()) return;
    const extra = kind === "instructor" ? { pay_per_class: 35, pay_no_show: 10 } : {};
    const { data, error } = await sb.from("yoga_finance_lists")
      .insert({ kind, label: label.trim(), sort_order: Math.max(0, ...rows.map((r) => r.sort_order)) + 1, ...extra })
      .select("*").single();
    if (error) { toast.error(error.message.includes("duplicate") ? "Ya está en la lista" : error.message); return; }
    setLists((prev) => [...prev, data as YogaListItem]);
  };
  const remove = async (l: YogaListItem) => {
    if (!confirm(`¿Quitar “${l.label}” de la lista? Las filas que ya lo usan no cambian.`)) return;
    const { error } = await sb.from("yoga_finance_lists").delete().eq("id", l.id);
    if (error) { toast.error(error.message); return; }
    setLists((prev) => prev.filter((x) => x.id !== l.id));
  };

  const showCalendar = kind === "instructor" || kind === "client_type" || kind === "class" || kind === "concierge";
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1">
        {KINDS.map((k) => (
          <button key={k.kind} type="button" onClick={() => setKind(k.kind)}
            className={cn("rounded-lg px-3 py-1.5 text-sm font-body font-medium transition-colors",
              k.kind === kind ? "bg-spa-sage/20 text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
            {k.label} <span className="text-xs text-muted-foreground">({lists.filter((l) => l.kind === k.kind).length})</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" onClick={add}><Plus className="h-4 w-4 mr-1" /> Agregar</Button>
        <p className="font-body text-xs text-muted-foreground max-w-3xl">{meta.help}</p>
      </div>
      <div className="overflow-auto max-h-[65vh] rounded-xl border border-border bg-card">
        <table className="w-full border-separate border-spacing-0 font-body text-sm">
          <thead className="sticky top-0 z-10 bg-muted">
            <tr className="text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className={cn(TH, "min-w-[220px]")}>Nombre</th>
              {showCalendar && <th className={cn(TH, "min-w-[260px]")}>En el calendario</th>}
              {kind === "instructor" && <th className={cn(TH, "min-w-[110px] text-right")}>Pago de clase</th>}
              {kind === "instructor" && <th className={cn(TH, "min-w-[110px] text-right")}>Sin nadie</th>}
              {kind === "concierge" && <th className={cn(TH, "min-w-[90px] text-right")}>Com. %</th>}
              <th className={cn(TH, "w-[70px] text-center")}>Activo</th>
              <th className={cn(TH, "w-[50px]")} />
            </tr>
          </thead>
          <tbody>
            {rows.map((l, i) => (
              <tr key={l.id} className={cn(i % 2 ? "bg-muted/20" : "bg-card", !l.active && "opacity-60")}>
                <td className={TD}><TextCell value={l.label} ariaLabel="Nombre" onCommit={(v) => { if (v) save(l.id, { label: v }); }} /></td>
                {showCalendar && <td className={TD}><TextCell value={l.calendar_names} placeholder="—" ariaLabel="En el calendario" onCommit={(v) => save(l.id, { calendar_names: v })} /></td>}
                {kind === "instructor" && <td className={TD}><NumberCell value={l.pay_per_class} placeholder="$35" ariaLabel="Pago de clase" onCommit={(v) => save(l.id, { pay_per_class: v })} /></td>}
                {kind === "instructor" && <td className={TD}><NumberCell value={l.pay_no_show} placeholder="$10" ariaLabel="Pago sin nadie" onCommit={(v) => save(l.id, { pay_no_show: v })} /></td>}
                {kind === "concierge" && <td className={TD}><NumberCell value={l.default_pct} kind="pct" placeholder="0%" ariaLabel="Com. %" onCommit={(v) => save(l.id, { default_pct: v })} /></td>}
                <td className={cn(TD, "text-center")}>
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={l.active} onChange={(e) => save(l.id, { active: e.target.checked })} aria-label="Activo" />
                </td>
                <td className={cn(TD, "text-center")}>
                  <button type="button" onClick={() => remove(l)} title="Quitar" className="p-1.5 rounded-md text-muted-foreground hover:text-destructive hover:bg-muted"><Trash2 className="h-3.5 w-3.5" /></button>
                </td>
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-muted-foreground">Todavía no hay nada en esta lista.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

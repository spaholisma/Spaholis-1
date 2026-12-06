import { useEffect, useId, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

// Edit class session → "Yoga Finance": what the class pays, like the Excel's
// columns. Group class: the teacher gets the "Pago de clase" of Yoga Finance →
// Listas ($35, Victoria $20; $10 when nobody came) unless a pay is typed here.
// Private class: the teacher gets a % instead, and a concierge may get theirs.
// The rows of this class in Yoga Finance follow what is saved here.

export interface SessionFinanceValue {
  is_private: boolean;
  private_teacher_pct: string;
  concierge: string;
  concierge_pct: string;
  taxi: string;
  pay_override: string;
}

type Concierge = { label: string; default_pct: number | null };

export function SessionFinanceFields({
  value, onChange,
}: {
  value: SessionFinanceValue;
  onChange: (patch: Partial<SessionFinanceValue>) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(() => value.is_private || !!value.pay_override || !!value.taxi);
  const [concierges, setConcierges] = useState<Concierge[]>([]);
  useEffect(() => {
    // Only full admins can read the lists; others just type the name.
    (supabase as any).from("yoga_finance_lists").select("label, default_pct").eq("kind", "concierge").eq("active", true).order("sort_order")
      .then(({ data }: any) => setConcierges((data ?? []) as Concierge[]));
  }, []);
  const pickConcierge = (name: string) => {
    const hit = concierges.find((c) => c.label.trim().toLowerCase() === name.trim().toLowerCase());
    onChange({ concierge: name, ...(hit && hit.default_pct != null && !value.concierge_pct ? { concierge_pct: String(Number(hit.default_pct)) } : {}) });
  };

  return (
    <div className="rounded-lg border border-border">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-medium"
        aria-expanded={open}
      >
        <span>
          Yoga Finance
          <span className="ml-2 font-normal text-muted-foreground">
            {value.is_private ? "Private class" : value.pay_override ? `Teacher pay $${value.pay_override}` : "Teacher pay automatic"}
          </span>
        </span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-border px-3 py-3">
          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              className="h-4 w-4 accent-[hsl(var(--primary))]"
              checked={value.is_private}
              onChange={(e) => onChange({ is_private: e.target.checked })}
            />
            Private class (the teacher gets a % instead of the class pay)
          </label>
          {value.is_private ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-tp`}>Teacher %</Label>
                <Input id={`${id}-tp`} inputMode="decimal" value={value.private_teacher_pct} onChange={(e) => onChange({ private_teacher_pct: e.target.value })} placeholder="50" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-tx`}>Taxi ($)</Label>
                <Input id={`${id}-tx`} inputMode="decimal" value={value.taxi} onChange={(e) => onChange({ taxi: e.target.value })} placeholder="0" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-cg`}>Concierge</Label>
                <Input id={`${id}-cg`} value={value.concierge} onChange={(e) => pickConcierge(e.target.value)} list={`${id}-concierges`} placeholder="None" />
                <datalist id={`${id}-concierges`}>{concierges.map((c) => <option key={c.label} value={c.label} />)}</datalist>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-cp`}>Concierge %</Label>
                <Input id={`${id}-cp`} inputMode="decimal" value={value.concierge_pct} onChange={(e) => onChange({ concierge_pct: e.target.value })} placeholder="0" />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-pay`}>Teacher pay ($)</Label>
                <Input id={`${id}-pay`} inputMode="decimal" value={value.pay_override} onChange={(e) => onChange({ pay_override: e.target.value })} placeholder="Automatic" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-tx2`}>Taxi ($)</Label>
                <Input id={`${id}-tx2`} inputMode="decimal" value={value.taxi} onChange={(e) => onChange({ taxi: e.target.value })} placeholder="0" />
              </div>
            </div>
          )}
          <p className="text-xs text-muted-foreground font-body">
            {value.is_private
              ? "In Yoga Finance this class is one “Private class” row: teacher % and concierge % worked out after IVA 13%."
              : "Leave the pay empty for the usual: the teacher's class pay in Yoga Finance → Listas ($35, Victoria $20), or $10 when nobody came."}
            {" "}The attendees' labels are the client types (# PAX) of each row.
          </p>
        </div>
      )}
    </div>
  );
}

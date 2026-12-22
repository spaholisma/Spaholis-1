import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { GraduationCap, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { attendeeDefaults, yogaColumnOf } from "@/lib/yogaFinance";
import { SubHeading } from "./FormParts";
import { type ExtraTreatment, type PriceKind, PriceKindOptions, priceKindAmount, priceKindOf } from "./AccountingFields";

// Treatments agenda → an entry of the "STUDIO HWC" or "Private Class" calendar
// is a class, not a treatment: its window shows the class attendee fields
// (like Edit attendee in the Classes calendar) plus what Yoga Finance needs
// for a private class. Once the entry has started, the database copies it
// into Yoga Finance (yoga_finance_sync_entry); Contabilidad never sees it.

/** The agenda calendars whose entries are classes (accents / case ignored). */
export const STUDIO_CALENDARS = ["studio hwc", "private class"];
const norm = (s: string | null | undefined) =>
  (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/\s+/g, " ").toLowerCase();
export const isStudioCalendarName = (name: string | null | undefined) => STUDIO_CALENDARS.includes(norm(name));

/** The window's class fields, as typed (text), saved as numbers. */
export interface StudioClassForm {
  client_name: string;
  client_email: string;
  client_phone: string;
  charge_amount: string;
  yf_client_type: string;
  yf_class: string;
  yf_teacher: string;
  yf_pax: string;
  yf_payment_status: string;
  yf_payment_method: string;
  yf_teacher_pct: string;
  yf_concierge: string;
  yf_concierge_pct: string;
  yf_taxi: string;
  /** Precio local (−35%) / Precio Nacional (−25%): Price paid already has it. */
  local_price?: boolean;
  national_price?: boolean;
  /** Not shown here; kept at the same price in case the calendar is changed back. */
  extra_treatments?: ExtraTreatment[];
}

export const DEFAULT_STUDIO_CLIENT_TYPE = "Private class";
export const DEFAULT_TEACHER_PCT = 50;

export const STUDIO_PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "paypal", label: "PayPal" },
  { value: "card", label: "Card (in person)" },
  { value: "transfer", label: "Bank transfer" },
  { value: "sinpe", label: "SINPE" },
  { value: "gift_card", label: "Gift card" },
  { value: "offering", label: "Package / offering redemption" },
  { value: "complimentary", label: "Complimentary" },
  { value: "other", label: "Other" },
];

/** A typed number: "" → null, a bad value → undefined (to show an error). */
export function studioNumber(s: string, { int = false, max }: { int?: boolean; max?: number } = {}): number | null | undefined {
  const t = String(s ?? "").replace(/[$,%\s]/g, "");
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < 0 || (int && !Number.isInteger(n)) || (max != null && n > max)) return undefined;
  return n;
}

/** The columns the entry saves (null when empty), or the name of the bad field. */
export function studioColumns(f: StudioClassForm): { columns: Record<string, string | number | null> } | { bad: string } {
  const pax = studioNumber(f.yf_pax, { int: true });
  if (pax === undefined) return { bad: "# PAX" };
  const pct = studioNumber(f.yf_teacher_pct, { max: 200 });
  if (pct === undefined) return { bad: "% teacher" };
  const cpct = studioNumber(f.yf_concierge_pct, { max: 100 });
  if (cpct === undefined) return { bad: "% comisión" };
  const taxi = studioNumber(f.yf_taxi);
  if (taxi === undefined) return { bad: "Taxi" };
  const status = ["paid", "pending", "waived"].includes(f.yf_payment_status) ? f.yf_payment_status : "paid";
  return {
    columns: {
      client_phone: f.client_phone.trim() || null,
      yf_client_type: f.yf_client_type.trim() || null,
      yf_class: f.yf_class.trim() || null,
      yf_teacher: f.yf_teacher.trim() || null,
      yf_pax: pax,
      yf_payment_status: status,
      yf_payment_method: f.yf_payment_method.trim() || null,
      yf_teacher_pct: pct,
      yf_concierge: f.yf_concierge.trim() || null,
      yf_concierge_pct: f.yf_concierge.trim() ? cpct : null,
      yf_taxi: taxi,
    },
  };
}

/** What choosing a Tipo de cliente fills (drop-ins, free…); a private class keeps its price. */
export function studioTypeDefaults(label: string) {
  const d = attendeeDefaults(label);
  return d && d.payment_method !== "offering" ? d : null;
}

export type YogaPick = { kind: string; label: string; default_pct: number | null };
type Pick = YogaPick;

/** The Yoga Finance lists for the dropdowns (names only, staff can read them). */
export function useYogaPickLists(enabled: boolean) {
  const [lists, setLists] = useState<Pick[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    (supabase as any).rpc("yoga_finance_pick_lists").then(({ data }: { data: Pick[] | null }) => {
      if (live) setLists(data ?? []);
    });
    return () => { live = false; };
  }, [enabled]);
  return lists;
}

/** Under Payment method: which Yoga Finance column the money goes to. */
export function StudioColumnHint({ method, status, price }: { method: string; status: string; price: number }) {
  const col = yogaColumnOf(method, status, price);
  const text =
    col === "PayPal" ? "Yoga Finance: va a la columna PayPal $"
    : col === "Drop In" ? "Yoga Finance: va a la columna Drop In $"
    : col === "pending" ? "Yoga Finance: no suma hasta que el pago esté en Paid"
    : "Yoga Finance: $0 (sin dinero)";
  return <p className={cn("text-[11px]", col === "pending" ? "text-amber-700" : "text-muted-foreground")}>{text}</p>;
}

const SELECT = "w-full h-9 rounded-md border border-input bg-background px-3 text-sm";

export function StudioClassFields({ values, onChange, enabled = true }: {
  values: StudioClassForm;
  onChange: (patch: Partial<StudioClassForm>) => void;
  enabled?: boolean;
}) {
  const lists = useYogaPickLists(enabled);
  const of = (kind: string) => lists.filter((l) => l.kind === kind);
  // Pay rows are written by the sync, never picked for a person.
  const types = of("client_type").filter((l) => !["pago de clase", "no show"].includes(norm(l.label)));
  const typeValue = values.yf_client_type || DEFAULT_STUDIO_CLIENT_TYPE;
  const typeKnown = types.some((t) => norm(t.label) === norm(typeValue));
  const price = Number(String(values.charge_amount).replace(/[$,\s]/g, "")) || 0;
  const methodKnown = !values.yf_payment_method || STUDIO_PAYMENT_METHODS.some((m) => m.value === values.yf_payment_method);

  // Precio local / Nacional: the same as for treatments (one at a time).
  const kind = priceKindOf(values);
  const priceKindPatch = (to: PriceKind): Partial<StudioClassForm> => ({
    local_price: to === "local",
    national_price: to === "national",
    charge_amount: priceKindAmount(values.charge_amount, kind, to),
    ...(values.extra_treatments?.length
      ? { extra_treatments: values.extra_treatments.map((x) => ({ ...x, amount: priceKindAmount(x.amount, kind, to) })) }
      : {}),
  });

  const pickType = (label: string) => {
    const d = studioTypeDefaults(label);
    onChange({
      yf_client_type: label,
      // A type with its own price (drop-in, free…): a discount ticked before no longer applies.
      ...(d && kind !== "normal" ? priceKindPatch("normal") : {}),
      ...(d ? { charge_amount: String(d.total_price), yf_payment_method: d.payment_method, yf_payment_status: d.payment_status } : {}),
    });
  };
  const pickConcierge = (name: string) => {
    const hit = of("concierge").find((c) => norm(c.label) === norm(name));
    onChange({
      yf_concierge: name,
      ...(hit?.default_pct != null && !values.yf_concierge_pct ? { yf_concierge_pct: String(Number(hit.default_pct)) } : {}),
    });
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Esta entrada es una clase: cuando empiece pasa sola a <strong>Yoga Finance</strong> (no a Contabilidad).
      </p>
      <SubHeading icon={UserRound}>Cliente</SubHeading>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Name</Label>
          <Input value={values.client_name} onChange={(e) => onChange({ client_name: e.target.value })} placeholder="ej. Donna" className="h-9" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Email</Label>
          <Input type="email" value={values.client_email} onChange={(e) => onChange({ client_email: e.target.value })} placeholder="cliente@correo.com" className="h-9" />
        </div>
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Tipo de cliente <span className="text-muted-foreground font-normal">· va a Yoga Finance</span></Label>
        <select aria-label="Tipo de cliente" className={SELECT} value={typeValue} onChange={(e) => pickType(e.target.value)}>
          {!typeKnown && <option value={typeValue}>{typeValue}</option>}
          {types.map((t) => <option key={t.label} value={t.label}>{t.label}</option>)}
        </select>
      </div>
      <div className="space-y-1">
        <Label className="text-xs">Phone</Label>
        <Input type="tel" value={values.client_phone} onChange={(e) => onChange({ client_phone: e.target.value })} placeholder="+506 …" className="h-9" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Price paid</Label>
          <Input inputMode="decimal" value={values.charge_amount} onChange={(e) => onChange({ charge_amount: e.target.value })} placeholder="0" className="h-9" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Payment status</Label>
          <select aria-label="Payment status" className={SELECT} value={values.yf_payment_status || "paid"} onChange={(e) => onChange({ yf_payment_status: e.target.value })}>
            <option value="paid">Paid</option>
            <option value="pending">Pending</option>
            <option value="waived">Waived / comp</option>
          </select>
        </div>
      </div>
      <PriceKindOptions kind={kind} onPick={(to) => onChange(priceKindPatch(to))} idPrefix="studio" forClass />
      <div className="space-y-1">
        <Label className="text-xs">Payment method</Label>
        <select aria-label="Payment method" className={SELECT} value={values.yf_payment_method} onChange={(e) => onChange({ yf_payment_method: e.target.value })}>
          <option value="">—</option>
          {!methodKnown && <option value={values.yf_payment_method}>{values.yf_payment_method}</option>}
          {STUDIO_PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
        <StudioColumnHint method={values.yf_payment_method} status={values.yf_payment_status || "paid"} price={price} />
      </div>

      <SubHeading icon={GraduationCap}>Clase y teacher (Yoga Finance)</SubHeading>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Clase</Label>
          <Input value={values.yf_class} onChange={(e) => onChange({ yf_class: e.target.value })} list="studio-yf-classes" placeholder="Del título si lo dejas vacío" className="h-9" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Teacher</Label>
          <Input value={values.yf_teacher} onChange={(e) => onChange({ yf_teacher: e.target.value })} list="studio-yf-teachers" placeholder="Del título si lo dejas vacío" className="h-9" />
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="space-y-1">
          <Label className="text-xs"># PAX</Label>
          <Input inputMode="numeric" value={values.yf_pax} onChange={(e) => onChange({ yf_pax: e.target.value })} placeholder="1" className="h-9" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">% teacher</Label>
          <Input inputMode="decimal" value={values.yf_teacher_pct} onChange={(e) => onChange({ yf_teacher_pct: e.target.value })} placeholder={String(DEFAULT_TEACHER_PCT)} className="h-9" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">Taxi ($)</Label>
          <Input inputMode="decimal" value={values.yf_taxi} onChange={(e) => onChange({ yf_taxi: e.target.value })} placeholder="0" className="h-9" />
        </div>
      </div>
      <div className="grid grid-cols-[2fr_1fr] gap-2">
        <div className="space-y-1">
          <Label className="text-xs">Comisión (quién refirió)</Label>
          <Input value={values.yf_concierge} onChange={(e) => pickConcierge(e.target.value)} list="studio-yf-concierges" placeholder="ej. RECEPCION HWC" className="h-9" />
        </div>
        <div className="space-y-1">
          <Label className="text-xs">% comisión</Label>
          <Input inputMode="decimal" value={values.yf_concierge_pct} onChange={(e) => onChange({ yf_concierge_pct: e.target.value })} placeholder="0" className="h-9" disabled={!values.yf_concierge.trim()} />
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        Vacíos: la clase y la teacher salen del título ("Eve: Gyrotonic"), 1 persona y {DEFAULT_TEACHER_PCT}% para la teacher.
        {kind === "normal"
          ? "Las comisiones se calculan después del IVA 13%, como las privadas del calendario de Clases."
          : "Las comisiones se calculan sobre el Price paid completo (ese precio ya no lleva IVA)."}
      </p>
      <datalist id="studio-yf-classes">{of("class").map((l) => <option key={l.label} value={l.label} />)}</datalist>
      <datalist id="studio-yf-teachers">{of("instructor").map((l) => <option key={l.label} value={l.label} />)}</datalist>
      <datalist id="studio-yf-concierges">{of("concierge").map((l) => <option key={l.label} value={l.label} />)}</datalist>
    </div>
  );
}

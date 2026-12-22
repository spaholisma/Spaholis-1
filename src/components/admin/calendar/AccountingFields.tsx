import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Info, Plus, X } from "lucide-react";

// Agenda → Contabilidad. The database turns an entry (or a website booking)
// into a row of Contabilidad once it has Cliente, Tratamiento, Cobrar (Price
// on bookings) and Terapeuta — see accounting_sync_source. These are the
// pieces both forms share: the dropdowns (from Contabilidad's lists) and the
// Terapeuta / where / "No Planilla" (On Call / Out Call) fields.

export interface AccountingSuggestions {
  treatment: string[];
  therapist: string[];
  location: string[];
  hotel: string[];
  client: string[];
  /** Website service id → its name in Contabilidad. */
  service_map: Record<string, string>;
}

export const EMPTY_SUGGESTIONS: AccountingSuggestions = {
  treatment: [], therapist: [], location: [], hotel: [], client: [], service_map: {},
};

let cache: Promise<AccountingSuggestions> | null = null;

/** Loaded once per page; a failed load is retried next time. */
export function loadAccountingSuggestions(): Promise<AccountingSuggestions> {
  if (!cache) {
    cache = Promise.resolve(supabase.rpc("accounting_suggestions" as any)).then(({ data, error }: any) => {
      if (error || !data) { cache = null; return EMPTY_SUGGESTIONS; }
      return { ...EMPTY_SUGGESTIONS, ...(data as Partial<AccountingSuggestions>) } as AccountingSuggestions;
    });
  }
  return cache;
}

/** Forget the loaded lists (after Listas changed). */
export function resetAccountingSuggestions() { cache = null; }

export function useAccountingSuggestions(enabled: boolean): AccountingSuggestions {
  const [s, setS] = useState<AccountingSuggestions>(EMPTY_SUGGESTIONS);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    loadAccountingSuggestions().then((v) => { if (alive) setS(v); });
    return () => { alive = false; };
  }, [enabled]);
  return s;
}

/** Several option lists in one, without repeats (case ignored), first spelling wins. */
export function mergeOptions(...lists: (string[] | undefined)[]): string[] {
  const seen = new Map<string, string>();
  for (const l of lists) for (const v of l ?? []) {
    const t = (v ?? "").trim();
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return Array.from(seen.values());
}

/** What is still missing for the entry to pass to Contabilidad (empty = it passes). */
export function accountingMissing(d: {
  client: string | null | undefined;
  treatment: string | null | undefined;
  cost: number | null | undefined;
  therapist: string | null | undefined;
}, costLabel = "Cobrar"): string[] {
  const out: string[] = [];
  if (!(d.client ?? "").trim()) out.push("Cliente");
  if (!(d.treatment ?? "").trim()) out.push("Tratamiento");
  if (d.cost == null || !Number.isFinite(Number(d.cost))) out.push(costLabel);
  if (!(d.therapist ?? "").trim()) out.push("Terapeuta");
  return out;
}

/** What goes to Contabilidad as Costo: every price of the agenda has IVA in it (13%). */
export const netOfIva = (amount: number): number => Math.round((amount / 1.13) * 100) / 100;

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type CallType = "" | "on" | "out";

export interface AccountingFieldValues {
  therapist: string;
  therapist2: string;
  /** Where the treatment is: 'on' = en el Spa (HWC), 'out' = afuera (call_place). */
  call_type: CallType | string;
  call_place: string;
  /** Called outside hours (On call 40% at the Spa / Out call 45% outside). */
  therapist_called: boolean;
  therapist2_called: boolean;
}

// The therapist's % in Contabilidad (see acc_call_pct in the database).
export const ON_CALL_PCT = 40;
export const OUT_CALL_PCT = 45;

/**
 * What the "On Call / Out Call" menu shows. N/A (the usual case) = nobody was
 * called outside hours; On / Out Call = someone was, at the Spa / outside.
 * (call_type itself only says WHERE — it gives Contabilidad its Lugar.)
 */
export type CallChoice = "na" | "on" | "out";
export function callChoice(v: { call_type: string; therapist2: string; therapist_called: boolean; therapist2_called: boolean }): CallChoice {
  const called = v.therapist_called || (!!v.therapist2.trim() && v.therapist2_called);
  return called ? (v.call_type === "out" ? "out" : "on") : "na";
}

/** "On call · 40%" / "Out call · 45%" when called outside hours, else null (normal hours). */
export function callPayLabel(called: boolean, callType: string): string | null {
  if (!called) return null;
  return callType === "out" ? `Out Call · ${OUT_CALL_PCT}%` : `On Call · ${ON_CALL_PCT}%`;
}

/**
 * "No Planilla" (called outside her hours) for one therapist, and what it means:
 * On call (at the Spa) 40% · Out call (outside) 45% · or her normal %.
 */
export function CalledToggle({ id, name, called, callType, onChange }: {
  id: string; name: string; called: boolean; callType: string; onChange: (v: boolean) => void;
}) {
  const pay = callPayLabel(called, callType);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <label htmlFor={id} className="flex items-center gap-1.5 text-xs cursor-pointer select-none">
        <input id={id} type="checkbox" checked={called} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5 accent-primary" />
        {name.trim() ? <>Se llamó a {name.trim()} · No Planilla</> : <>Se llamó · No Planilla</>}
      </label>
      {pay ? (
        <span className="rounded-full border border-emerald-600/30 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">{pay}</span>
      ) : (
        <span className="text-[11px] text-muted-foreground">En Planilla (su % de siempre)</span>
      )}
    </div>
  );
}

/**
 * Terapeuta, 2º terapeuta (couples), On / Out call and its place — plus a
 * line saying whether this goes to Contabilidad by itself.
 */
export function AccountingFields({
  values, onChange, suggestions, idPrefix, missing, offsitePlace, naWhere, dense, hideTherapists, passNote, part, localPrice, nationalPrice, totals, chargeLabel = "Cobrar",
}: {
  values: AccountingFieldValues;
  onChange: (key: keyof AccountingFieldValues, value: string | boolean) => void;
  suggestions: AccountingSuggestions;
  idPrefix: string;
  missing: string[];
  /** The entry's off-site place, offered when Out call is picked. */
  offsitePlace?: string;
  /** Where the room / location says the treatment is: N/A puts this back. */
  naWhere?: CallType;
  dense?: boolean;
  /** The agenda shows Terapeuta / 2º terapeuta with their treatments instead. */
  hideTherapists?: boolean;
  /** Said after "Pasa sola a Contabilidad" (e.g. how many rows). */
  passNote?: string;
  /** Only the "where" fields, or only the Contabilidad line (default: all). */
  part?: "where" | "note";
  /** Precio local / Nacional: the row of Contabilidad says so (the IVA comes out as always). */
  localPrice?: boolean;
  nationalPrice?: boolean;
  /** What is charged (with IVA) and the Costo it becomes, to show the real figures. */
  totals?: { charged: number; cost: number };
  /** The name of the charge on this form ("Cobrar", or "Price" on bookings). */
  chargeLabel?: string;
}) {
  const h = dense ? "h-9 text-sm" : "h-9";
  const sp = dense ? "space-y-1.5" : "space-y-1";
  const note = missing.length === 0 ? (
    <div className="flex items-start gap-1.5 text-[11px] leading-relaxed text-emerald-700 dark:text-emerald-400">
      <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 shrink-0" />
      <div className="space-y-0.5">
        <p><strong>Se guarda sola en Contabilidad</strong>{passNote ?? (values.therapist2.trim() ? " (2 filas, el monto dividido entre 2)" : "")}, sin el IVA.</p>
        {totals && (
          <p>{chargeLabel} con IVA <strong>{money(totals.charged)}</strong> → Costo sin IVA <strong>{money(totals.cost)}</strong></p>
        )}
        {(localPrice || nationalPrice) && <p>Queda marcada como <strong>{localPrice ? "Local" : "Nacional"}</strong>.</p>}
        <p>Si cambias algo aquí, también cambia allá.</p>
      </div>
    </div>
  ) : (
    <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
      <Info className="h-3.5 w-3.5 mt-px shrink-0" />
      <span>Para pasar sola a Contabilidad falta: {missing.join(", ")}.</span>
    </p>
  );
  if (part === "note") return note;
  return (
    <>
      <div className="grid grid-cols-2 gap-2 items-end">
        {!hideTherapists && (<>
        <div className={sp}>
          <Label className="text-xs">Terapeuta</Label>
          <Input value={values.therapist} onChange={(e) => onChange("therapist", e.target.value)} placeholder="ej. Jenny" list={`${idPrefix}-therapists`} className={h} />
        </div>
        <div className={sp}>
          <Label className="text-xs">2º terapeuta <span className="text-muted-foreground">(parejas)</span></Label>
          <Input value={values.therapist2} onChange={(e) => onChange("therapist2", e.target.value)} placeholder="solo si son 2" list={`${idPrefix}-therapists`} className={h} />
        </div>
        </>)}
        {!hideTherapists && values.therapist.trim() && callChoice(values) !== "na" && (
          <div className="col-span-2 space-y-1.5">
            <CalledToggle id={`${idPrefix}-called1`} name={values.therapist} called={values.therapist_called} callType={values.call_type} onChange={(v) => onChange("therapist_called", v)} />
            {values.therapist2.trim() && (
              <CalledToggle id={`${idPrefix}-called2`} name={values.therapist2} called={values.therapist2_called} callType={values.call_type} onChange={(v) => onChange("therapist2_called", v)} />
            )}
          </div>
        )}
        {/* Full width: the choices are long, and on a phone half a row cut them. */}
        <div className={`${sp} col-span-2`}>
          <Label className="text-xs" htmlFor={`${idPrefix}-where`}>On Call / Out Call <span className="font-normal text-muted-foreground">— ¿No Planilla?</span></Label>
          <select
            id={`${idPrefix}-where`}
            value={callChoice(values)}
            onChange={(e) => {
              const v = e.target.value as CallChoice;
              if (v === "na") {
                // Nobody called: each therapist with her usual %; the place
                // goes back to what the room / location says.
                onChange("therapist_called", false);
                onChange("therapist2_called", false);
                if (naWhere !== undefined && values.call_type !== naWhere) onChange("call_type", naWhere);
                return;
              }
              onChange("call_type", v);
              onChange("therapist_called", true);
              onChange("therapist2_called", !!values.therapist2.trim());
              if (v === "out" && !values.call_place.trim() && offsitePlace?.trim()) onChange("call_place", offsitePlace.trim());
            }}
            className="h-9 w-full rounded-md border border-border bg-background px-3 text-sm"
          >
            <option value="na">N/A · Terapeutas en Planilla</option>
            <option value="on">On Call · No Planilla, en el Spa</option>
            <option value="out">Out Call · No Planilla, afuera</option>
          </select>
        </div>
        {values.call_type === "out" && (
          <div className={`${sp} col-span-2`}>
            <Label className="text-xs">Lugar</Label>
            <Input value={values.call_place} onChange={(e) => onChange("call_place", e.target.value)} placeholder="ej. Casa Fantastica" list={`${idPrefix}-locations`} className={h} />
          </div>
        )}
      </div>
      <p className="rounded-md bg-muted/50 px-2.5 py-2 text-[11px] leading-relaxed text-muted-foreground">
        <strong className="text-foreground">N/A</strong> = lo normal: terapeutas en Planilla, cada uno con su % de siempre.{" "}
        <strong className="text-foreground">On Call</strong> = No Planilla: se llamó al terapeuta y hace el tratamiento aquí en el Spa (<strong className="text-foreground">{ON_CALL_PCT}%</strong>).{" "}
        <strong className="text-foreground">Out Call</strong> = No Planilla: se llamó al terapeuta y el tratamiento es fuera del Spa (<strong className="text-foreground">{OUT_CALL_PCT}%</strong>).{" "}
        On Call y Out Call <strong className="text-foreground">no suman puntos</strong> al terapeuta que se llamó.{" "}
        Si son 2 terapeutas y solo se llamó a uno, desmarca al otro.
      </p>
      <datalist id={`${idPrefix}-therapists`}>{suggestions.therapist.map((v) => <option key={v} value={v} />)}</datalist>
      <datalist id={`${idPrefix}-locations`}>{suggestions.location.map((v) => <option key={v} value={v} />)}</datalist>
      {part !== "where" && note}
    </>
  );
}

// ── Several treatments per therapist (agenda entries) ───────────────────────
// The Terapeuta's 1st treatment is the entry's Tratamiento + Cobrar. Her 2nd–4th
// and the 2º terapeuta's own (up to 4) live in extra_treatments, each with a
// fixed slot so its row in Contabilidad stays the same one:
//   t = 1 → slots 2–4, t = 2 → slots 5–8 (see accounting_sync_source).

export const MAX_TREATMENTS_PER_THERAPIST = 4;

// ── Precio local / Precio Nacional ───────────────────────────────────────────
// Precio local (locales de Quepos) takes 35% off every Cobrar of the entry
// (232 → 150.80); Precio Nacional (costarricenses que no son de Quepos) takes
// 25% off (232 → 174). Only one at a time; unticking puts the prices back.
// The new Cobrar still has IVA in it: Contabilidad takes it out (÷ 1.13), as with
// any other price (see accounting_sync_source).

export const LOCAL_DISCOUNT_PCT = 35;
export const NATIONAL_DISCOUNT_PCT = 25;

export type PriceKind = "normal" | "local" | "national";

const PRICE_KEEP: Record<PriceKind, number> = {
  normal: 1,
  local: 1 - LOCAL_DISCOUNT_PCT / 100,
  national: 1 - NATIONAL_DISCOUNT_PCT / 100,
};

export function priceKindOf(v: { local_price?: boolean | null; national_price?: boolean | null }): PriceKind {
  return v.local_price ? "local" : v.national_price ? "national" : "normal";
}

/** One Cobrar moved from one price to another (e.g. normal → local). Text that isn't an amount stays as it is. */
export function priceKindAmount(text: string, from: PriceKind, to: PriceKind): string {
  if (from === to) return text;
  const t = String(text ?? "").replace(/[$\s,]/g, "");
  if (!/^\d+(\.\d+)?$/.test(t)) return text;
  const v = (Number(t) / PRICE_KEEP[from]) * PRICE_KEEP[to];
  return String(Math.round(v * 100) / 100);
}

/** One Cobrar with the local price on (−35%) or back off. Text that isn't an amount stays as it is. */
export function localPriceAmount(text: string, on: boolean): string {
  return on ? priceKindAmount(text, "normal", "local") : priceKindAmount(text, "local", "normal");
}

/** One Cobrar with the national price on (−25%) or back off. */
export function nationalPriceAmount(text: string, on: boolean): string {
  return on ? priceKindAmount(text, "normal", "national") : priceKindAmount(text, "national", "normal");
}

/**
 * The two checkboxes (only one at a time): treatments and the classes of
 * STUDIO HWC / Private Class. The caller moves its own amounts on onPick.
 */
export function PriceKindOptions({ kind, onPick, idPrefix, forClass = false, className }: {
  kind: PriceKind;
  onPick: (to: PriceKind) => void;
  idPrefix: string;
  /** A class: Price paid + Yoga Finance instead of Cobrar + Contabilidad. */
  forClass?: boolean;
  className?: string;
}) {
  const option = (k: "local" | "national", title: string, pct: number, who: string) => (
    <label htmlFor={`${idPrefix}-${k}`} className="flex items-start gap-2 text-sm font-medium cursor-pointer select-none">
      <input
        id={`${idPrefix}-${k}`}
        type="checkbox"
        checked={kind === k}
        onChange={(e) => onPick(e.target.checked ? k : "normal")}
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
      />
      <span>
        {title} <span className="font-normal text-muted-foreground">(−{pct}%)</span>
        <span className="block text-[11px] font-normal text-muted-foreground">{who}</span>
      </span>
    </label>
  );
  const pct = kind === "local" ? LOCAL_DISCOUNT_PCT : NATIONAL_DISCOUNT_PCT;
  const label = kind === "local" ? "Local" : "Nacional";
  return (
    <div className={`space-y-2 ${className ?? ""}`}>
      {option("local", "Precio local", LOCAL_DISCOUNT_PCT, "Locales de Quepos (cédula que empieza con 6)")}
      {option("national", "Precio Nacional", NATIONAL_DISCOUNT_PCT, "Costarricenses que no son de Quepos")}
      {kind !== "normal" && (
        <p className="text-[11px] text-muted-foreground">
          {forClass
            ? <>El Price paid ya tiene el −{pct}%. En Yoga Finance pasa tal cual (sin quitar IVA para las comisiones) y en Notas queda «Precio {label.toLowerCase()}». Si lo desmarcas, vuelve el precio normal.</>
            : <>Cada Cobrar ya tiene el −{pct}% y sigue con IVA. Si lo desmarcas, vuelven los precios normales.</>}
        </p>
      )}
    </div>
  );
}

export interface ExtraTreatment {
  slot: number;
  t: 1 | 2;
  treatment: string;
  /** As typed (the form); a number once saved. */
  amount: string;
}

// A type (not an interface) so it fits the database's Json.
export type ExtraTreatmentSaved = {
  slot: number;
  t: 1 | 2;
  treatment: string | null;
  amount: number | null;
};

const SLOT_RANGE: Record<1 | 2, [number, number]> = { 1: [2, 4], 2: [5, 8] };

/** The first free slot for one more treatment of this therapist (null = already 4). */
export function nextExtraSlot(extras: ExtraTreatment[], t: 1 | 2): number | null {
  const [lo, hi] = SLOT_RANGE[t];
  const used = new Set(extras.filter((x) => x.t === t).map((x) => x.slot));
  for (let s = lo; s <= hi; s++) if (!used.has(s)) return s;
  return null;
}

/** Saved list → the form's (amounts as text), bad items dropped. */
export function extrasToForm(raw: unknown): ExtraTreatment[] {
  if (!Array.isArray(raw)) return [];
  const out: ExtraTreatment[] = [];
  for (const x of raw as any[]) {
    const t = x?.t === 1 || x?.t === 2 ? x.t : null;
    const slot = Number(x?.slot);
    if (!t || !Number.isInteger(slot) || slot < SLOT_RANGE[t as 1 | 2][0] || slot > SLOT_RANGE[t as 1 | 2][1]) continue;
    if (out.some((o) => o.slot === slot)) continue;
    out.push({ slot, t, treatment: typeof x.treatment === "string" ? x.treatment : "", amount: x.amount != null && x.amount !== "" ? String(Number(x.amount)) : "" });
  }
  return out.sort((a, b) => a.slot - b.slot);
}

/**
 * The form's list → what is saved. Empty lines go; the 2º terapeuta's go when
 * there is no 2º terapeuta. `parse` is the Cobrar parser (undefined = not a
 * number) — the first bad amount is returned as an error instead.
 */
export function extrasToSave(
  extras: ExtraTreatment[],
  hasTherapist2: boolean,
  parse: (s: string) => number | null | undefined,
): { items: ExtraTreatmentSaved[]; badSlot: number | null } {
  const items: ExtraTreatmentSaved[] = [];
  for (const x of extras) {
    if (x.t === 2 && !hasTherapist2) continue;
    const treatment = x.treatment.replace(/\s+/g, " ").trim();
    const amount = parse(x.amount);
    if (amount === undefined) return { items: [], badSlot: x.slot };
    if (!treatment && amount == null) continue;
    items.push({ slot: x.slot, t: x.t, treatment: treatment || null, amount });
  }
  return { items, badSlot: null };
}

/** How many rows of Contabilidad the entry gives, their totals, and what is missing (mirrors the database). */
export function entryAccountingRows(d: {
  client: string; therapist: string; therapist2: string;
  treatment: string; cost: number | null | undefined;
  extras: ExtraTreatment[]; parse: (s: string) => number | null | undefined;
}): { rows: number; missing: string[]; charged: number; cost: number } {
  const missing: string[] = [];
  if (!d.client.trim()) missing.push("Cliente");
  if (!d.therapist.trim()) missing.push("Terapeuta");
  const t2 = !!d.therapist2.trim();
  const ok = (tr: string, am: number | null | undefined) => !!tr.trim() && am != null && Number.isFinite(am) && am >= 0;
  const extraOk = d.extras.filter((x) => (x.t === 1 || t2) && ok(x.treatment, d.parse(x.amount)));
  const firstOk = ok(d.treatment, d.cost);
  const t2Own = t2 && d.extras.some((x) => x.t === 2);
  let rows = extraOk.length + (firstOk ? (t2 && !t2Own ? 2 : 1) : 0);
  if (rows === 0) {
    if (!d.treatment.trim()) missing.push("Tratamiento");
    if (d.cost == null) missing.push("Cobrar");
  }
  if (missing.length) rows = 0;
  const amounts = missing.length ? [] : [...(firstOk ? [Number(d.cost)] : []), ...extraOk.map((x) => Number(d.parse(x.amount)))];
  const total = (list: number[]) => Math.round(list.reduce((a, b) => a + b, 0) * 100) / 100;
  return { rows, missing, charged: total(amounts), cost: total(amounts.map(netOfIva)) };
}

/**
 * Terapeuta + her treatments (Tratamiento · Cobrar, up to 4), then the
 * 2º terapeuta and his own (or the 1st one shared, split in half).
 */
export function TherapistTreatments({
  therapist, therapist2, treatment, charge, extras, onChange, treatmentList, therapistList, idPrefix,
  therapistCalled, therapist2Called, callType, localPrice = false, nationalPrice = false,
}: {
  therapist: string; therapist2: string; treatment: string; charge: string;
  extras: ExtraTreatment[];
  /** Called outside hours, each therapist; callType = where the treatment is. */
  therapistCalled: boolean; therapist2Called: boolean; callType: string;
  /** Precio local (−35% on every Cobrar). */
  localPrice?: boolean;
  /** Precio Nacional (−25% on every Cobrar). */
  nationalPrice?: boolean;
  onChange: (patch: Partial<{
    therapist: string; therapist2: string; treatment_label: string; charge_amount: string;
    extra_treatments: ExtraTreatment[]; therapist_called: boolean; therapist2_called: boolean;
    local_price: boolean; national_price: boolean;
  }>) => void;
  /** datalist ids */
  treatmentList: string; therapistList: string; idPrefix: string;
}) {
  const setExtra = (slot: number, patch: Partial<ExtraTreatment>) =>
    onChange({ extra_treatments: extras.map((x) => (x.slot === slot ? { ...x, ...patch } : x)) });
  const removeExtra = (slot: number) => onChange({ extra_treatments: extras.filter((x) => x.slot !== slot) });
  const addExtra = (t: 1 | 2) => {
    const slot = nextExtraSlot(extras, t);
    if (slot != null) onChange({ extra_treatments: [...extras, { slot, t, treatment: "", amount: "" }].sort((a, b) => a.slot - b.slot) });
  };

  const line = (
    key: string, n: number, tr: string, am: string,
    setTr: (v: string) => void, setAm: (v: string) => void, onRemove?: () => void,
  ) => (
    <div key={key} className="grid grid-cols-[minmax(0,1fr)_7.25rem_2rem] gap-2 items-end">
      <div className="space-y-1">
        <Label className="text-xs">{n === 1 ? "Tratamiento y minutos" : `Tratamiento ${n}`}</Label>
        <Input value={tr} onChange={(e) => setTr(e.target.value)} placeholder={n === 1 ? "ej. HS Couple Massage 90 mins" : "ej. Pure Bliss 60 min"} list={treatmentList} className="h-9" />
      </div>
      <div className="space-y-1">
        <Label className="whitespace-nowrap text-xs">Cobrar con IVA ($)</Label>
        <Input value={am} onChange={(e) => setAm(e.target.value)} placeholder="ej. 262" inputMode="decimal" className="h-9" />
      </div>
      {onRemove ? (
        <Button type="button" variant="ghost" size="icon" className="h-9 w-8 text-muted-foreground hover:text-destructive" onClick={onRemove} aria-label={`Quitar tratamiento ${n}`}>
          <X className="h-4 w-4" />
        </Button>
      ) : <div />}
    </div>
  );

  const mine = extras.filter((x) => x.t === 1);
  const his = extras.filter((x) => x.t === 2);
  const t2 = therapist2.trim();

  // Precio local / Nacional: only one at a time. Switching moves every Cobrar
  // from the current price to the new one (232 → 150.80 → 174 → 232).
  const kind: PriceKind = localPrice ? "local" : nationalPrice ? "national" : "normal";
  const setKind = (to: PriceKind) => onChange({
    local_price: to === "local",
    national_price: to === "national",
    charge_amount: priceKindAmount(charge, kind, to),
    extra_treatments: extras.map((x) => ({ ...x, amount: priceKindAmount(x.amount, kind, to) })),
  });

  return (
    <div className="space-y-3 rounded-lg border border-border/70 bg-background/40 p-3">
      <div className="space-y-2">
        <div className="space-y-1">
          <Label className="text-xs" htmlFor={`${idPrefix}-t1`}>Terapeuta</Label>
          <Input id={`${idPrefix}-t1`} value={therapist} onChange={(e) => onChange({ therapist: e.target.value })} placeholder="ej. Jenny" list={therapistList} className="h-9" />
        </div>
        {therapist.trim() && (therapistCalled || (!!therapist2.trim() && therapist2Called)) && (
          <CalledToggle id={`${idPrefix}-called1`} name={therapist} called={therapistCalled} callType={callType} onChange={(v) => onChange({ therapist_called: v })} />
        )}
        {line("first", 1, treatment, charge, (v) => onChange({ treatment_label: v }), (v) => onChange({ charge_amount: v }))}
        {mine.map((x, i) =>
          line(`s${x.slot}`, i + 2, x.treatment, x.amount, (v) => setExtra(x.slot, { treatment: v }), (v) => setExtra(x.slot, { amount: v }), () => removeExtra(x.slot)),
        )}
        {mine.length + 1 < MAX_TREATMENTS_PER_THERAPIST && (
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => addExtra(1)}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Agregar tratamiento ({mine.length + 1} de {MAX_TREATMENTS_PER_THERAPIST})
          </Button>
        )}
      </div>

      <div className="space-y-2 border-t border-border/60 pt-3">
        <div className="space-y-1">
          <Label className="text-xs" htmlFor={`${idPrefix}-t2`}>2º terapeuta <span className="text-muted-foreground">(parejas)</span></Label>
          <Input id={`${idPrefix}-t2`} value={therapist2} onChange={(e) => onChange({ therapist2: e.target.value })} placeholder="solo si son 2" list={therapistList} className="h-9" />
        </div>
        {t2 && (therapistCalled || therapist2Called) && (
          <CalledToggle id={`${idPrefix}-called2`} name={therapist2} called={therapist2Called} callType={callType} onChange={(v) => onChange({ therapist2_called: v })} />
        )}
        {t2 && his.map((x, i) =>
          line(`s${x.slot}`, i + 1, x.treatment, x.amount, (v) => setExtra(x.slot, { treatment: v }), (v) => setExtra(x.slot, { amount: v }), () => removeExtra(x.slot)),
        )}
        {t2 && his.length === 0 && (
          <p className="text-[11px] text-muted-foreground">Comparte el primer tratamiento: en Contabilidad el monto se divide entre los 2. Si hace otro, agrégalo aquí.</p>
        )}
        {t2 && his.length < MAX_TREATMENTS_PER_THERAPIST && (
          <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={() => addExtra(2)}>
            <Plus className="h-3.5 w-3.5 mr-1" /> Agregar tratamiento de {t2} ({his.length} de {MAX_TREATMENTS_PER_THERAPIST})
          </Button>
        )}
      </div>

      <PriceKindOptions kind={kind} onPick={setKind} idPrefix={idPrefix} className="border-t border-border/60 pt-3" />
    </div>
  );
}

import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { studioNumber, useYogaPickLists, type YogaPick } from "./StudioClassFields";

// "New Order" (a membership / pass sold at the front desk) → one sale row of
// Yoga Finance on the day it is created (yoga_finance_sync_offering): the
// price paid in PayPal $ or Drop In $, with its Tipo de cliente.

export const ORDER_PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "card", label: "Card (in person)" },
  { value: "paypal", label: "PayPal" },
  { value: "sinpe", label: "SINPE" },
  { value: "transfer", label: "Bank transfer" },
  { value: "other", label: "Other" },
];

export interface OrderSaleForm {
  clientType: string;
  price: string;
  method: string;
}

const norm = (s: string | null | undefined) =>
  (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().replace(/\s+/g, " ").toLowerCase();

/** The Tipos de cliente a sale can have: memberships and passes first, never the pay / no-show rows. */
export function orderClientTypes(lists: YogaPick[]): string[] {
  const all = lists
    .filter((l) => l.kind === "client_type" && !["pago de clase", "no show"].includes(norm(l.label)))
    .map((l) => l.label);
  const isSale = (l: string) => /member|pass/.test(norm(l));
  return [...all.filter(isSale), ...all.filter((l) => !isSale(l))];
}

/** The three sale fields checked, or what is missing. */
export function orderSaleArgs(f: OrderSaleForm):
  | { args: { _price_paid: number; _client_type: string; _payment_method: string } }
  | { error: string } {
  if (!f.clientType.trim()) return { error: "Elige el Tipo de cliente" };
  const price = studioNumber(f.price);
  if (price == null) return { error: "Price paid: escribe solo el número" };
  if (!f.method) return { error: "Elige el Payment method" };
  return { args: { _price_paid: price, _client_type: f.clientType.trim(), _payment_method: f.method } };
}

const SELECT = "flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm font-body";

export function OrderSaleFields({ values, onChange, enabled = true }: {
  values: OrderSaleForm;
  onChange: (patch: Partial<OrderSaleForm>) => void;
  enabled?: boolean;
}) {
  const types = orderClientTypes(useYogaPickLists(enabled));
  const known = !values.clientType || types.some((t) => norm(t) === norm(values.clientType));
  return (
    <div className="space-y-3 rounded-xl border border-border/60 p-3">
      <p className="text-xs text-muted-foreground font-body">
        La venta pasa sola a <strong>Yoga Finance</strong> el día de hoy.
      </p>
      <div className="space-y-1.5">
        <Label className="font-body text-sm font-medium">Tipo de cliente *</Label>
        <select aria-label="Tipo de cliente" className={SELECT} value={values.clientType} onChange={(e) => onChange({ clientType: e.target.value })}>
          <option value="">Select…</option>
          {!known && <option value={values.clientType}>{values.clientType}</option>}
          {types.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label className="font-body text-sm font-medium">Price paid *</Label>
          <Input inputMode="decimal" value={values.price} onChange={(e) => onChange({ price: e.target.value })} placeholder="0" />
        </div>
        <div className="space-y-1.5">
          <Label className="font-body text-sm font-medium">Payment method *</Label>
          <select aria-label="Payment method" className={SELECT} value={values.method} onChange={(e) => onChange({ method: e.target.value })}>
            <option value="">Select…</option>
            {ORDER_PAYMENT_METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
          </select>
        </div>
      </div>
      {values.method && (
        <p className="text-[11px] text-muted-foreground font-body">
          Yoga Finance: va a la columna {values.method === "paypal" ? "PayPal $" : "Drop In $"}
        </p>
      )}
    </div>
  );
}

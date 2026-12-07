import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ChevronLeft, ChevronRight, Users, Mail, XCircle, CheckCircle2, Plus, Pencil, Ban, RotateCcw, Trash2, Search, Loader2, CalendarOff } from "lucide-react";
import { ClassClosuresDialog } from "@/components/admin/ClassClosuresDialog";
import { useClassClosures } from "@/lib/classClosures";
import { MAX_REPEAT_SESSIONS, WEEKDAYS, planRepeat, repeatDates, weekdayOf } from "@/lib/classRepeat";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import {
  format, startOfMonth, endOfMonth, eachDayOfInterval, addMonths, subMonths,
  startOfWeek, endOfWeek, isSameMonth, isSameDay, parseISO,
  addWeeks, subWeeks, addDays, subDays,
} from "date-fns";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useOfferings } from "@/hooks/useOfferings";
import { AttendeeLabelPicker, type AttendeeLabel } from "@/components/admin/AttendeeLabelPicker";
import { SessionFinanceFields } from "@/components/admin/calendar/SessionFinanceFields";
import { OrderSaleFields, orderSaleArgs } from "@/components/admin/calendar/OrderSaleFields";
import { duplicateOrderWarning, ilikeExact, passAlreadyUsedMessage, passOwnerWarning, type PassOwner } from "@/lib/passOwnerCheck";
import { attendeeDefaults, yogaColumnOf } from "@/lib/yogaFinance";

interface ScheduledClass {
  id: string;
  class_id: string;
  start_time: string;
  end_time: string;
  spots_remaining: number;
  is_cancelled: boolean;
  /** Per-session teacher (overrides the class template's instructor when set). */
  instructor: string | null;
  /** Yoga Finance: what this session pays and whether it was a private class. */
  is_private?: boolean | null;
  private_teacher_pct?: number | null;
  concierge?: string | null;
  concierge_pct?: number | null;
  taxi_cost?: number | null;
  pay_override?: number | null;
  classes: {
    title: string;
    instructor: string | null;
    max_capacity: number;
    duration_minutes: number;
    location: string | null;
    price: number;
  } | null;
}

interface Attendee {
  id: string;
  user_id: string | null;
  guest_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  label_id: string | null;
  status: string;
  payment_status: string;
  payment_method: string | null;
  total_price: number | null;
  coupon_code: string | null;
  created_at: string;
  profile_name?: string | null;
  profile_email?: string | null;
}

interface ClassOption {
  id: string;
  title: string;
  duration_minutes: number;
  max_capacity: number;
}

type EditForm = {
  class_id: string;
  date: string;
  time: string;
  duration_minutes: number;
  capacity: number;
  instructor: string;
  location: string;
} & SessionFinance;

/** Yoga Finance details of a session (typed as text, saved as numbers). */
type SessionFinance = {
  is_private: boolean;
  private_teacher_pct: string;
  concierge: string;
  concierge_pct: string;
  taxi: string;
  pay_override: string;
};
const NO_FINANCE: SessionFinance = { is_private: false, private_teacher_pct: "50", concierge: "", concierge_pct: "", taxi: "", pay_override: "" };
const numOrNull = (s: string) => { const n = Number(String(s).replace(/[$,%s]/g, "")); return String(s).trim() === "" || !Number.isFinite(n) ? null : n; };
/** What a session saves for Yoga Finance (the rows of that class follow it). */
const financeColumns = (f: SessionFinance) => ({
  is_private: f.is_private,
  private_teacher_pct: f.is_private ? (numOrNull(f.private_teacher_pct) ?? 50) : null,
  concierge: f.is_private ? (f.concierge.trim() || null) : null,
  concierge_pct: f.is_private ? numOrNull(f.concierge_pct) : null,
  // class_schedule.taxi_cost is NOT NULL (default 0): an empty Taxi box saves 0.
  taxi_cost: numOrNull(f.taxi) ?? 0,
  pay_override: numOrNull(f.pay_override),
});

type AttendeeForm = {
  name: string;
  email: string;
  phone: string;
  total_price: number;
  payment_method: string;
  payment_status: string;
  coupon_code: string;
  /** The attendee's label = the Tipo de cliente in Yoga Finance. */
  label_id: string | null;
};

/** A previously-seen customer surfaced by the admin typeahead. */
type KnownContact = {
  name: string;
  email: string | null;
  phone: string | null;
  last_seen: string;
  membership: {
    id: string;
    code: string | null;
    name_snapshot: string;
    is_unlimited: boolean;
    credits_remaining: number | null;
    expires_at: string | null;
  } | null;
};

const PAYMENT_METHODS = [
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

const DEFAULT_LOCATION = "Holis Wellness Center";

/** Under Payment method: which Yoga Finance column this attendee's money goes to. */
function YogaColumnHint({ method, status, price }: { method: string; status: string; price: number }) {
  const col = yogaColumnOf(method, status, price);
  const text =
    col === "PayPal" ? "Yoga Finance: va a la columna PayPal $"
    : col === "Drop In" ? "Yoga Finance: va a la columna Drop In $"
    : col === "pending" ? "Yoga Finance: no suma hasta que el pago esté en Paid"
    : "Yoga Finance: $0 (cuenta como persona, sin dinero)";
  return <p className={cn("text-[11px]", col === "pending" ? "text-amber-700" : "text-muted-foreground")}>{text}</p>;
}

/** The teacher shown for a session: the per-session name if set, else the class template's. */
const teacherOf = (sc: ScheduledClass): string | null => {
  const s = sc.instructor?.trim();
  if (s) return s;
  const c = sc.classes?.instructor?.trim();
  return c || null;
};

// ── Hourly timeline (Week / Day views) ──
const TL_HOUR_START = 6;
const TL_HOUR_END = 21;
const TL_PX_PER_MIN = 1.0;
const TL_HEIGHT = (TL_HOUR_END - TL_HOUR_START) * 60 * TL_PX_PER_MIN;

/** Assign overlapping sessions to side-by-side lanes so they don't cover each other. */
function laneLayout(sessions: ScheduledClass[]): { byId: Record<string, number>; lanes: number } {
  const sorted = [...sessions].sort((a, b) => a.start_time.localeCompare(b.start_time));
  const laneEnd: number[] = [];
  const byId: Record<string, number> = {};
  for (const s of sorted) {
    const st = new Date(s.start_time).getTime();
    const et = new Date(s.end_time).getTime();
    let lane = laneEnd.findIndex((end) => end <= st);
    if (lane === -1) { lane = laneEnd.length; laneEnd.push(et); }
    else laneEnd[lane] = et;
    byId[s.id] = lane;
  }
  return { byId, lanes: Math.max(1, laneEnd.length) };
}

function ClassTimeline({
  days,
  sessions,
  onOpen,
  closedDays,
}: {
  days: Date[];
  sessions: ScheduledClass[];
  onOpen: (sc: ScheduledClass) => void;
  closedDays?: Set<string>;
}) {
  const hours = Array.from({ length: TL_HOUR_END - TL_HOUR_START }, (_, i) => TL_HOUR_START + i);
  return (
    <div className="border border-border rounded-xl overflow-x-auto bg-card">
      <div className="flex min-w-[640px]">
        {/* Hour gutter */}
        <div className="w-12 shrink-0 border-r border-border">
          <div className="h-9 border-b border-border" />
          <div className="relative" style={{ height: TL_HEIGHT }}>
            {hours.map((h) => (
              <span
                key={h}
                className="absolute left-1 text-[10px] text-muted-foreground -translate-y-1/2"
                style={{ top: (h - TL_HOUR_START) * 60 * TL_PX_PER_MIN }}
              >
                {format(new Date(2000, 0, 1, h), "h a")}
              </span>
            ))}
          </div>
        </div>
        {/* Day columns */}
        {days.map((day) => {
          const dayS = sessions.filter((s) => isSameDay(parseISO(s.start_time), day));
          const { byId, lanes } = laneLayout(dayS);
          const isToday = isSameDay(day, new Date());
          return (
            <div key={day.toISOString()} className="flex-1 min-w-[84px] border-r border-border last:border-r-0">
              <div className={cn("h-9 border-b border-border flex flex-col items-center justify-center", isToday && "bg-primary/10", closedDays?.has(format(day, "yyyy-MM-dd")) && "bg-destructive/10")}>
                <span className={cn("text-[10px] uppercase tracking-wide", closedDays?.has(format(day, "yyyy-MM-dd")) ? "text-destructive font-semibold" : "text-muted-foreground")}>
                  {closedDays?.has(format(day, "yyyy-MM-dd")) ? "Closed" : format(day, "EEE")}
                </span>
                <span className={cn("text-xs font-semibold leading-none", isToday && "text-primary")}>{format(day, "d")}</span>
              </div>
              <div className="relative" style={{ height: TL_HEIGHT }}>
                {hours.map((h) => (
                  <div
                    key={h}
                    className="absolute left-0 right-0 border-b border-border/40"
                    style={{ top: (h - TL_HOUR_START) * 60 * TL_PX_PER_MIN, height: 60 * TL_PX_PER_MIN }}
                  />
                ))}
                {dayS.map((sc) => {
                  const start = parseISO(sc.start_time);
                  const end = parseISO(sc.end_time);
                  const startMin = start.getHours() * 60 + start.getMinutes();
                  const durMin = Math.max(15, Math.round((end.getTime() - start.getTime()) / 60000));
                  const top = (startMin - TL_HOUR_START * 60) * TL_PX_PER_MIN;
                  const height = Math.max(durMin * TL_PX_PER_MIN, 26);
                  const lane = byId[sc.id] ?? 0;
                  const cap = sc.classes?.max_capacity ?? 0;
                  const booked = cap - sc.spots_remaining;
                  const teacher = teacherOf(sc);
                  return (
                    <button
                      key={sc.id}
                      onClick={() => onOpen(sc)}
                      title={`${sc.classes?.title ?? "Class"} · ${format(start, "HH:mm")}${teacher ? ` · ${teacher}` : ""}`}
                      className={cn(
                        "absolute rounded-md border-l-[3px] px-1.5 py-1 text-left overflow-hidden shadow-sm hover:shadow-md transition-shadow",
                        sc.is_cancelled
                          ? "bg-destructive/10 border-destructive/70 text-destructive"
                          : "bg-emerald-500/15 border-emerald-500 text-emerald-800 dark:text-emerald-300"
                      )}
                      style={{
                        top,
                        height,
                        left: `calc(${(lane / lanes) * 100}% + 2px)`,
                        width: `calc(${100 / lanes}% - 4px)`,
                        zIndex: 10,
                      }}
                    >
                      <div className={cn("text-[10px] font-semibold leading-tight truncate", sc.is_cancelled && "line-through")}>
                        {format(start, "HH:mm")} {sc.classes?.title ?? "Class"}
                      </div>
                      {height > 34 && (
                        <div className="text-[9px] opacity-80 truncate leading-tight">
                          {booked}/{cap}{teacher ? ` · ${teacher}` : ""}
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type ClassViewMode = "month" | "week" | "day";

export function AdminClassCalendarWithAttendees() {
  const [currentDate, setCurrentDate] = useState(new Date());
  const [viewMode, setViewMode] = useState<ClassViewMode>("week");
  // Days the studio is closed for classes (no bookings, no sessions).
  const { data: closures = [], refetch: refetchClosures } = useClassClosures();
  const closedDays = new Set(closures.map((c) => c.closed_date));
  const [closuresOpen, setClosuresOpen] = useState(false);
  const [scheduled, setScheduled] = useState<ScheduledClass[]>([]);
  const [selected, setSelected] = useState<ScheduledClass | null>(null);
  const [attendees, setAttendees] = useState<Attendee[]>([]);
  const [loadingAttendees, setLoadingAttendees] = useState(false);
  const [classOptions, setClassOptions] = useState<ClassOption[]>([]);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<EditForm>({ class_id: "", date: format(new Date(), "yyyy-MM-dd"), time: "09:00", duration_minutes: 60, capacity: 15, instructor: "", location: DEFAULT_LOCATION, ...NO_FINANCE });
  const [saving, setSaving] = useState(false);
  // A new session can repeat every week on chosen weekdays until a last date.
  const [repeat, setRepeat] = useState<{ on: boolean; days: number[]; until: string }>({ on: false, days: [], until: "" });
  // Cancelled sessions are hidden by default (they clutter the calendar); a
  // toggle reveals them. Nothing is deleted — is_cancelled is just filtered out.
  const [showCancelled, setShowCancelled] = useState(false);
  const [attendeeOpen, setAttendeeOpen] = useState(false);
  const [editingAttendeeId, setEditingAttendeeId] = useState<string | null>(null);
  const [attendeeForm, setAttendeeForm] = useState<AttendeeForm>({ name: "", email: "", phone: "", total_price: 0, payment_method: "cash", payment_status: "paid", coupon_code: "", label_id: null });
  const [addingAttendee, setAddingAttendee] = useState(false);
  // ---- Customizable colored labels for attendees ----
  const [labels, setLabels] = useState<AttendeeLabel[]>([]);
  const loadLabels = useCallback(async () => {
    const { data, error } = await supabase
      .from("attendee_labels")
      .select("id, name, color, sort_order")
      .order("sort_order")
      .order("created_at");
    if (!error) setLabels((data as AttendeeLabel[]) ?? []);
  }, []);
  useEffect(() => { loadLabels(); }, [loadLabels]);

  const assignLabel = async (attendeeId: string, labelId: string | null) => {
    const { error } = await supabase.from("class_bookings").update({ label_id: labelId }).eq("id", attendeeId);
    if (error) { toast.error(error.message); return; }
    setAttendees((prev) => prev.map((a) => (a.id === attendeeId ? { ...a, label_id: labelId } : a)));
  };

  // ---- Contact recall: typeahead over everyone we've ever recorded ----
  const [contactMatches, setContactMatches] = useState<KnownContact[]>([]);
  const [showContactList, setShowContactList] = useState(false);
  // The customer's existing pass, pulled by the typeahead and applied on submit
  // (booking through it deducts a credit server-side).
  const [linkedPass, setLinkedPass] = useState<KnownContact["membership"]>(null);
  const [codeLookup, setCodeLookup] = useState<{
    status: "idle" | "loading" | "valid" | "invalid";
    kind?: "coupon" | "gift_card" | "user_offering";
    message?: string;
    detail?: string;
  }>({ status: "idle" });

  // ---- "New Order": create a membership/pass for a customer (Acuity-style) ----
  const { data: sellableOfferings = [] } = useOfferings();
  const [orderOpen, setOrderOpen] = useState(false);
  const emptyOrder = { firstName: "", lastName: "", email: "", phone: "", offeringId: "", clientType: "", price: "", method: "" };
  const [orderForm, setOrderForm] = useState(emptyOrder);
  const [creatingOrder, setCreatingOrder] = useState(false);
  const [orderResult, setOrderResult] = useState<{ code: string; link: string; offeringName: string } | null>(null);

  const resetOrder = () => {
    setOrderResult(null);
    setOrderForm(emptyOrder);
  };

  const submitOrder = async () => {
    if (!orderForm.firstName.trim() || !orderForm.email.trim()) return toast.error("First name and email are required");
    if (!orderForm.offeringId) return toast.error("Select a membership or pass");
    // The sale's details for Yoga Finance (Tipo de cliente, price paid, method).
    const sale = orderSaleArgs(orderForm);
    if ("error" in sale) return toast.error(sale.error);
    setCreatingOrder(true);
    try {
      // The email already has a membership / pass in use → ask first (each pass
      // is found by its email, so a wrong email books the wrong person).
      const { data: existing } = await supabase
        .from("user_offerings")
        .select("guest_name, guest_email, code, name_snapshot")
        .ilike("guest_email", ilikeExact(orderForm.email))
        .in("status", ["active", "frozen"]);
      const dup = duplicateOrderWarning((existing as PassOwner[] | null) ?? [], orderForm.email);
      if (dup && !window.confirm(dup)) return;
      const fullName = `${orderForm.firstName.trim()} ${orderForm.lastName.trim()}`.trim();
      const { data, error } = await supabase.rpc("create_membership_order" as any, {
        _offering_id: orderForm.offeringId,
        _guest_name: fullName,
        _guest_email: orderForm.email.trim(),
        _guest_phone: orderForm.phone.trim() || null,
        ...sale.args,
      });
      if (error) throw error;
      const res = data as any;
      const link = `${window.location.origin}/classes?m=${res.access_token}`;
      setOrderResult({ code: res.code, link, offeringName: res.offering_name });
      toast.success(`Order created — code ${res.code}`);
      // Fire the "membership ready" email to the customer (+ admin copy).
      supabase.functions
        .invoke("send-membership-order-email", { body: { userOfferingId: res.id } })
        .then(
          ({ error: mailErr }) =>
            mailErr
              ? toast.warning("Order created, but the email didn't send — share the link manually.")
              : toast.success("Email sent to the customer."),
          () => toast.warning("Order created, but the email didn't send — share the link manually."),
        );
    } catch (e: any) {
      toast.error(e.message || "Failed to create order");
    } finally {
      setCreatingOrder(false);
    }
  };

  // Debounced recall of previously-recorded customers as the admin types a name.
  // Skipped while editing an existing attendee (their details are already set).
  useEffect(() => {
    const q = attendeeForm.name.trim();
    if (editingAttendeeId || !attendeeOpen || q.length < 2) {
      setContactMatches([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase.rpc("search_known_contacts" as any, { _q: q });
      if (cancelled || error) return;
      setContactMatches((data as unknown as KnownContact[]) ?? []);
    }, 250);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [attendeeForm.name, editingAttendeeId, attendeeOpen]);

  // Fill the form from a recalled customer, pulling their pass if they have one.
  const applyContact = (c: KnownContact) => {
    setAttendeeForm((f) => ({
      ...f,
      name: c.name,
      email: c.email ?? "",
      phone: c.phone ?? "",
      ...(c.membership
        ? { payment_method: "offering", payment_status: "paid", total_price: 0, coupon_code: c.membership.code ?? "" }
        : {}),
    }));
    setLinkedPass(c.membership);
    setShowContactList(false);
    if (c.membership) {
      setCodeLookup({
        status: "valid",
        kind: "user_offering",
        message: `Pass on file: ${c.membership.name_snapshot}${c.membership.code ? ` (code ${c.membership.code})` : ""}`,
        detail: c.membership.is_unlimited
          ? "Unlimited membership — booking through it won't use a credit."
          : `${c.membership.credits_remaining} credits remaining — booking will use 1.`,
      });
    } else {
      setCodeLookup({ status: "idle" });
    }
  };

  const lookupRedemptionCode = async () => {
    const code = attendeeForm.coupon_code.trim();
    if (!code) { setCodeLookup({ status: "idle" }); return; }
    setCodeLookup({ status: "loading" });
    const price = Number(selected?.classes?.price ?? 0);

    // 1. Try coupon
    const { data: coupon } = await supabase
      .from("coupons")
      .select("id, code, description, discount_type, discount_value, max_uses, current_uses, expires_at, is_active, restricted_class_ids")
      .ilike("code", code)
      .maybeSingle();

    if (coupon) {
      const expired = coupon.expires_at && new Date(coupon.expires_at) < new Date();
      const used = coupon.max_uses != null && coupon.current_uses >= coupon.max_uses;
      const restricted = coupon.restricted_class_ids && coupon.restricted_class_ids.length > 0
        && selected?.class_id && !coupon.restricted_class_ids.includes(selected.class_id);
      if (!coupon.is_active) { setCodeLookup({ status: "invalid", message: "Coupon is inactive" }); return; }
      if (expired) { setCodeLookup({ status: "invalid", message: "Coupon has expired" }); return; }
      if (used) { setCodeLookup({ status: "invalid", message: "Coupon usage limit reached" }); return; }
      if (restricted) { setCodeLookup({ status: "invalid", message: "Coupon not valid for this class" }); return; }
      const discounted = coupon.discount_type === "percentage"
        ? Math.max(0, price - price * (Number(coupon.discount_value) / 100))
        : Math.max(0, price - Number(coupon.discount_value));
      const discountLabel = coupon.discount_type === "percentage"
        ? `${coupon.discount_value}% off`
        : `$${coupon.discount_value} off`;
      setAttendeeForm((f) => ({
        ...f,
        coupon_code: coupon.code,
        total_price: Number(discounted.toFixed(2)),
      }));
      setCodeLookup({
        status: "valid",
        kind: "coupon",
        message: `Coupon: ${discountLabel}`,
        detail: `Price adjusted from $${price.toFixed(2)} to $${discounted.toFixed(2)}. ${coupon.description ?? ""}`.trim(),
      });
      return;
    }

    // 2. Try gift card
    const { data: gift } = await supabase
      .from("gift_cards")
      .select("id, code, remaining_value, is_active, expires_at")
      .ilike("code", code)
      .maybeSingle();

    if (gift) {
      const expired = gift.expires_at && new Date(gift.expires_at) < new Date();
      if (!gift.is_active) { setCodeLookup({ status: "invalid", message: "Gift card is inactive" }); return; }
      if (expired) { setCodeLookup({ status: "invalid", message: "Gift card has expired" }); return; }
      if (Number(gift.remaining_value) <= 0) { setCodeLookup({ status: "invalid", message: "Gift card has no balance remaining" }); return; }
      setAttendeeForm((f) => ({
        ...f,
        coupon_code: gift.code,
        payment_method: "gift_card",
        payment_status: "paid",
      }));
      setCodeLookup({
        status: "valid",
        kind: "gift_card",
        message: `Gift card · $${Number(gift.remaining_value).toFixed(2)} remaining`,
        detail: `Payment method set to Gift card.`,
      });
      return;
    }

    // 3. Try user offering (membership / class pass) — match the order code the
    //    customer was given (e.g. MU3477), or the raw id for older records.
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(code);
    const uoSelect = () => supabase
      .from("user_offerings")
      .select("id, code, name_snapshot, is_unlimited, credits_remaining, status, expires_at, user_id");
    const { data: uo } = isUuid
      ? await uoSelect().eq("id", code).maybeSingle()
      : await uoSelect().ilike("code", code).maybeSingle();

    if (uo) {
      if (uo.status !== "active") { setCodeLookup({ status: "invalid", message: `Package is ${uo.status}` }); return; }
      if (uo.expires_at && new Date(uo.expires_at) < new Date()) {
        setCodeLookup({ status: "invalid", message: "Package has expired" }); return;
      }
      if (!uo.is_unlimited && (uo.credits_remaining ?? 0) <= 0) {
        setCodeLookup({ status: "invalid", message: "Package has no credits remaining" }); return;
      }
      setAttendeeForm((f) => ({
        ...f,
        coupon_code: (uo as any).code ?? f.coupon_code,
        payment_method: "offering",
        payment_status: "paid",
        total_price: 0,
      }));
      // Link it so saving redeems through the pass (deducting a credit).
      setLinkedPass({
        id: uo.id,
        code: (uo as any).code ?? null,
        name_snapshot: uo.name_snapshot,
        is_unlimited: !!uo.is_unlimited,
        credits_remaining: uo.credits_remaining ?? null,
        expires_at: uo.expires_at ?? null,
      });
      setCodeLookup({
        status: "valid",
        kind: "user_offering",
        message: `Package: ${uo.name_snapshot}`,
        detail: uo.is_unlimited
          ? "Unlimited membership. Payment method set to Package."
          : `${uo.credits_remaining} credits remaining — saving will use 1.`,
      });
      return;
    }

    setCodeLookup({ status: "invalid", message: "Code not found" });
  };

  const loadScheduled = useCallback(async () => {
    const start = format(startOfWeek(startOfMonth(currentDate)), "yyyy-MM-dd");
    const end = format(endOfWeek(endOfMonth(currentDate)), "yyyy-MM-dd");
    const { data } = await supabase
      .from("class_schedule")
      .select("id, class_id, start_time, end_time, spots_remaining, is_cancelled, instructor, is_private, private_teacher_pct, concierge, concierge_pct, taxi_cost, pay_override, classes(title, instructor, max_capacity, duration_minutes, location, price)")
      .gte("start_time", `${start}T00:00:00Z`)
      .lte("start_time", `${end}T23:59:59Z`)
      .order("start_time", { ascending: true });
    setScheduled((data as any) ?? []);
  }, [currentDate]);

  useEffect(() => { loadScheduled(); }, [loadScheduled]);
  // Several people work on this calendar at once: ask again every few seconds
  // (and when coming back to the tab) so everyone sees the others' changes.
  useAutoRefresh(() => { loadScheduled(); refetchClosures(); });
  // And at once when anyone changes a session, a booking or a closed day.
  useRealtimeRefresh(["class_schedule", "class_bookings", "class_closures"], () => {
    loadScheduled(); refetchClosures();
  });

  // Deep-link from Class Finances: open the "New Order" dialog on mount.
  useEffect(() => {
    if (sessionStorage.getItem("open_new_order")) {
      sessionStorage.removeItem("open_new_order");
      resetOrder();
      setOrderOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deep-link from Class Finances: open a specific session's attendees on mount.
  useEffect(() => {
    const pid = sessionStorage.getItem("open_class_schedule_id");
    if (!pid) return;
    sessionStorage.removeItem("open_class_schedule_id");
    (async () => {
      const { data } = await supabase
        .from("class_schedule")
        .select("id, class_id, start_time, end_time, spots_remaining, is_cancelled, instructor, is_private, private_teacher_pct, concierge, concierge_pct, taxi_cost, pay_override, classes(title, instructor, max_capacity, duration_minutes, location, price)")
        .eq("id", pid)
        .single();
      if (data) { setCurrentDate(parseISO((data as any).start_time)); openClass(data as any); }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadAttendees = async (scheduleId: string) => {
    setLoadingAttendees(true);
    const { data } = await supabase
      .from("class_bookings")
      .select("id, user_id, guest_name, guest_email, guest_phone, label_id, status, payment_status, payment_method, total_price, coupon_code, created_at")
      .eq("schedule_id", scheduleId)
      .order("created_at", { ascending: true });

    const rows = (data as any[]) ?? [];
    const userIds = rows.map((r) => r.user_id).filter(Boolean);
    let profilesMap: Record<string, { full_name: string | null; email: string | null }> = {};
    if (userIds.length) {
      const { data: profiles } = await supabase
        .from("profiles")
        .select("user_id, full_name, email")
        .in("user_id", userIds);
      (profiles ?? []).forEach((p: any) => {
        profilesMap[p.user_id] = { full_name: p.full_name, email: p.email };
      });
    }
    setAttendees(rows.map((r) => ({
      ...r,
      profile_name: r.user_id ? profilesMap[r.user_id]?.full_name : null,
      profile_email: r.user_id ? profilesMap[r.user_id]?.email : null,
    })));
    setLoadingAttendees(false);
  };

  useEffect(() => {
    supabase.from("classes").select("id,title,duration_minutes,max_capacity").eq("is_active", true).order("title")
      .then(({ data }) => setClassOptions((data as ClassOption[]) ?? []));
  }, []);

  const openClass = (sc: ScheduledClass) => {
    setSelected(sc);
    loadAttendees(sc.id);
  };

  const openNewSession = (date?: Date) => {
    const first = classOptions[0];
    setEditingId(null);
    setForm({
      class_id: first?.id ?? "",
      date: format(date ?? new Date(), "yyyy-MM-dd"),
      time: "09:00",
      duration_minutes: first?.duration_minutes ?? 60,
      capacity: first?.max_capacity ?? 15,
      instructor: "",
      location: DEFAULT_LOCATION,
      ...NO_FINANCE,
    });
    setRepeat({ on: false, days: [], until: "" });
    setEditorOpen(true);
  };

  const openEditSession = (sc: ScheduledClass) => {
    const start = parseISO(sc.start_time);
    const end = parseISO(sc.end_time);
    const dur = Math.max(5, Math.round((end.getTime() - start.getTime()) / 60000));
    const cap = sc.classes?.max_capacity ?? 15;
    const booked = cap - sc.spots_remaining;
    setEditingId(sc.id);
    setForm({
      class_id: sc.class_id,
      date: format(start, "yyyy-MM-dd"),
      time: format(start, "HH:mm"),
      duration_minutes: dur,
      capacity: Math.max(booked, cap),
      instructor: teacherOf(sc) ?? "",
      location: sc.classes?.location ?? DEFAULT_LOCATION,
      is_private: !!sc.is_private,
      private_teacher_pct: sc.private_teacher_pct != null ? String(Number(sc.private_teacher_pct)) : "50",
      concierge: sc.concierge ?? "",
      concierge_pct: sc.concierge_pct != null ? String(Number(sc.concierge_pct)) : "",
      taxi: sc.taxi_cost != null ? String(Number(sc.taxi_cost)) : "",
      pay_override: sc.pay_override != null ? String(Number(sc.pay_override)) : "",
    });
    setEditorOpen(true);
  };

  const saveSession = async () => {
    if (!form.class_id) { toast.error("Pick a class"); return; }
    setSaving(true);
    try {
      const [h, m] = form.time.split(":").map(Number);
      const start = new Date(`${form.date}T00:00:00`);
      start.setHours(h, m, 0, 0);
      const end = new Date(start.getTime() + form.duration_minutes * 60000);

      if (editingId) {
        // Recompute spots_remaining = new capacity - booked
        const current = scheduled.find((s) => s.id === editingId);
        const oldCap = current?.classes?.max_capacity ?? form.capacity;
        const booked = oldCap - (current?.spots_remaining ?? 0);
        if (form.capacity < booked) {
          toast.error(`Cannot set capacity below ${booked} (already booked)`);
          setSaving(false);
          return;
        }
        const { error } = await supabase.from("class_schedule").update({
          class_id: form.class_id,
          start_time: start.toISOString(),
          end_time: end.toISOString(),
          spots_remaining: form.capacity - booked,
          // Teacher is saved per SESSION (for stats/payroll by teacher).
          instructor: form.instructor.trim() || null,
          ...financeColumns(form),
        } as any).eq("id", editingId);
        if (error) throw error;
        // Capacity + location remain class-level (apply to this and future sessions).
        await supabase.from("classes").update({
          max_capacity: form.capacity,
          location: form.location.trim() || DEFAULT_LOCATION,
        }).eq("id", form.class_id);
        toast.success("Session updated");
      } else if (repeat.on) {
        // Every chosen weekday from the first date to the last one, at the same
        // time — skipping closed days and dates this class already has then.
        if (!repeat.days.length) { toast.error("Choose at least one day of the week"); setSaving(false); return; }
        if (!repeat.until || repeat.until < form.date) { toast.error("Choose the last date (on or after the first)"); setSaving(false); return; }
        const dates = repeatDates(form.date, repeat.days, repeat.until);
        const startAt = (d: string) => { const t = new Date(`${d}T00:00:00`); t.setHours(h, m, 0, 0); return t; };
        const { data: existing } = await supabase
          .from("class_schedule")
          .select("start_time")
          .eq("class_id", form.class_id)
          .eq("is_cancelled", false)
          .gte("start_time", startAt(form.date).toISOString())
          .lte("start_time", new Date(startAt(repeat.until).getTime() + 86_400_000).toISOString());
        const existingStarts = new Set(((existing as { start_time: string }[]) ?? [])
          .map((r) => format(parseISO(r.start_time), "yyyy-MM-dd HH:mm")));
        const plan = planRepeat(dates, form.time, closedDays, existingStarts);
        if (plan.tooMany) { toast.error(`That is more than ${MAX_REPEAT_SESSIONS} sessions — choose an earlier last date`); setSaving(false); return; }
        if (!plan.create.length) {
          toast.error(plan.closed.length || plan.existing.length
            ? "Nothing to create — those dates are closed or already have this class at that time"
            : "No date falls on the chosen days");
          setSaving(false);
          return;
        }
        const rows = plan.create.map((d) => {
          const s0 = startAt(d);
          return {
            class_id: form.class_id,
            start_time: s0.toISOString(),
            end_time: new Date(s0.getTime() + form.duration_minutes * 60000).toISOString(),
            spots_remaining: form.capacity,
            is_cancelled: false,
            instructor: form.instructor.trim() || null,
            ...financeColumns(form),
          };
        });
        // Generated types predate the per-session teacher column.
        const { error } = await supabase.from("class_schedule").insert(rows as any);
        if (error) throw error;
        await supabase.from("classes").update({
          max_capacity: form.capacity,
          location: form.location.trim() || DEFAULT_LOCATION,
        }).eq("id", form.class_id);
        const skipped = [
          plan.closed.length ? `${plan.closed.length} closed day${plan.closed.length === 1 ? "" : "s"}` : "",
          plan.existing.length ? `${plan.existing.length} already scheduled` : "",
        ].filter(Boolean).join(", ");
        toast.success(`Created ${rows.length} session${rows.length === 1 ? "" : "s"}${skipped ? ` (skipped: ${skipped})` : ""}`);
      } else {
        const { error } = await supabase.from("class_schedule").insert({
          class_id: form.class_id,
          start_time: start.toISOString(),
          end_time: end.toISOString(),
          spots_remaining: form.capacity,
          is_cancelled: false,
          // Teacher is saved per SESSION (for stats/payroll by teacher).
          instructor: form.instructor.trim() || null,
          ...financeColumns(form),
        } as any);
        if (error) throw error;
        await supabase.from("classes").update({
          max_capacity: form.capacity,
          location: form.location.trim() || DEFAULT_LOCATION,
        }).eq("id", form.class_id);
        toast.success("Session created");
      }
      setEditorOpen(false);
      loadScheduled();
      if (selected && editingId === selected.id) setSelected(null);
    } catch (e: any) {
      toast.error(e.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  };

  const toggleCancel = async (sc: ScheduledClass) => {
    const next = !sc.is_cancelled;
    if (next) {
      // Cancelling emails the teacher and everyone still signed up, so say how
      // many people that is before it happens.
      const { count } = await supabase
        .from("class_bookings")
        .select("id", { count: "exact", head: true })
        .eq("schedule_id", sc.id)
        .neq("status", "cancelled");
      const booked = count ?? 0;
      const msg = booked > 0
        ? `${booked} ${booked === 1 ? "person is" : "people are"} signed up for this session. ` +
          `Cancelling emails ${booked === 1 ? "them" : "all of them"} and the teacher, and the session ` +
          `disappears from the website. They keep their booking — refunds are handled by hand. Cancel it?`
        : "Cancel this session? Nobody is signed up. It disappears from the website and the schedule.";
      if (!confirm(msg)) return;
    }
    const { error } = await supabase.from("class_schedule").update({ is_cancelled: next }).eq("id", sc.id);
    if (error) { toast.error(error.message); return; }
    toast.success(next ? "Session cancelled" : "Session reactivated");
    loadScheduled();
    setSelected((prev) => (prev && prev.id === sc.id ? { ...prev, is_cancelled: next } : prev));
  };

  const openAddAttendee = () => {
    setEditingAttendeeId(null);
    setAttendeeForm({
      name: "",
      email: "",
      phone: "",
      total_price: Number(selected?.classes?.price ?? 0),
      payment_method: "cash",
      payment_status: "paid",
      coupon_code: "",
      label_id: null,
    });
    setCodeLookup({ status: "idle" });
    setLinkedPass(null);
    setContactMatches([]);
    setShowContactList(false);
    setAttendeeOpen(true);
  };

  const openEditAttendee = (a: Attendee) => {
    setEditingAttendeeId(a.id);
    setAttendeeForm({
      name: a.profile_name || a.guest_name || "",
      email: a.profile_email || a.guest_email || "",
      phone: a.guest_phone || "",
      total_price: Number(a.total_price ?? 0),
      payment_method: a.payment_method || "cash",
      payment_status: a.payment_status || "paid",
      coupon_code: a.coupon_code || "",
      label_id: a.label_id ?? null,
    });
    setCodeLookup({ status: "idle" });
    setLinkedPass(null);
    setContactMatches([]);
    setShowContactList(false);
    setAttendeeOpen(true);
  };

  const submitAttendee = async () => {
    if (!selected) return;
    if (!attendeeForm.name.trim()) { toast.error("Name is required"); return; }
    // The label is the Tipo de cliente of Yoga Finance: new attendees need one.
    if (!editingAttendeeId && !attendeeForm.label_id) { toast.error("Elige el Tipo de cliente"); return; }
    setAddingAttendee(true);
    try {
      if (editingAttendeeId) {
        const { error } = await supabase.from("class_bookings").update({
          guest_name: attendeeForm.name.trim(),
          guest_email: attendeeForm.email.trim() || null,
          guest_phone: attendeeForm.phone.trim() || null,
          payment_status: attendeeForm.payment_status,
          payment_method: attendeeForm.payment_method,
          total_price: attendeeForm.total_price,
          coupon_code: attendeeForm.coupon_code.trim() || null,
          label_id: attendeeForm.label_id,
        }).eq("id", editingAttendeeId);
        if (error) throw error;
        toast.success("Attendee updated");
        setAttendeeOpen(false);
        loadAttendees(selected.id);
      } else {
        if (selected.spots_remaining <= 0) { toast.error("This session is full"); return; }
        // Booking through the customer's own pass goes via the server so the
        // credit, the redemption record and the spot all move atomically.
        if (linkedPass && attendeeForm.payment_method === "offering") {
          // The pass belongs to another person → ask before using it.
          const { data: owner } = await supabase
            .from("user_offerings")
            .select("guest_name, guest_email, code, name_snapshot")
            .eq("id", linkedPass.id)
            .maybeSingle();
          const warn = passOwnerWarning(owner as PassOwner | null, { name: attendeeForm.name, email: attendeeForm.email });
          if (warn && !window.confirm(warn)) return;
          const { data, error } = await supabase.rpc("admin_book_class_with_offering" as any, {
            _user_offering_id: linkedPass.id,
            _schedule_id: selected.id,
            _guest_name: attendeeForm.name.trim(),
            _guest_email: attendeeForm.email.trim() || null,
            _guest_phone: attendeeForm.phone.trim() || null,
          });
          if (error && /already booked into this class/i.test(error.message)) {
            // Say who used it, so it can be fixed from the list.
            const { data: used } = await supabase
              .from("class_bookings")
              .select("guest_name")
              .eq("schedule_id", selected.id)
              .eq("user_offering_id", linkedPass.id)
              .neq("status", "cancelled")
              .limit(1)
              .maybeSingle();
            toast.error(passAlreadyUsedMessage((used as { guest_name: string | null } | null)?.guest_name ?? null), { duration: 10000 });
            return;
          }
          if (error) throw error;
          // Confirmation email (customer + admin), only if we have an address.
          const bookingId = (data as any)?.booking_id as string | undefined;
          if (bookingId && attendeeForm.label_id) {
            const { error: labelErr } = await supabase.from("class_bookings").update({ label_id: attendeeForm.label_id }).eq("id", bookingId);
            if (labelErr) toast.error(`Added, but the Tipo de cliente was not saved: ${labelErr.message}`);
          }
          if (bookingId && attendeeForm.email.trim()) {
            supabase.functions
              .invoke("send-booking-notification", { body: { classBookingId: bookingId } })
              .catch((err) => console.error("[add attendee] notify failed", err));
          }
          toast.success(
            linkedPass.is_unlimited
              ? `Added with ${linkedPass.name_snapshot}`
              : `Added — 1 credit used from ${linkedPass.name_snapshot}`,
          );
          setAttendeeOpen(false);
          loadAttendees(selected.id);
          loadScheduled();
          setSelected((prev) => prev ? { ...prev, spots_remaining: Math.max(0, prev.spots_remaining - 1) } : prev);
          return;
        }
        const { data: inserted, error } = await supabase.from("class_bookings").insert({
          schedule_id: selected.id,
          guest_name: attendeeForm.name.trim(),
          guest_email: attendeeForm.email.trim() || null,
          guest_phone: attendeeForm.phone.trim() || null,
          status: "confirmed",
          payment_status: attendeeForm.payment_status,
          payment_method: attendeeForm.payment_method,
          total_price: attendeeForm.total_price,
          coupon_code: attendeeForm.coupon_code.trim() || null,
          label_id: attendeeForm.label_id,
        }).select("id").single();
        if (error) throw error;
        await supabase.from("class_schedule")
          .update({ spots_remaining: Math.max(0, selected.spots_remaining - 1) })
          .eq("id", selected.id);
        // Confirmation email (customer + admin), only if we have an address.
        if (inserted?.id && attendeeForm.email.trim()) {
          supabase.functions
            .invoke("send-booking-notification", { body: { classBookingId: inserted.id } })
            .catch((err) => console.error("[add attendee] notify failed", err));
        }
        toast.success("Attendee added");
        setAttendeeOpen(false);
        loadAttendees(selected.id);
        loadScheduled();
        setSelected((prev) => prev ? { ...prev, spots_remaining: Math.max(0, prev.spots_remaining - 1) } : prev);
      }
    } catch (e: any) {
      toast.error(e.message ?? "Failed to save attendee");
    } finally {
      setAddingAttendee(false);
    }
  };

  const removeAttendee = async (a: Attendee) => {
    if (!selected) return;
    if (!confirm(`Remove ${a.guest_name || a.profile_name || "this attendee"} from the class?`)) return;
    const { error } = await supabase.from("class_bookings").delete().eq("id", a.id);
    if (error) { toast.error(error.message); return; }
    await supabase.from("class_schedule")
      .update({ spots_remaining: selected.spots_remaining + 1 })
      .eq("id", selected.id);
    toast.success("Attendee removed");
    loadAttendees(selected.id);
    loadScheduled();
    setSelected((prev) => prev ? { ...prev, spots_remaining: prev.spots_remaining + 1 } : prev);
  };

  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(currentDate)),
    end: endOfWeek(endOfMonth(currentDate)),
  });
  const weekDays = eachDayOfInterval({ start: startOfWeek(currentDate), end: endOfWeek(currentDate) });

  const goPrev = () => setCurrentDate(
    viewMode === "month" ? subMonths(currentDate, 1) : viewMode === "week" ? subWeeks(currentDate, 1) : subDays(currentDate, 1)
  );
  const goNext = () => setCurrentDate(
    viewMode === "month" ? addMonths(currentDate, 1) : viewMode === "week" ? addWeeks(currentDate, 1) : addDays(currentDate, 1)
  );
  // Is today inside what's on screen?
  const now = new Date();
  const showsToday =
    viewMode === "month" ? isSameMonth(currentDate, now)
    : viewMode === "week" ? isSameDay(startOfWeek(currentDate), startOfWeek(now))
    : isSameDay(currentDate, now);
  const headerTitle =
    viewMode === "month" ? format(currentDate, "MMMM yyyy")
    : viewMode === "week" ? `${format(startOfWeek(currentDate), "MMM d")} – ${format(endOfWeek(currentDate), "MMM d, yyyy")}`
    : format(currentDate, "EEE, MMM d yyyy");

  const confirmedAttendees = attendees.filter((a) => a.status !== "cancelled");
  const capacity = selected?.classes?.max_capacity ?? 0;

  // Hide cancelled sessions unless the toggle is on.
  const cancelledCount = scheduled.filter((s) => s.is_cancelled).length;
  const visibleScheduled = showCancelled ? scheduled : scheduled.filter((s) => !s.is_cancelled);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between mb-4 gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="outline" size="icon" onClick={goPrev}>
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <h3 className="font-heading text-base sm:text-lg font-semibold min-w-[120px] sm:min-w-[160px] text-center">{headerTitle}</h3>
          <Button variant="outline" size="icon" onClick={goNext}>
            <ChevronRight className="h-4 w-4" />
          </Button>
          {/* Back to today in one tap; it stands out once you've moved away. */}
          <button
            type="button"
            onClick={() => setCurrentDate(new Date())}
            className={cn(
              "rounded-full border px-3 py-1 font-body text-xs font-semibold transition-colors",
              showsToday
                ? "border-border text-muted-foreground hover:text-foreground"
                : "border-spa-sage/50 bg-spa-sage/10 text-spa-sage hover:bg-spa-sage/20",
            )}
          >
            Today
          </button>
          {/* View switch: Month / Week / Day (like the Treatments calendar) */}
          <div className="inline-flex rounded-lg border border-border p-0.5 ml-1">
            {(["month", "week", "day"] as ClassViewMode[]).map((m) => (
              <button
                key={m}
                onClick={() => setViewMode(m)}
                className={cn(
                  "px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors",
                  viewMode === m ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {m}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={showCancelled ? "secondary" : "outline"}
            onClick={() => setShowCancelled((v) => !v)}
            title={showCancelled ? "Hide cancelled sessions" : "Show cancelled sessions"}
            disabled={cancelledCount === 0}
          >
            {showCancelled ? <Ban className="h-4 w-4 mr-1" /> : <Ban className="h-4 w-4 mr-1 opacity-60" />}
            {showCancelled ? "Hide cancelled" : `Show cancelled${cancelledCount ? ` (${cancelledCount})` : ""}`}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setClosuresOpen(true)} title="Days the studio is closed for classes">
            <CalendarOff className="h-4 w-4 mr-1" /> Closed days
          </Button>
          <Button size="sm" variant="outline" onClick={() => { resetOrder(); setOrderOpen(true); }}>
            <Plus className="h-4 w-4 mr-1" /> New Order
          </Button>
          <Button size="sm" onClick={() => openNewSession()}>
            <Plus className="h-4 w-4 mr-1" /> New session
          </Button>
        </div>
      </div>

      <ClassClosuresDialog
        open={closuresOpen}
        onOpenChange={setClosuresOpen}
        closures={closures}
        onChanged={() => { refetchClosures(); }}
      />

      {viewMode === "month" ? (
      <div className="border border-border rounded-xl overflow-x-auto">
        <div className="grid grid-cols-7 bg-muted min-w-[640px]">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d} className="p-2 text-center text-xs font-semibold text-muted-foreground uppercase tracking-wide border-b border-border">
              {d}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 min-w-[640px]">
          {days.map((day) => {
            const dayClasses = visibleScheduled.filter((s) => isSameDay(parseISO(s.start_time), day));
            const isToday = isSameDay(day, new Date());
            const inMonth = isSameMonth(day, currentDate);
            return (
              <div
                key={day.toISOString()}
                className={cn(
                  "min-h-[110px] border-b border-r border-border p-1.5",
                  !inMonth && "opacity-40 bg-muted/10",
                  closedDays.has(format(day, "yyyy-MM-dd")) && "bg-destructive/5"
                )}
              >
                <div className="flex items-center gap-1 mb-1">
                  <div className={cn(
                    "text-xs font-medium w-6 h-6 flex items-center justify-center rounded-full",
                    isToday && "bg-primary text-primary-foreground"
                  )}>
                    {format(day, "d")}
                  </div>
                  {closedDays.has(format(day, "yyyy-MM-dd")) && (
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-destructive">Closed</span>
                  )}
                </div>
                <div className="space-y-0.5">
                  {dayClasses.slice(0, 4).map((sc) => {
                    const cap = sc.classes?.max_capacity ?? 0;
                    const booked = cap - sc.spots_remaining;
                    return (
                      <button
                        key={sc.id}
                        onClick={() => openClass(sc)}
                        className={cn(
                          "block w-full text-left text-[10px] leading-tight px-1.5 py-1 rounded truncate font-medium hover:opacity-80 transition-opacity",
                          sc.is_cancelled ? "bg-destructive/10 text-destructive line-through" : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                        )}
                      >
                        <div className="truncate">{format(parseISO(sc.start_time), "HH:mm")} {sc.classes?.title ?? "Class"}</div>
                        <div className="opacity-70">{booked}/{cap} booked</div>
                      </button>
                    );
                  })}
                  {dayClasses.length > 4 && (
                    <div className="text-[10px] text-muted-foreground px-1.5">+{dayClasses.length - 4} more</div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      ) : (
        <ClassTimeline
          days={viewMode === "week" ? weekDays : [currentDate]}
          sessions={visibleScheduled}
          onOpen={openClass}
          closedDays={closedDays}
        />
      )}

      <div className="mt-6 space-y-2">
        <h4 className="font-heading text-sm font-semibold text-muted-foreground uppercase tracking-wide">
          Classes this month ({visibleScheduled.length}{!showCancelled && cancelledCount ? ` · ${cancelledCount} cancelled hidden` : ""})
        </h4>
        {visibleScheduled.length === 0 && (
          <p className="text-sm text-muted-foreground py-4 text-center">No classes scheduled for this month.</p>
        )}
        {visibleScheduled.map((sc) => {
          const cap = sc.classes?.max_capacity ?? 0;
          const booked = cap - sc.spots_remaining;
          return (
            <Card key={sc.id} className="p-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className={cn("w-2 h-10 rounded-full shrink-0", sc.is_cancelled ? "bg-destructive" : "bg-emerald-500")} />
                <div className="min-w-0">
                  <p className="text-sm font-medium truncate">
                    {sc.classes?.title ?? "Class"}
                    {sc.is_cancelled && <span className="ml-2 text-xs text-destructive">(Cancelled)</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {format(parseISO(sc.start_time), "EEE, MMM d · HH:mm")} – {format(parseISO(sc.end_time), "HH:mm")}
                    {teacherOf(sc) && ` · ${teacherOf(sc)}`}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Badge variant={sc.spots_remaining === 0 ? "destructive" : "secondary"}>
                  <Users className="h-3 w-3 mr-1" /> {booked}/{cap}
                </Badge>
                <Button variant="outline" size="sm" onClick={() => openClass(sc)}>
                  View attendees
                </Button>
              </div>
            </Card>
          );
        })}
      </div>

      <Dialog open={!!selected} onOpenChange={(o) => { if (!o) { setSelected(null); setAttendees([]); } }}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{selected?.classes?.title ?? "Class"}</DialogTitle>
          </DialogHeader>
          {selected && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm bg-muted/40 rounded-lg p-3">
                <div>
                  <p className="text-xs text-muted-foreground">Date & time</p>
                  <p className="font-medium">
                    {format(parseISO(selected.start_time), "EEE, MMM d yyyy")}<br />
                    {format(parseISO(selected.start_time), "HH:mm")} – {format(parseISO(selected.end_time), "HH:mm")}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Teacher</p>
                  <p className="font-medium">{teacherOf(selected) ?? "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Location</p>
                  <p className="font-medium">{selected.classes?.location ?? "—"}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Capacity</p>
                  <p className="font-medium">
                    {confirmedAttendees.length} / {capacity} booked
                    {" · "}{selected.spots_remaining} spots left
                  </p>
                </div>
              </div>



              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => openEditSession(selected)}>
                  <Pencil className="h-3.5 w-3.5 mr-1" /> Edit session
                </Button>
                <Button
                  variant={selected.is_cancelled ? "outline" : "destructive"}
                  size="sm"
                  onClick={() => toggleCancel(selected)}
                >
                  {selected.is_cancelled ? (
                    <><RotateCcw className="h-3.5 w-3.5 mr-1" /> Reactivate</>
                  ) : (
                    <><Ban className="h-3.5 w-3.5 mr-1" /> Cancel session</>
                  )}
                </Button>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <h4 className="font-heading text-sm font-semibold flex items-center gap-2">
                    <Users className="h-4 w-4" /> Attendees ({attendees.length})
                  </h4>
                  <Button size="sm" variant="outline" onClick={openAddAttendee} disabled={selected.spots_remaining <= 0}>
                    <Plus className="h-3.5 w-3.5 mr-1" /> Add attendee
                  </Button>
                </div>
                {loadingAttendees ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">Loading...</p>
                ) : attendees.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center border border-dashed border-border rounded-lg">
                    No attendees booked yet.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {attendees.map((a) => {
                      const name = a.profile_name || a.guest_name || "Guest";
                      const email = a.profile_email || a.guest_email || "—";
                      const cancelled = a.status === "cancelled";
                      return (
                        <div key={a.id} className={cn(
                          "flex items-center justify-between gap-3 p-3 border border-border rounded-lg",
                          cancelled && "opacity-60"
                        )}>
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate flex items-center gap-2">
                              {cancelled ? <XCircle className="h-3.5 w-3.5 text-destructive" /> : <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />}
                              {name}
                              <AttendeeLabelPicker
                                labelId={a.label_id}
                                labels={labels}
                                fallback={a.user_id ? "Member" : "Guest"}
                                onAssign={(id) => assignLabel(a.id, id)}
                                onLabelsChanged={loadLabels}
                              />
                            </p>
                            <p className="text-xs text-muted-foreground truncate flex items-center gap-1 mt-0.5">
                              <Mail className="h-3 w-3" /> {email}
                            </p>
                          </div>
                          <div className="text-right shrink-0 flex items-start gap-2">
                            <div>
                              <Badge variant={a.payment_status === "paid" ? "default" : a.payment_status === "pending" ? "secondary" : "outline"} className="text-[10px]">
                                {a.payment_method === "cash" && a.payment_status === "pending" ? "cash due" : a.payment_status}
                              </Badge>
                              {a.total_price != null && a.total_price > 0 && (
                                <p className="text-[10px] text-muted-foreground mt-1">${Number(a.total_price).toFixed(2)}</p>
                              )}
                              {a.payment_method && (
                                <p className="text-[10px] text-muted-foreground">{a.payment_method}</p>
                              )}
                              {a.coupon_code && (
                                <p className="text-[10px] text-muted-foreground italic">code: {a.coupon_code}</p>
                              )}
                            </div>
                            <div className="flex flex-col gap-1">
                              <Button size="icon" variant="ghost" className="h-7 w-7" onClick={() => openEditAttendee(a)} title="Edit attendee">
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button size="icon" variant="ghost" className="h-7 w-7 text-destructive" onClick={() => removeAttendee(a)} title="Remove attendee">
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {attendees.length > 0 && (
                <div className="flex justify-end">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const rows = [
                        ["Name", "Email", "Label", "Status", "Payment", "Method", "Total", "Booked at"],
                        ...attendees.map((a) => [
                          a.profile_name || a.guest_name || "Guest",
                          a.profile_email || a.guest_email || "",
                          labels.find((l) => l.id === a.label_id)?.name ?? "",
                          a.status,
                          a.payment_status,
                          a.payment_method || "",
                          a.total_price ?? "",
                          a.created_at,
                        ]),
                      ];
                      const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
                      const blob = new Blob([csv], { type: "text/csv" });
                      const url = URL.createObjectURL(blob);
                      const link = document.createElement("a");
                      link.href = url;
                      link.download = `attendees-${selected.classes?.title ?? "class"}-${format(parseISO(selected.start_time), "yyyy-MM-dd")}.csv`;
                      link.click();
                      URL.revokeObjectURL(url);
                    }}
                  >
                    Export CSV
                  </Button>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* New Order — create a membership/pass for a customer */}
      <Dialog open={orderOpen} onOpenChange={(v) => { setOrderOpen(v); if (!v) resetOrder(); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New Order — Membership / Pass</DialogTitle>
          </DialogHeader>
          {orderResult ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-spa-sage/40 bg-spa-sage/10 p-4 space-y-1">
                <p className="text-sm font-body text-foreground">Order created for <strong>{orderResult.offeringName}</strong>.</p>
                <p className="text-sm font-body">Code: <span className="font-mono font-semibold tracking-wider">{orderResult.code}</span></p>
              </div>
              <div>
                <label className="font-body text-sm font-medium mb-1.5 block">Scheduling link (send to the customer)</label>
                <div className="flex gap-2">
                  <Input readOnly value={orderResult.link} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
                  <Button type="button" variant="outline" onClick={() => { navigator.clipboard?.writeText(orderResult.link); toast.success("Link copied"); }}>Copy</Button>
                </div>
                <p className="text-xs text-muted-foreground mt-1 font-body">We also emailed this link to the customer (with a copy to admin). Opening it lets them book eligible classes at $0 — no login.</p>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={resetOrder}>Create another</Button>
                <Button onClick={() => setOrderOpen(false)}>Done</Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="font-body text-sm font-medium mb-1.5 block">First name *</label>
                  <Input value={orderForm.firstName} onChange={(e) => setOrderForm({ ...orderForm, firstName: e.target.value })} />
                </div>
                <div>
                  <label className="font-body text-sm font-medium mb-1.5 block">Last name</label>
                  <Input value={orderForm.lastName} onChange={(e) => setOrderForm({ ...orderForm, lastName: e.target.value })} />
                </div>
              </div>
              <div>
                <label className="font-body text-sm font-medium mb-1.5 block">Email *</label>
                <Input type="email" value={orderForm.email} onChange={(e) => setOrderForm({ ...orderForm, email: e.target.value })} placeholder="customer@example.com" />
              </div>
              <div>
                <label className="font-body text-sm font-medium mb-1.5 block">Phone</label>
                <Input value={orderForm.phone} onChange={(e) => setOrderForm({ ...orderForm, phone: e.target.value })} placeholder="+506 8888 8888" />
              </div>
              <div>
                <label className="font-body text-sm font-medium mb-1.5 block">Membership / Pass *</label>
                <select
                  className="flex h-10 w-full rounded-lg border border-input bg-background px-3 py-2 text-sm font-body"
                  value={orderForm.offeringId}
                  onChange={(e) => {
                    const off = sellableOfferings.find((o) => o.id === e.target.value);
                    setOrderForm({ ...orderForm, offeringId: e.target.value, price: off ? String(Number(off.price ?? 0)) : "" });
                  }}
                >
                  <option value="">Select…</option>
                  {sellableOfferings
                    .filter((o) => o.type === "membership" || o.type === "class_pass")
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name} — {o.is_unlimited ? "Unlimited" : `${o.credits ?? 0} credits`}{o.duration_days ? ` · ${o.duration_days}d` : ""}
                      </option>
                    ))}
                </select>
              </div>
              <OrderSaleFields
                values={orderForm}
                onChange={(patch) => setOrderForm((f) => ({ ...f, ...patch }))}
                enabled={orderOpen && !orderResult}
              />
              <p className="text-xs text-muted-foreground font-body">Creating the order confirms payment was received. A unique code + booking link are generated automatically.</p>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setOrderOpen(false)}>Cancel</Button>
                <Button onClick={submitOrder} disabled={creatingOrder}>{creatingOrder ? "Creating…" : "Create order"}</Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={editorOpen} onOpenChange={setEditorOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingId ? "Edit class session" : "New class session"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label>Class</Label>
              <select
                className="w-full text-sm rounded-md border border-input bg-background px-3 py-2"
                value={form.class_id}
                onChange={(e) => {
                  const c = classOptions.find((o) => o.id === e.target.value);
                  setForm((f) => ({
                    ...f,
                    class_id: e.target.value,
                    duration_minutes: c?.duration_minutes ?? f.duration_minutes,
                    capacity: editingId ? f.capacity : (c?.max_capacity ?? f.capacity),
                  }));
                }}
              >
                {classOptions.length === 0 && <option value="">No classes available</option>}
                {classOptions.map((c) => (
                  <option key={c.id} value={c.id}>{c.title}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Date</Label>
                <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>Start time</Label>
                <Input type="time" value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} />
              </div>
              <div className="space-y-1.5">
                <Label>Duration (minutes)</Label>
                <Input
                  type="number"
                  min={5}
                  step={5}
                  value={form.duration_minutes}
                  onChange={(e) => setForm({ ...form, duration_minutes: Math.max(5, Number(e.target.value) || 0) })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Capacity</Label>
                <Input
                  type="number"
                  min={1}
                  value={form.capacity}
                  onChange={(e) => setForm({ ...form, capacity: Math.max(1, Number(e.target.value) || 0) })}
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Teacher (this session)</Label>
                <Input
                  value={form.instructor}
                  onChange={(e) => setForm({ ...form, instructor: e.target.value })}
                  placeholder="e.g. Eve Holis"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Location</Label>
                <Input
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  placeholder={DEFAULT_LOCATION}
                />
              </div>
            </div>
            <SessionFinanceFields value={form} onChange={(patch) => setForm((f) => ({ ...f, ...patch }))} />
            {!editingId && (() => {
              const dates = repeat.on && repeat.until && repeat.until >= form.date && repeat.days.length
                ? repeatDates(form.date, repeat.days, repeat.until) : [];
              const plan = planRepeat(dates, form.time, closedDays);
              const fmt = (d: string) => format(parseISO(d), "EEE, MMM d");
              return (
                <div className="rounded-lg border border-border p-3 space-y-3">
                  <label className="flex items-center gap-2 text-sm font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      className="h-4 w-4 accent-[hsl(var(--primary))]"
                      checked={repeat.on}
                      onChange={(e) => setRepeat((r) => ({
                        ...r,
                        on: e.target.checked,
                        // Start from the weekday of the date chosen above.
                        days: e.target.checked && !r.days.length ? [weekdayOf(form.date)] : r.days,
                      }))}
                    />
                    Repeat every week
                  </label>
                  {repeat.on && (
                    <>
                      <div className="space-y-1.5">
                        <Label className="text-xs">On these days</Label>
                        <div className="flex flex-wrap gap-1.5">
                          {WEEKDAYS.map(({ day, short }) => {
                            const on = repeat.days.includes(day);
                            return (
                              <button
                                key={day}
                                type="button"
                                aria-pressed={on}
                                onClick={() => setRepeat((r) => ({
                                  ...r,
                                  days: on ? r.days.filter((x) => x !== day) : [...r.days, day].sort(),
                                }))}
                                className={cn(
                                  "h-8 min-w-[2.75rem] rounded-full border px-2 text-xs font-medium transition-colors",
                                  on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background hover:bg-muted",
                                )}
                              >
                                {short}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-xs">Until (last date, included)</Label>
                        <Input type="date" min={form.date} value={repeat.until}
                          onChange={(e) => setRepeat((r) => ({ ...r, until: e.target.value }))} />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {!repeat.days.length ? "Choose at least one day of the week."
                          : !repeat.until ? "Choose the last date."
                          : plan.tooMany ? `That is more than ${MAX_REPEAT_SESSIONS} sessions — choose an earlier last date.`
                          : !plan.create.length ? "No session would be created with these dates."
                          : <>
                              <strong className="text-foreground">{plan.create.length} session{plan.create.length === 1 ? "" : "s"}</strong>
                              {" "}from {fmt(plan.create[0])} to {fmt(plan.create[plan.create.length - 1])} at {form.time}
                              {plan.closed.length ? ` · ${plan.closed.length} closed day${plan.closed.length === 1 ? "" : "s"} skipped` : ""}
                              . Dates that already have this class at {form.time} are skipped too.
                            </>}
                      </p>
                    </>
                  )}
                </div>
              );
            })()}
            <p className="text-xs text-muted-foreground">
              Teacher is saved on <strong>this session only</strong> (for per-teacher stats &amp; payroll). Location and capacity apply to this and future sessions of the same class. Capacity cannot go below the number of already-booked attendees.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditorOpen(false)}>Cancel</Button>
            <Button onClick={saveSession} disabled={saving}>
              {saving ? "Saving..." : editingId ? "Save changes" : repeat.on ? "Create sessions" : "Create session"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={attendeeOpen} onOpenChange={setAttendeeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingAttendeeId ? "Edit attendee" : "Add attendee"} — {selected?.classes?.title}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5 relative">
                <Label>Name *</Label>
                <Input
                  value={attendeeForm.name}
                  onChange={(e) => {
                    setAttendeeForm({ ...attendeeForm, name: e.target.value });
                    setShowContactList(true);
                    setLinkedPass(null);
                  }}
                  onFocus={() => setShowContactList(true)}
                  onBlur={() => setTimeout(() => setShowContactList(false), 150)}
                  placeholder="Start typing to find a past customer"
                  autoComplete="off"
                />
                {showContactList && contactMatches.length > 0 && (
                  <ul className="absolute z-50 top-full left-0 right-0 mt-1 max-h-60 overflow-auto rounded-md border border-border bg-popover shadow-md">
                    {contactMatches.map((c, i) => (
                      <li key={`${c.email ?? c.name}-${i}`}>
                        <button
                          type="button"
                          className="w-full text-left px-3 py-2 hover:bg-muted/60 transition-colors"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => applyContact(c)}
                        >
                          <span className="block text-sm font-medium text-foreground">{c.name}</span>
                          <span className="block text-xs text-muted-foreground truncate">
                            {[c.email, c.phone].filter(Boolean).join(" · ") || "no contact details on file"}
                          </span>
                          {c.membership && (
                            <span className="mt-0.5 inline-block rounded-full bg-spa-sage/15 px-2 py-0.5 text-[11px] font-medium text-spa-sage">
                              {c.membership.name_snapshot}
                              {c.membership.code ? ` · ${c.membership.code}` : ""}
                              {c.membership.is_unlimited ? " · Unlimited" : ` · ${c.membership.credits_remaining} left`}
                            </span>
                          )}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="space-y-1.5">
                <Label>Email</Label>
                <Input type="email" value={attendeeForm.email} onChange={(e) => setAttendeeForm({ ...attendeeForm, email: e.target.value })} placeholder="optional" />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Tipo de cliente{editingAttendeeId ? "" : " *"} <span className="font-normal text-muted-foreground">· va a Yoga Finance</span></Label>
              <select
                className="w-full text-sm rounded-md border border-input bg-background px-3 py-2"
                value={attendeeForm.label_id ?? ""}
                aria-label="Tipo de cliente"
                onChange={(e) => {
                  const id = e.target.value || null;
                  const d = attendeeDefaults(labels.find((l) => l.id === id)?.name);
                  // A matched pass/code already set the price and method: keep them.
                  const keep = codeLookup.status === "valid" || !!linkedPass;
                  setAttendeeForm((f) => ({ ...f, label_id: id, ...(d && !keep ? d : {}) }));
                }}
              >
                <option value="">— Elige —</option>
                {labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label>Phone</Label>
              <Input value={attendeeForm.phone} onChange={(e) => setAttendeeForm({ ...attendeeForm, phone: e.target.value })} placeholder="optional" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Price paid</Label>
                <Input
                  type="number"
                  min={0}
                  step="0.01"
                  value={attendeeForm.total_price}
                  onChange={(e) => setAttendeeForm({ ...attendeeForm, total_price: Number(e.target.value) || 0 })}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Payment status</Label>
                <select
                  className="w-full text-sm rounded-md border border-input bg-background px-3 py-2"
                  value={attendeeForm.payment_status}
                  onChange={(e) => setAttendeeForm({ ...attendeeForm, payment_status: e.target.value })}
                >
                  <option value="paid">Paid</option>
                  <option value="pending">Pending</option>
                  <option value="waived">Waived / comp</option>
                </select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Payment method</Label>
              <select
                className="w-full text-sm rounded-md border border-input bg-background px-3 py-2"
                value={attendeeForm.payment_method}
                onChange={(e) => {
                  const v = e.target.value;
                  setAttendeeForm((f) => ({
                    ...f,
                    payment_method: v,
                    total_price: v === "complimentary" ? 0 : f.total_price,
                    payment_status: v === "complimentary" ? "waived" : f.payment_status,
                  }));
                }}
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
                {/* An old booking paid some other way still shows its method. */}
                {attendeeForm.payment_method && !PAYMENT_METHODS.some((m) => m.value === attendeeForm.payment_method) && (
                  <option value={attendeeForm.payment_method}>{attendeeForm.payment_method}</option>
                )}
              </select>
              <YogaColumnHint method={attendeeForm.payment_method} status={attendeeForm.payment_status} price={attendeeForm.total_price} />
            </div>
            <div className="space-y-1.5">
              <Label>Redemption / coupon code (optional)</Label>
              <div className="flex gap-2">
                <Input
                  value={attendeeForm.coupon_code}
                  onChange={(e) => {
                    setAttendeeForm({ ...attendeeForm, coupon_code: e.target.value });
                    setCodeLookup({ status: "idle" });
                  }}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); lookupRedemptionCode(); } }}
                  placeholder="Coupon, gift card, or package ID"
                />
                <Button
                  type="button"
                  variant="outline"
                  onClick={lookupRedemptionCode}
                  disabled={codeLookup.status === "loading" || !attendeeForm.coupon_code.trim()}
                >
                  {codeLookup.status === "loading"
                    ? <Loader2 className="h-4 w-4 animate-spin" />
                    : <><Search className="h-4 w-4 mr-1" /> Validate</>}
                </Button>
              </div>
              {codeLookup.status === "valid" && (
                <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 px-3 py-2 text-xs flex items-start gap-2">
                  <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <div>
                    <p className="font-medium">{codeLookup.message}</p>
                    {codeLookup.detail && <p className="opacity-80 mt-0.5">{codeLookup.detail}</p>}
                  </div>
                </div>
              )}
              {codeLookup.status === "invalid" && (
                <div className="rounded-md border border-destructive/40 bg-destructive/10 text-destructive px-3 py-2 text-xs flex items-start gap-2">
                  <XCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                  <p className="font-medium">{codeLookup.message}</p>
                </div>
              )}
              <p className="text-[11px] text-muted-foreground">Validates against coupons, gift cards, and packages. Payment method and price auto-update when a code matches.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setAttendeeOpen(false)}>Cancel</Button>
            <Button onClick={submitAttendee} disabled={addingAttendee}>
              {addingAttendee ? "Saving..." : editingAttendeeId ? "Save changes" : "Add attendee"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

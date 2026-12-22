import { useState, useEffect, useRef } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Checkbox } from "@/components/ui/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CalendarDays, ClipboardList, Pencil, Trash2, CreditCard, Eye, EyeOff, Copy, Ban, Link2 as LinkIcon, UserRound, UsersRound, Sparkles, Clock, MapPin, Palette, StickyNote } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { parseCharge, type CalendarBooking } from "./calendarUtils";
import { normalizeLinkInput, sanitizeLinkLabel } from "../LinkifiedText";
import { AccountingFields, CalledToggle, accountingMissing, callChoice, mergeOptions, netOfIva, useAccountingSuggestions } from "./AccountingFields";
import { FormSection, SubHeading, DurationChip } from "./FormParts";
import { format, parseISO } from "date-fns";
import { bodyZoneNames, bodyZoneExtraLabel } from "@/components/booking/BodyZoneSelector";
import { spaLocalToInstant, spaLocalParts } from "@/lib/businessHours";
// Two decimals, like the cancellation email reception will get: $65.50, not $66.
import { formatUsd } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { appointmentStart, cancellationFee, cancellationWindow } from "@/lib/cancellationPolicy";

/** A datetime-local value ("YYYY-MM-DDTHH:mm") in Costa Rica time, whatever
 *  the browser's own timezone — and back. */
const toSpaInput = (d: Date) => {
  const p = spaLocalParts(d);
  return `${p.year}-${String(p.month0 + 1).padStart(2, "0")}-${String(p.day).padStart(2, "0")}T${p.hhmm}`;
};
const fromSpaInput = (v: string): Date | null => {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? spaLocalToInstant(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : null;
};

const spaDateTime = (iso: string | Date) =>
  new Date(iso).toLocaleString("en-US", {
    weekday: "short", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZone: "America/Costa_Rica",
  });

type CardOnFile = { card_brand: string | null; card_last4: string | null; card_expiry: string | null; cardholder_name: string | null };

/** "HH:MM" + minutes → "HH:MM" (same day, clamped). */
function addMinutesHHMM(hhmm: string, mins: number): string {
  const [h, m] = (hhmm || "09:00").split(":").map(Number);
  const total = (h || 0) * 60 + (m || 0) + (mins || 0);
  const hh = Math.floor(total / 60) % 24;
  const mm = ((total % 60) + 60) % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

/** Minutes between two "HH:MM" (same day). */
function minutesBetween(startHHMM: string, endHHMM: string): number {
  const [sh, sm] = (startHHMM || "0:0").split(":").map(Number);
  const [eh, em] = (endHHMM || "0:0").split(":").map(Number);
  return (eh * 60 + em) - (sh * 60 + sm);
}

// ---- Readable intake-form rendering (named body areas, not raw ids) ----
const INTAKE_MEANINGLESS = new Set(["", "none", "nothing", "n/a", "na"]);
const isMeaningful = (v: unknown) =>
  typeof v === "string" && !INTAKE_MEANINGLESS.has(v.trim().toLowerCase());

const PERSON_FIELDS: [string, string][] = [
  ["allergies", "Allergies"],
  ["medications", "Medications"],
  ["health_conditions", "Health conditions"],
  ["recent_surgeries", "Recent surgeries"],
  ["skin_conditions", "Skin conditions"],
  ["additional_notes", "Notes"],
];

function IntakeRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-xs">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="text-foreground text-right">{value}</span>
    </div>
  );
}

const prettifyKey = (k: string) => k.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

function IntakePerson({ p, title }: { p: any; title?: string }) {
  if (!p || typeof p !== "object") return null;
  const rows = PERSON_FIELDS.filter(([k]) => isMeaningful(p[k]));
  const contact = [p.emergency_contact_name, p.emergency_contact_phone].filter(Boolean).join(" · ");
  // Admin-defined extra questions are stored under `custom`.
  const customRows =
    p.custom && typeof p.custom === "object"
      ? Object.entries(p.custom).filter(([, v]) => v === true || isMeaningful(v))
      : [];
  const nothing = rows.length === 0 && !p.pregnancy && !p.blood_pressure_issues && !contact && customRows.length === 0;
  return (
    <div className="space-y-1">
      {title && (
        <p className="text-xs font-semibold text-foreground">
          {title}{p.guest_name ? ` — ${p.guest_name}` : ""}
        </p>
      )}
      {p.pregnancy && <IntakeRow label="Pregnancy" value="Yes" />}
      {p.blood_pressure_issues && <IntakeRow label="Blood pressure issues" value="Yes" />}
      {rows.map(([k, l]) => <IntakeRow key={k} label={l} value={String(p[k])} />)}
      {customRows.map(([k, v]) => <IntakeRow key={k} label={prettifyKey(k)} value={v === true ? "Yes" : String(v)} />)}
      {contact && <IntakeRow label="Emergency contact" value={contact} />}
      {nothing && <p className="text-xs text-muted-foreground">No health notes provided.</p>}
    </div>
  );
}

function IntakeView({ intake, category, serviceTitle }: { intake: any; category: string | null; serviceTitle: string | null }) {
  if (!intake || typeof intake !== "object") return null;
  const zones = bodyZoneNames(category, serviceTitle, intake.body_zones);
  const extras: Record<string, boolean> = intake.body_zone_extras || {};
  const activeExtras = Object.entries(extras).filter(([, v]) => v);
  return (
    <div className="border border-border rounded-lg p-3 space-y-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Intake form</p>
      {zones.length > 0 && (
        <div>
          <p className="text-xs font-semibold text-foreground mb-1">Focus areas</p>
          <div className="flex flex-wrap gap-1">
            {zones.map((z, i) => (
              <span key={i} className="rounded-full bg-spa-sage/15 text-spa-sage text-[11px] px-2 py-0.5">{z}</span>
            ))}
          </div>
        </div>
      )}
      {activeExtras.map(([k]) => (
        <IntakeRow key={k} label={bodyZoneExtraLabel(category, serviceTitle, k)} value="Yes" />
      ))}
      {intake.is_couples ? (
        <>
          <IntakePerson p={intake.person1} title="Person 1" />
          <IntakePerson p={intake.person2} title="Person 2" />
        </>
      ) : (
        <IntakePerson p={intake} />
      )}
    </div>
  );
}

interface BookingEditModalProps {
  booking: CalendarBooking | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: () => void;
  services: { id: string; title: string; category: string; type: string | null; duration_minutes: number; price: number }[];
  /** Called with the new booking's id after Duplicate, so the caller can open it. */
  onDuplicated?: (newBookingId: string) => void;
  /** View-only (the viewer role): every field shown, nothing editable. */
  readOnly?: boolean;
  /** The whole booking from get_treatment_booking_detail, for a viewer who
   *  cannot read the bookings or card tables directly. */
  detail?: any;
}

/** A footer action: icon over its name on a phone, icon beside it on desktop. */
const FOOTER_ACTION = "h-auto min-w-0 flex-col gap-0.5 whitespace-normal px-1.5 py-1.5 text-[11px] leading-tight sm:h-9 sm:flex-row sm:gap-1 sm:min-w-fit sm:shrink-0 sm:whitespace-nowrap sm:px-3 sm:py-2 sm:text-sm";

export function BookingEditModal({ booking, open, onOpenChange, onSaved, services, onDuplicated, readOnly = false, detail = null }: BookingEditModalProps) {
  const [form, setForm] = useState({
    title: "",
    guest_name: "",
    guest_email: "",
    guest_phone: "",
    booking_date: "",
    booking_time: "",
    service_id: "",
    status: "pending",
    notes: "",
    total_price: "",
    room_id: "",
    end_time: "",
    offsite_location: "",
    blocks_availability: false,
    group_id: "",
  });
  const [saving, setSaving] = useState(false);
  const [rooms, setRooms] = useState<{ id: string; name: string; forbidden_categories: string[] }[]>([]);
  // Internal sub-calendars (groups) — assigning one colors the booking.
  const [groups, setGroups] = useState<{ id: string; name: string; color: string }[]>([]);
  useEffect(() => {
    supabase.from("rooms").select("id, name, forbidden_categories").eq("is_active", true).order("name")
      .then(({ data }) => setRooms((data as any[])?.map((r) => ({ ...r, forbidden_categories: r.forbidden_categories ?? [] })) ?? []));
    supabase.from("calendar_groups").select("id, name, color").order("sort_order")
      .then(({ data }) => setGroups((data as any[]) ?? []));
  }, []);
  // A room can't host some service categories (e.g. Room 1 has no shower, so no
  // body wraps/facials). Match the availability + create-booking rule: compare
  // the selected service's category (lowercased) against the room's list.
  const selectedCategory = (services.find((s) => s.id === form.service_id)?.category ?? "").toLowerCase();
  const roomForbidden = (r: { forbidden_categories: string[] }) =>
    !!selectedCategory && r.forbidden_categories.map((c) => c.toLowerCase()).includes(selectedCategory);
  // Card on file — masked by default; the full number is fetched on demand
  // through an admin-only, audited RPC.
  const [card, setCard] = useState<CardOnFile | null>(null);
  // The fee depends on when the guest's cancellation request arrived, measured
  // against the appointment: more than 48 hours before it is 50%, inside those
  // 48 hours 100%. Reception may process a request later than it came in, so
  // they give the time it arrived and the fee is computed from that — then
  // they can still change it (a cancellation on our side, say).
  const [timing, setTiming] = useState<{
    created_at: string;
    start_time: string | null;
    notification_sent_at: string | null;
    cancelled_at: string | null;
    cancellation_fee_percent: number | null;
    cancellation_requested_at: string | null;
  } | null>(null);
  const [feePercent, setFeePercent] = useState<string>("");
  // Set once reception picks a fee by hand; until then it follows the policy.
  const [feeTouched, setFeeTouched] = useState(false);
  const [requestedAt, setRequestedAt] = useState<string>("");
  const [tab, setTab] = useState("details");
  // Which sections the user opened / closed (else each one's default). A save
  // error opens the section with the field to fix, so it is in sight.
  const [openParts, setOpenParts] = useState<Record<string, boolean>>({});
  const part = (name: string, byDefault: boolean) => ({
    open: openParts[name] ?? byDefault,
    onOpenChange: (v: boolean) => setOpenParts((o) => ({ ...o, [name]: v })),
  });
  const showPart = (name: string) => setOpenParts((o) => ({ ...o, [name]: true }));
  // Booking details, each in its own field (who booked, confirmed, commission,
  // link). Loaded here from the booking itself, whoever opened the modal; until
  // they are loaded, Save leaves them untouched.
  const emptyDetails = {
    charge_amount: "", booked_by: "", confirmed_by: "", commission_to: "", link_url: "", link_label: "",
    treatment_label: "", therapist: "", therapist2: "", call_type: "", call_place: "",
    therapist_called: false, therapist2_called: false,
  };
  const [details, setDetails] = useState(emptyDetails);
  const [detailsLoaded, setDetailsLoaded] = useState(false);
  const accSuggest = useAccountingSuggestions(open && !readOnly);
  const setDetail = (k: keyof typeof emptyDetails) => (e: { target: { value: string } }) =>
    setDetails((d) => ({ ...d, [k]: e.target.value }));
  const [suggest, setSuggest] = useState<Record<"booked_by" | "confirmed_by" | "commission_to" | "link_label", string[]>>({
    booked_by: [], confirmed_by: [], commission_to: [], link_label: [],
  });
  const cancelPanelRef = useRef<HTMLDivElement>(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [revealing, setRevealing] = useState(false);

  // Who is looking. A coordinator may reschedule and cancel; the
  // treatment_admin role (Susana) also lets them change service, room and
  // price, reveal the card and duplicate, as an admin does. The database
  // enforces the same split; this only keeps the form honest about it.
  const [myRoles, setMyRoles] = useState<string[] | null>(null);
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const uid = data.user?.id;
      if (!uid) { setMyRoles([]); return; }
      supabase.from("user_roles").select("role").eq("user_id", uid)
        .then(({ data: rows }) => setMyRoles(((rows as any[]) ?? []).map((r) => String(r.role))));
    });
  }, []);
  const fullAdmin = !!myRoles?.some((r) => r === "super_admin" || r === "manager");
  const treatmentAdmin = !!myRoles?.includes("treatment_admin");
  // Until the roles load, assume the form is editable rather than flash it
  // disabled for an admin; a coordinator sees the limits a moment later.
  const canEditAll = !readOnly && (myRoles === null || fullAdmin || treatmentAdmin);
  const canRevealCard = !readOnly && (fullAdmin || treatmentAdmin);
  const canDuplicate = !readOnly && (fullAdmin || treatmentAdmin);

  useEffect(() => {
    setTiming(null);
    setFeePercent("");
    setFeeTouched(false);
    setRequestedAt("");
    setTab("details");
    setOpenParts({});
    setDetails(emptyDetails);
    setDetailsLoaded(false);
    if (!booking) return;
    const fill = (row: any) => {
      setDetails({
        charge_amount: row?.charge_amount != null ? String(row.charge_amount) : "",
        booked_by: row?.booked_by ?? "", confirmed_by: row?.confirmed_by ?? "", commission_to: row?.commission_to ?? "",
        link_url: row?.link_url ?? "", link_label: row?.link_label ?? "",
        treatment_label: row?.treatment_label ?? "", therapist: row?.therapist ?? "", therapist2: row?.therapist2 ?? "",
        // Not set yet: a room means the treatment is at the Spa, no room with a
        // place means outside (copied as the place).
        call_type: row?.call_type ?? (readOnly ? "" : booking.room_id ? "on" : booking.offsite_location ? "out" : ""),
        call_place: row?.call_place ?? (!readOnly && !row?.call_type && !booking.room_id ? (booking.offsite_location ?? "") : ""),
        therapist_called: !!row?.therapist_called, therapist2_called: !!row?.therapist2_called,
      });
      setDetailsLoaded(!!row);
    };
    // A viewer cannot read the bookings table; the calendar hands over the
    // whole row from get_treatment_booking_detail instead.
    if (detail) { setTiming(detail as any); fill(detail); return; }
    // The calendar loads bookings through several different queries; asking
    // for these few columns here keeps every one of them working unchanged.
    supabase
      .from("bookings")
      .select("created_at, start_time, notification_sent_at, cancelled_at, cancellation_fee_percent, cancellation_requested_at, booked_by, confirmed_by, commission_to, link_url, link_label, charge_amount, treatment_label, therapist, therapist2, call_type, call_place, therapist_called, therapist2_called" as any)
      .eq("id", booking.id)
      .maybeSingle()
      .then(({ data }) => {
        const t = (data as any) ?? null;
        setTiming(t);
        fill(t);
        if (t?.cancellation_fee_percent != null) {
          setFeePercent(String(t.cancellation_fee_percent));
          setFeeTouched(true);
        }
        if (t?.cancellation_requested_at) setRequestedAt(toSpaInput(new Date(t.cancellation_requested_at)));
      });
  }, [booking, detail]);

  // What the policy says for a request received at `requestedAt`.
  const startsAt = booking
    ? appointmentStart({ start_time: timing?.start_time ?? null, booking_date: booking.booking_date, booking_time: booking.booking_time })
    : null;
  const policy = startsAt ? cancellationWindow(startsAt, fromSpaInput(requestedAt) ?? new Date()) : null;
  const cancellingNow = !!booking && form.status === "cancelled" && booking.status !== "cancelled";

  // Opening a cancellation: the request time starts at now, and the fee
  // follows the policy for that time until reception picks one by hand.
  useEffect(() => {
    if (!cancellingNow) return;
    if (!requestedAt) { setRequestedAt(toSpaInput(new Date())); return; }
    if (!feeTouched && policy) setFeePercent(String(policy.percent));
  }, [cancellingNow, requestedAt, feeTouched, policy?.percent]);

  const startCancellation = () => {
    setForm((f) => ({ ...f, status: "cancelled" }));
    setTab("details");
    requestAnimationFrame(() => cancelPanelRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  useEffect(() => {
    if (!open || readOnly) return;
    const cols = "booked_by, confirmed_by, commission_to, link_label";
    Promise.all([
      supabase.from("bookings").select(cols as any).or("booked_by.not.is.null,confirmed_by.not.is.null,commission_to.not.is.null,link_label.not.is.null").order("created_at", { ascending: false }).limit(300),
      supabase.from("admin_calendar_entries").select(cols as any).or("booked_by.not.is.null,confirmed_by.not.is.null,commission_to.not.is.null,link_label.not.is.null").order("created_at", { ascending: false }).limit(300),
    ]).then((res) => {
      const rows = res.flatMap((r) => ((r.data as any[]) ?? []));
      const used = (k: string) => {
        const seen = new Map<string, string>();
        for (const r of rows) { const v = String(r[k] ?? "").trim(); if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v); }
        return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
      };
      setSuggest({ booked_by: used("booked_by"), confirmed_by: used("confirmed_by"), commission_to: used("commission_to"), link_label: used("link_label") });
    });
  }, [open, readOnly]);

  useEffect(() => {
    setCard(null);
    setRevealed(null);
    if (!booking) return;
    if (detail) { setCard((detail.card as CardOnFile) ?? null); return; }
    supabase
      .from("booking_card_authorizations")
      .select("card_brand, card_last4, card_expiry, cardholder_name")
      .eq("booking_id", booking.id)
      .maybeSingle()
      .then(({ data }) => setCard((data as CardOnFile) ?? null));
  }, [booking, detail]);

  const revealCard = async () => {
    if (!booking) return;
    setRevealing(true);
    try {
      const { data, error } = await supabase.rpc("reveal_card_authorization", { _booking_id: booking.id });
      if (error) throw error;
      const num = (data as any)?.card_number as string | undefined;
      if (!num) { toast.error("No card on file"); return; }
      setRevealed(num);
    } catch (e: any) {
      toast.error(e.message ?? "Could not reveal card");
    } finally {
      setRevealing(false);
    }
  };

  useEffect(() => {
    if (booking) {
      setForm({
        title: booking.title || "",
        guest_name: booking.guest_name || "",
        guest_email: booking.guest_email || "",
        guest_phone: booking.guest_phone || "",
        booking_date: booking.booking_date,
        booking_time: booking.booking_time?.slice(0, 5) || "",
        service_id: booking.service_id || "",
        status: booking.status,
        notes: booking.notes || "",
        total_price: booking.total_price?.toString() || "",
        room_id: booking.room_id || "",
        // Shown as an end-time picker; derived from start + the service length.
        end_time: addMinutesHHMM(booking.booking_time?.slice(0, 5) || "09:00", booking.duration_minutes || 60),
        offsite_location: booking.offsite_location || "",
        blocks_availability: booking.blocks_availability ?? false,
        group_id: booking.group_id || "",
      });
    }
  }, [booking]);

  const update = (key: string, value: string) => setForm((f) => ({ ...f, [key]: value }));

  async function handleSave() {
    if (!booking) return;
    // Guard: never save a booking into a room that can't host its service
    // category (e.g. a body wrap in a room with no shower).
    const chosenRoom = rooms.find((r) => r.id === form.room_id);
    if (chosenRoom && roomForbidden(chosenRoom)) {
      showPart("where");
      toast.error(`${chosenRoom.name} can't host this service. Please pick another room.`);
      return;
    }
    if (form.booking_time && form.end_time && minutesBetween(form.booking_time, form.end_time) <= 0) {
      showPart("when");
      toast.error("End time must be after the start time.");
      return;
    }
    const cancelling = form.status === "cancelled" && booking.status !== "cancelled";
    if (cancelling && feePercent === "") {
      toast.error("Choose the cancellation fee: 50%, 100% or no charge.");
      return;
    }
    const charge = parseCharge(details.charge_amount);
    if (charge === undefined) {
      showPart("details");
      toast.error("Cobrar: escribe solo el monto, por ejemplo 131 o 131.50");
      return;
    }
    const detailLink = details.link_url.trim() ? normalizeLinkInput(details.link_url) : null;
    if (details.link_url.trim() && !detailLink) {
      showPart("details");
      toast.error("Link: escribe una dirección web válida (https://…)");
      return;
    }
    const requestInstant = fromSpaInput(requestedAt);
    if (cancelling && (!requestInstant || requestInstant.getTime() > Date.now() + 5 * 60_000)) {
      toast.error("Enter when the cancellation request was received — it cannot be in the future.");
      return;
    }
    setSaving(true);
    const selectedService = services.find((s) => s.id === form.service_id);
    // Keep the timestamptz slot in sync with the edited start/end times, so
    // website availability and the calendar reflect a reschedule correctly.
    let start_time: string | null = null;
    let end_time: string | null = null;
    if (form.booking_date && form.booking_time && form.end_time) {
      const [y, m, d] = form.booking_date.split("-").map(Number);
      const [sh, sm] = form.booking_time.split(":").map(Number);
      const [eh, em] = form.end_time.split(":").map(Number);
      start_time = spaLocalToInstant(y, m - 1, d, sh, sm).toISOString();
      end_time = spaLocalToInstant(y, m - 1, d, eh, em).toISOString();
    }
    const { error } = await supabase
      .from("bookings")
      .update({
        title: form.title.trim() || null,
        guest_name: form.guest_name || null,
        guest_email: form.guest_email || null,
        guest_phone: form.guest_phone || null,
        booking_date: form.booking_date,
        booking_time: form.booking_time + ":00",
        service_id: form.service_id || null,
        status: form.status,
        notes: form.notes || null,
        total_price: form.total_price ? parseFloat(form.total_price) : selectedService?.price || null,
        room_id: form.room_id || null,
        // Off-site place only applies when there's no room; block flag lets a
        // booking hide all website availability during its time.
        offsite_location: form.room_id ? null : (form.offsite_location.trim() || null),
        blocks_availability: form.blocks_availability,
        group_id: form.group_id || null,
        start_time,
        end_time,
        // Booking details — only once they were read, so a slow load can never blank them.
        ...(detailsLoaded
          ? ({
              charge_amount: charge,
              booked_by: details.booked_by.trim() || null,
              confirmed_by: details.confirmed_by.trim() || null,
              commission_to: details.commission_to.trim() || null,
              link_url: detailLink,
              link_label: detailLink ? (sanitizeLinkLabel(details.link_label) || null) : null,
              // Contabilidad: treatment name, who and where (the database passes it on).
              treatment_label: details.treatment_label.trim() || null,
              therapist: details.therapist.trim() || null,
              therapist2: details.therapist.trim() ? (details.therapist2.trim() || null) : null,
              call_type: details.call_type === "on" || details.call_type === "out" ? details.call_type : null,
              call_place: details.call_type === "out" ? (details.call_place.trim() || null) : null,
              therapist_called: !!details.therapist.trim() && details.therapist_called,
              therapist2_called: !!(details.therapist.trim() && details.therapist2.trim()) && details.therapist2_called,
            } as any)
          : {}),
        // Saved with the status change, so the cancellation email the database
        // sends on that change already knows what to tell the guest. (Cast: the
        // generated types predate the column.)
        ...(form.status === "cancelled" && feePercent !== ""
          ? ({
              cancellation_fee_percent: Number(feePercent),
              ...(requestInstant ? { cancellation_requested_at: requestInstant.toISOString() } : {}),
            } as any)
          : {}),
      })
      .eq("id", booking.id);
    setSaving(false);
    if (error) {
      toast.error(error.message || "Failed to update booking");
    } else {
      toast.success(cancelling ? "Appointment cancelled — the cancellation emails are on their way." : "Booking updated");
      onOpenChange(false);
      onSaved();
    }
  }

  async function handleDuplicate() {
    if (!booking) return;
    setSaving(true);
    try {
      const { data, error } = await supabase.rpc("duplicate_booking", { _booking_id: booking.id });
      if (error) throw error;
      const newId = data as string;
      toast.success("Booking duplicated — set the new date, time and room.");
      onOpenChange(false);
      onSaved();
      if (newId && onDuplicated) onDuplicated(newId);
    } catch (e: any) {
      toast.error(e.message ?? "Could not duplicate booking");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!booking || !confirm("Move this booking to the trash? You can restore it within 30 days.")) return;
    // Soft delete: snapshots the booking (and its card) into the 30-day trash,
    // then removes it — so it can be restored from the Trash tab.
    const { error } = await supabase.rpc("soft_delete_booking" as any, { _booking_id: booking.id });
    if (error) {
      toast.error(error.message || "Failed to delete");
    } else {
      toast.success("Moved to trash — restorable for 30 days");
      onOpenChange(false);
      onSaved();
    }
  }

  if (!booking) return null;

  const service = services.find((s) => s.id === form.service_id);
  const lengthMin = minutesBetween(form.booking_time, form.end_time);
  // What Contabilidad will call the treatment: the name typed here, else the service's.
  const accTreatment = details.treatment_label.trim() || accSuggest.service_map[form.service_id] || "";
  const whenLine = form.booking_date
    ? `${format(parseISO(form.booking_date), "EEE d MMM yyyy")}${form.booking_time ? ` · ${form.booking_time}–${form.end_time}` : ""}`
    : "";
  // One line per closed section, so a closed part still says what is in it.
  const join = (parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" · ");
  const calendarLine = join([
    form.title.trim() || "Título automático",
    groups.find((g) => g.id === form.group_id)?.name ?? "Color por estado",
  ]);
  const clientLine = join([form.guest_name.trim(), form.guest_phone.trim(), form.guest_email.trim()]);
  const serviceLine = join([
    service?.title || booking.service_title,
    form.status,
    form.total_price !== "" && `$${form.total_price}`,
  ]);
  const roomName = rooms.find((r) => r.id === form.room_id)?.name;
  const whereLine = join([
    form.room_id ? roomName : `Off-site${form.offsite_location.trim() ? ` — ${form.offsite_location.trim()}` : ""}`,
    form.blocks_availability && "Bloquea el website",
  ]);
  const detailsLine = join([
    [details.therapist.trim(), details.therapist.trim() && details.therapist2.trim()].filter(Boolean).join(" + "),
    callChoice(details) === "on" ? "On Call" : callChoice(details) === "out" ? `Out Call${details.call_place.trim() ? ` (${details.call_place.trim()})` : ""}` : "",
    details.booked_by.trim() && `Reservó ${details.booked_by.trim()}`,
    details.commission_to.trim() && `Comisiona ${details.commission_to.trim()}`,
    details.charge_amount.trim() && `Cobrar $${details.charge_amount.trim()}`,
  ]);
  const setRoom = (v: string) => {
    update("room_id", v);
    // The room says where the treatment is (Contabilidad): a room = en el Spa,
    // no room = afuera, with the off-site place.
    setDetails((d) => ({
      ...d,
      call_type: v ? "on" : "out",
      call_place: !v && !d.call_place.trim() ? form.offsite_location : d.call_place,
    }));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl gap-0 p-0 md:max-w-[46rem]">
        <DialogHeader className="sticky top-0 z-10 space-y-1.5 border-b border-border bg-background px-5 pb-3 pt-5 pr-12 text-left">
          <DialogTitle className="font-heading flex items-center gap-2">
            {readOnly ? <><Eye className="h-4 w-4" /> Booking details</> : <><Pencil className="h-4 w-4" /> Edit Booking</>}
          </DialogTitle>
          <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            <span className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-semibold text-foreground/80">Website</span>
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium capitalize text-foreground/80">{form.status}</span>
            {form.guest_name && <span className="font-medium text-foreground">{form.guest_name}</span>}
            {(service?.title || booking.service_title) && <><span aria-hidden>·</span><span>{service?.title || booking.service_title}</span></>}
            {whenLine && <><span aria-hidden>·</span><span>{whenLine}</span></>}
          </p>
        </DialogHeader>
        <div className="px-5 py-4">
          <Tabs value={tab} onValueChange={setTab} className="w-full">
            <TabsList className="w-full grid grid-cols-2">
              <TabsTrigger value="details" className="text-xs gap-1"><CalendarDays className="h-3 w-3" /> Details</TabsTrigger>
              <TabsTrigger value="intake" className="text-xs gap-1"><ClipboardList className="h-3 w-3" /> Intake form</TabsTrigger>
            </TabsList>

            <TabsContent value="details" className="mt-4">
              <fieldset disabled={readOnly} className="space-y-4 min-w-0 border-0 p-0 m-0">
              {/* Order: what it looks like on the calendar first, then who, what,
                  when and where; the long parts (Detalles, card, notes) start
                  closed with a one-line summary so the window stays short.
                  View-only: everything open (the fieldset disables the toggles). */}
              <FormSection icon={Palette} title="On the calendar" summary={calendarLine}>
                <div className="space-y-1.5">
                  <Label className="text-xs">Title <span className="text-muted-foreground">(optional — shown on the calendar)</span></Label>
                  <Input
                    value={form.title}
                    onChange={(e) => update("title", e.target.value)}
                    placeholder={booking?.guest_name && booking?.service_title ? `${booking.guest_name} — ${booking.service_title}` : "Custom calendar label"}
                    className="h-9 text-sm"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">Sub-calendar <span className="text-muted-foreground">(sets the color on the calendar)</span></Label>
                  <Select value={form.group_id || "none"} onValueChange={(v) => update("group_id", v === "none" ? "" : v)}>
                    <SelectTrigger className="h-9 text-sm"><SelectValue placeholder="Color by status" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">Default (color by status)</SelectItem>
                      {groups.map((g) => (
                        <SelectItem key={g.id} value={g.id}>
                          <span className="inline-flex items-center gap-2">
                            <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: g.color }} />
                            {g.name}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </FormSection>

              <FormSection icon={UserRound} title="Client" summary={clientLine}>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Name</Label>
                    <Input value={form.guest_name} onChange={(e) => update("guest_name", e.target.value)} className="h-9 text-sm" />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Phone</Label>
                    <Input value={form.guest_phone} onChange={(e) => update("guest_phone", e.target.value)} className="h-9 text-sm" />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label className="text-xs">Email</Label>
                    <Input value={form.guest_email} onChange={(e) => update("guest_email", e.target.value)} className="h-9 text-sm" />
                  </div>
                </div>
              </FormSection>

              <FormSection icon={Sparkles} title="Service" summary={serviceLine}>
                <div className="space-y-1.5">
                  <Label className="text-xs">Service</Label>
                  <Select value={form.service_id} onValueChange={(v) => update("service_id", v)} disabled={!canEditAll}>
                    <SelectTrigger className="h-9 text-sm"><SelectValue placeholder="Select service" /></SelectTrigger>
                    <SelectContent>
                      {services.map((s) => (
                        <SelectItem key={s.id} value={s.id}>{s.title}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {!readOnly && !canEditAll && (
                    <p className="text-[11px] text-muted-foreground">Service, room and price can only be changed by an admin.</p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Status</Label>
                    <Select value={form.status} onValueChange={(v) => update("status", v)}>
                      <SelectTrigger className="h-9 text-sm"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {["pending", "confirmed", "paid", "completed", "cancelled"].map((s) => (
                          <SelectItem key={s} value={s} className="capitalize">{s}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Price ($)</Label>
                    <Input type="number" value={form.total_price} onChange={(e) => update("total_price", e.target.value)} disabled={!canEditAll} className="h-9 text-sm" />
                  </div>
                </div>
              </FormSection>

              {form.status === "cancelled" && booking && (() => {
                const total = form.total_price ? parseFloat(form.total_price) : booking.total_price;
                const already = booking.status === "cancelled";
                // Mirrors the database trigger: the team hears about every real
                // booking; the guest only if they were emailed a confirmation.
                const emailsTeam = ["confirmed", "paid"].includes(booking.status) || !!timing?.notification_sent_at;
                const emailsGuest = !!timing?.notification_sent_at && !!form.guest_email;
                const overridden = !!policy && feePercent !== "" && Number(feePercent) !== policy.percent;
                return (
                  <div ref={cancelPanelRef} className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 space-y-2.5">
                    <p className="text-xs font-semibold text-foreground">{already ? "Cancelled" : "Cancel this appointment"}</p>
                    {timing && startsAt && policy ? (
                      <div className="text-xs text-muted-foreground leading-relaxed space-y-0.5">
                        <p>Booked on <strong className="text-foreground">{spaDateTime(timing.created_at)}</strong></p>
                        <p>Appointment <strong className="text-foreground">{spaDateTime(startsAt)}</strong></p>
                        <p>
                          48-hour mark <strong className="text-foreground">{spaDateTime(policy.fullChargeFrom)}</strong>
                          {" "}— a request received before it is 50%, from it on 100%.
                        </p>
                        {already && timing.cancellation_requested_at && (
                          <p>Request received {spaDateTime(timing.cancellation_requested_at)}</p>
                        )}
                        {already && timing.cancelled_at && <p>Cancelled on {spaDateTime(timing.cancelled_at)}</p>}
                      </div>
                    ) : (
                      <p className="text-xs text-muted-foreground">Loading booking times…</p>
                    )}
                    {!already && (
                      <div className="space-y-1.5">
                        <Label className="text-xs">Cancellation request received (Costa Rica time) *</Label>
                        <Input
                          type="datetime-local"
                          value={requestedAt}
                          onChange={(e) => setRequestedAt(e.target.value)}
                          className="h-9 text-sm"
                        />
                        <p className="text-[11px] text-muted-foreground">
                          When the guest's email or message reached you. Leave it as now if they are cancelling right now.
                        </p>
                      </div>
                    )}
                    {!already && policy && (
                      <p className="text-xs text-foreground">
                        {policy.withinWindow
                          ? <>Received within the 48 hours before the appointment → policy: <strong>100% ({formatUsd(cancellationFee(total, 100))})</strong></>
                          : <>Received more than 48 hours before the appointment → policy: <strong>50% ({formatUsd(cancellationFee(total, 50))})</strong></>}
                      </p>
                    )}
                    <div className="space-y-1.5">
                      <Label className="text-xs">Cancellation fee {already ? "" : "*"}</Label>
                      <Select value={feePercent} onValueChange={(v) => { setFeePercent(v); setFeeTouched(true); }}>
                        <SelectTrigger className="h-9 text-sm"><SelectValue placeholder="Choose the fee" /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="50">50% — {formatUsd(cancellationFee(total, 50))}</SelectItem>
                          <SelectItem value="100">100% — {formatUsd(cancellationFee(total, 100))}</SelectItem>
                          <SelectItem value="0">No charge</SelectItem>
                        </SelectContent>
                      </Select>
                      {!already && overridden && (
                        <p className="text-[11px] text-amber-700 leading-relaxed">
                          This is not what the policy gives ({policy!.percent}%). Fine if the cancellation is on our side
                          or you agreed otherwise with the guest.{" "}
                          <button type="button" className="underline underline-offset-2" onClick={() => setFeeTouched(false)}>
                            Use the policy
                          </button>
                        </p>
                      )}
                      {already && (
                        <p className="text-[11px] text-muted-foreground">Changing the fee now does not send a new email.</p>
                      )}
                    </div>
                    {!already && (
                      <p className="text-[11px] text-muted-foreground leading-relaxed">
                        {emailsTeam
                          ? <>Confirming emails the cancellation {emailsGuest ? "to the guest and " : ""}to the team{!emailsGuest && " (the guest never received a confirmation email, so they are not emailed)"}.</>
                          : <>No email is sent for this booking — it was never confirmed.</>}
                        {" "}To remove a duplicate or test booking without emailing anyone, use Delete instead.
                      </p>
                    )}
                  </div>
                );
              })()}

              <FormSection icon={Clock} title="When" summary={whenLine} {...part("when", true)}>
                <div className="space-y-1.5">
                  <Label className="text-xs">Date</Label>
                  <Input type="date" value={form.booking_date} onChange={(e) => update("booking_date", e.target.value)} className="h-9 text-sm" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Start</Label>
                    <Input
                      type="time"
                      value={form.booking_time}
                      onChange={(e) => {
                        const newStart = e.target.value;
                        // Drag the end along so the appointment keeps its length.
                        setForm((f) => {
                          const dur = minutesBetween(f.booking_time, f.end_time);
                          return { ...f, booking_time: newStart, end_time: dur > 0 ? addMinutesHHMM(newStart, dur) : f.end_time };
                        });
                      }}
                      className="h-9 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">End</Label>
                    <Input type="time" value={form.end_time} onChange={(e) => update("end_time", e.target.value)} className="h-9 text-sm" />
                  </div>
                </div>
                {form.booking_time && form.end_time && (
                  lengthMin > 0
                    ? <p className="-mt-1"><DurationChip mins={lengthMin} /></p>
                    : <p className="text-[11px] text-destructive">End must be after start</p>
                )}
              </FormSection>

              <FormSection icon={MapPin} title="Where" summary={whereLine} {...part("where", readOnly)}>
                <div className="space-y-1.5">
                  <Label className="text-xs">Room</Label>
                  <Select value={form.room_id || "none"} onValueChange={(v) => setRoom(v === "none" ? "" : v)} disabled={!canEditAll}>
                    <SelectTrigger className="h-9 text-sm"><SelectValue placeholder="No room" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">No room / off-site</SelectItem>
                      {rooms.map((r) => {
                        const forbidden = roomForbidden(r);
                        return (
                          <SelectItem key={r.id} value={r.id} disabled={forbidden}>
                            {r.name}{forbidden ? " — not suitable for this service" : ""}
                          </SelectItem>
                        );
                      })}
                    </SelectContent>
                  </Select>
                  {form.room_id && roomForbidden(rooms.find((r) => r.id === form.room_id) ?? { forbidden_categories: [] }) && (
                    <p className="text-[11px] text-destructive">This room can't host this service (e.g. no shower). Pick another room.</p>
                  )}
                </div>
                {/* Off-site place only makes sense with no room (at-your-location visits). */}
                {!form.room_id && (
                  <div className="space-y-1.5">
                    <Label className="text-xs">Off-site location <span className="text-muted-foreground">(where — hotel, villa, address)</span></Label>
                    <Input
                      value={form.offsite_location}
                      onChange={(e) => {
                        const v = e.target.value;
                        // Keep the Contabilidad place in step while it still matches.
                        setDetails((d) => (d.call_type === "out" && d.call_place === form.offsite_location ? { ...d, call_place: v } : d));
                        update("offsite_location", v);
                      }}
                      placeholder="e.g. Tree House · Villa Grace, La Reserva…"
                      className="h-9 text-sm"
                    />
                  </div>
                )}
                <label className="flex items-start gap-2 cursor-pointer rounded-md border border-amber-300/60 bg-amber-50/60 px-3 py-2">
                  <Checkbox
                    className="mt-0.5"
                    checked={form.blocks_availability}
                    onCheckedChange={(v) => setForm((f) => ({ ...f, blocks_availability: v === true }))}
                  />
                  <span className="text-xs">
                    Block website availability during this booking
                    <span className="block text-[11px] text-muted-foreground">
                      No online slots offered while this runs (e.g. an off-site event tying up the team). WhatsApp &amp; at-your-location requests stay open.
                    </span>
                  </span>
                </label>
              </FormSection>

              <FormSection icon={ClipboardList} title="Detalles de la reserva" hint="Cada dato en su campo. Lo de aquí pasa solo a Contabilidad." summary={detailsLine} {...part("details", readOnly)}>
                <SubHeading icon={UserRound}>Cliente y reserva</SubHeading>
                <p className="text-[11px] text-muted-foreground">
                  Cliente en Contabilidad: <strong className="text-foreground">{form.guest_name.trim() || "— (escribe el nombre arriba)"}</strong>
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Reservó (quién / por dónde)</Label>
                    <Input value={details.booked_by} onChange={setDetail("booked_by")} placeholder="ej. WhatsApp Peter" list="bk-booked-by" className="h-9 text-sm" />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Confirmó</Label>
                    <Input value={details.confirmed_by} onChange={setDetail("confirmed_by")} placeholder="ej. Mario / Maryeling" list="bk-confirmed-by" className="h-9 text-sm" />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Comisiona</Label>
                    <Input value={details.commission_to} onChange={setDetail("commission_to")} placeholder="ej. Recepción" list="bk-commission" className="h-9 text-sm" />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Cobrar con IVA ($) <span className="font-normal text-muted-foreground">si falta cobrar</span></Label>
                    <Input value={details.charge_amount} onChange={setDetail("charge_amount")} placeholder="ej. 131" inputMode="decimal" className="h-9 text-sm" />
                  </div>
                </div>

                <SubHeading icon={Sparkles}>Tratamiento en Contabilidad</SubHeading>
                <div className="space-y-1.5">
                  <Input
                    value={details.treatment_label}
                    onChange={setDetail("treatment_label")}
                    placeholder={accSuggest.service_map[form.service_id] ? `Se usa: ${accSuggest.service_map[form.service_id]}` : "Elige de la lista"}
                    list="bk-treatments"
                    className="h-9 text-sm"
                    aria-label="Tratamiento en Contabilidad"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {details.treatment_label.trim()
                      ? "El nombre que escribiste."
                      : accTreatment
                        ? <>Vacío = se usa <strong className="text-foreground">{accTreatment}</strong> (el del servicio).</>
                        : "Este servicio no tiene nombre en Contabilidad: elige uno de la lista."}
                  </p>
                </div>

                <SubHeading icon={MapPin}>On Call / Out Call</SubHeading>
                <AccountingFields
                  values={details}
                  onChange={(k, v) => setDetails((d) => ({ ...d, [k]: v }))}
                  suggestions={accSuggest}
                  idPrefix="bk"
                  dense
                  hideTherapists
                  part="where"
                  offsitePlace={form.offsite_location}
                  naWhere={form.room_id ? "on" : "out"}
                  missing={[]}
                />

                <SubHeading icon={UsersRound}>Terapeutas</SubHeading>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs" htmlFor="bk-t1">Terapeuta</Label>
                    <Input id="bk-t1" value={details.therapist} onChange={setDetail("therapist")} placeholder="ej. Jenny" list="bk-therapists" className="h-9 text-sm" />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs" htmlFor="bk-t2">2º terapeuta <span className="font-normal text-muted-foreground">(parejas)</span></Label>
                    <Input id="bk-t2" value={details.therapist2} onChange={setDetail("therapist2")} placeholder="solo si son 2" list="bk-therapists" className="h-9 text-sm" />
                  </div>
                </div>
                {details.therapist.trim() && callChoice(details) !== "na" && (
                  <div className="space-y-1.5">
                    <CalledToggle id="bk-called1" name={details.therapist} called={details.therapist_called} callType={details.call_type}
                      onChange={(v) => setDetails((d) => ({ ...d, therapist_called: v }))} />
                    {details.therapist2.trim() && (
                      <CalledToggle id="bk-called2" name={details.therapist2} called={details.therapist2_called} callType={details.call_type}
                        onChange={(v) => setDetails((d) => ({ ...d, therapist2_called: v }))} />
                    )}
                  </div>
                )}
                <AccountingFields
                  values={details}
                  onChange={(k, v) => setDetails((d) => ({ ...d, [k]: v }))}
                  suggestions={accSuggest}
                  idPrefix="bk"
                  part="note"
                  missing={accountingMissing({
                    client: form.guest_name,
                    treatment: accTreatment,
                    cost: form.total_price !== "" ? Number(form.total_price) : null,
                    therapist: details.therapist,
                  }, "Price")}
                  totals={{ charged: Number(form.total_price) || 0, cost: netOfIva(Number(form.total_price) || 0) }}
                  chargeLabel="Price"
                />

                <SubHeading icon={LinkIcon}>Link</SubHeading>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_2fr] gap-3">
                  <div className="space-y-1.5">
                    <Label className="text-xs">Nombre del link</Label>
                    <Input value={details.link_label} onChange={setDetail("link_label")} placeholder="ej. Link CC" list="bk-link-labels" className="h-9 text-sm" />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-xs">Link</Label>
                    <div className="flex items-center gap-1">
                      <Input value={details.link_url} onChange={setDetail("link_url")} placeholder="https://…" inputMode="url" className="h-9 text-sm" />
                      {normalizeLinkInput(details.link_url) && (
                        <Button asChild type="button" variant="outline" size="sm" className="h-9 shrink-0 text-xs">
                          <a href={normalizeLinkInput(details.link_url)!} target="_blank" rel="noopener noreferrer">
                            <LinkIcon className="h-3.5 w-3.5 mr-1" /> Abrir
                          </a>
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
                <datalist id="bk-booked-by">{suggest.booked_by.map((v) => <option key={v} value={v} />)}</datalist>
                <datalist id="bk-confirmed-by">{suggest.confirmed_by.map((v) => <option key={v} value={v} />)}</datalist>
                <datalist id="bk-commission">{mergeOptions(accSuggest.hotel, suggest.commission_to).map((v) => <option key={v} value={v} />)}</datalist>
                <datalist id="bk-treatments">{accSuggest.treatment.map((v) => <option key={v} value={v} />)}</datalist>
                <datalist id="bk-therapists">{accSuggest.therapist.map((v) => <option key={v} value={v} />)}</datalist>
                <datalist id="bk-link-labels">{suggest.link_label.map((v) => <option key={v} value={v} />)}</datalist>
              </FormSection>

              {card && (
                <FormSection icon={CreditCard} title="Card on file" summary={`${card.card_brand ?? "Card"} •••• ${card.card_last4 ?? "----"} · exp ${card.card_expiry}`} defaultOpen={readOnly}>
                  <p className="text-sm font-mono text-foreground">
                    {revealed
                      ? revealed.replace(/(.{4})/g, "$1 ").trim()
                      : `${card.card_brand ?? "Card"} •••• ${card.card_last4 ?? "----"}`}
                    <span className="ml-2 text-xs font-body text-muted-foreground">exp {card.card_expiry}</span>
                  </p>
                  {card.cardholder_name && (
                    <p className="text-xs text-muted-foreground">{card.cardholder_name}</p>
                  )}
                  {canRevealCard && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => (revealed ? setRevealed(null) : revealCard())}
                    disabled={revealing}
                  >
                    {revealed ? (<><EyeOff className="h-3 w-3 mr-1" /> Hide</>) : (<><Eye className="h-3 w-3 mr-1" /> {revealing ? "Revealing…" : "Reveal card"}</>)}
                  </Button>
                  )}
                  <p className="text-[10px] text-muted-foreground">Charge via your terminal per the cancellation policy. Revealing is logged. CVV is never stored.</p>
                </FormSection>
              )}

              <FormSection icon={StickyNote} title="Notes" hint="Internal — the client never sees them." summary={form.notes.trim().split("\n")[0]} defaultOpen={readOnly}>
                <Textarea
                  value={form.notes}
                  onChange={(e) => update("notes", e.target.value)}
                  placeholder="Add descriptive text about this booking…"
                  className="min-h-[64px] text-sm"
                  aria-label="Description / Notes"
                />
              </FormSection>
              </fieldset>
            </TabsContent>

            <TabsContent value="intake" className="space-y-3 mt-4">
              {/* Editable notes now live on the Details tab (Description / Notes). */}
              {booking.intake_form && (
                <IntakeView
                  intake={booking.intake_form}
                  category={booking.service_category}
                  serviceTitle={booking.service_title}
                />
              )}
              {booking.payment_id && (
                <div className="text-xs text-muted-foreground">
                  <span className="font-medium">Payment ID:</span> <code>{booking.payment_id}</code>
                </div>
              )}
              {!booking.intake_form && !booking.payment_id && (
                <p className="text-xs text-muted-foreground py-2">No intake form on file. (Notes are on the Details tab.)</p>
              )}
            </TabsContent>
          </Tabs>
        </div>
        {readOnly ? (
        <DialogFooter className="sticky bottom-0 z-10 flex-row sm:flex-row items-center justify-end gap-2 sm:space-x-0 border-t border-border bg-background px-5 py-3">
          <span className="mr-auto text-[11px] uppercase tracking-wide text-muted-foreground">View only</span>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>Close</Button>
        </DialogFooter>
        ) : (
        <DialogFooter className="sticky bottom-0 z-10 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:space-x-0 border-t border-border bg-background px-5 py-3">
          {/* Phone: a tidy row of small actions (icon over its name, equal
              widths), then Close · Save as two big buttons under the thumb.
              Desktop: one row, actions left, Close/Save right. */}
          <div className="grid grid-flow-col auto-cols-fr gap-2 sm:flex sm:flex-wrap sm:items-center">
            <Button variant="outline" size="sm" onClick={handleDelete} className={cn(FOOTER_ACTION, "border-destructive/40 text-destructive hover:bg-destructive/5 hover:text-destructive sm:border-transparent sm:bg-destructive sm:text-destructive-foreground sm:hover:bg-destructive/90 sm:hover:text-destructive-foreground")}>
              <Trash2 className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> Delete
            </Button>
            {canDuplicate && (
            <Button variant="outline" size="sm" onClick={handleDuplicate} disabled={saving} className={cn(FOOTER_ACTION, "sm:border-transparent sm:bg-transparent")} title="Create a copy for the same guest">
              <Copy className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> Duplicate
            </Button>
            )}
            {booking && booking.status !== "cancelled" && form.status !== "cancelled" && (
              <Button variant="outline" size="sm" onClick={startCancellation} disabled={saving}
                className={cn(FOOTER_ACTION, "border-destructive/40 text-destructive hover:bg-destructive/5 hover:text-destructive")}>
                <Ban className="h-4 w-4 sm:h-3.5 sm:w-3.5" /> Cancel appointment
              </Button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 sm:!ml-auto sm:flex sm:items-center">
            <Button variant="outline" onClick={() => onOpenChange(false)} className="h-10 px-2 sm:h-9 sm:shrink-0 sm:px-3">Close</Button>
            <Button onClick={handleSave} disabled={saving}
              className={cn("h-10 px-2 sm:h-9 sm:shrink-0 sm:px-3", cancellingNow && "bg-destructive text-destructive-foreground hover:bg-destructive/90")}>
              {saving ? "Saving..." : cancellingNow ? "Confirm cancellation" : "Save Changes"}
            </Button>
          </div>
        </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

import { useState, useEffect, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Card } from "@/components/ui/card";
import { ChevronLeft, ChevronRight, Plus, Pencil, Trash2, Copy, Link2 as LinkIcon, CalendarDays, Clock, MapPin, ClipboardList, Mail, StickyNote, UserRound, Sparkles } from "lucide-react";
import { format, startOfMonth, endOfMonth, eachDayOfInterval, getDay, addMonths, subMonths, addDays, startOfWeek, endOfWeek, isSameMonth, isSameDay, parseISO, differenceInCalendarDays } from "date-fns";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { AdminClassCalendarWithAttendees } from "./AdminClassCalendarWithAttendees";
import { useAutoRefresh } from "@/hooks/useAutoRefresh";
import { useRealtimeRefresh } from "@/hooks/useRealtimeRefresh";
import { BookingsTrash } from "./BookingsTrash";
import { PushNotificationsButton } from "./PushNotificationsButton";
import { CalendarGroupsBar, type CalendarGroup } from "./CalendarGroupsBar";
import { readableOn, PALETTE } from "./AttendeeLabelPicker";
import { BookingEditModal } from "./calendar/BookingEditModal";
import { parseCharge, type CalendarBooking } from "./calendar/calendarUtils";
import { AccountingFields, callPayLabel, mergeOptions, useAccountingSuggestions, TherapistTreatments, entryAccountingRows, extrasToForm, extrasToSave, type ExtraTreatment } from "./calendar/AccountingFields";
import { LinkifiedText, extractLinks, renameLinkInText, prettyUrl, normalizeLinkInput, sanitizeLinkLabel, type ParsedLink } from "./LinkifiedText";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { CalendarSearch } from "./calendar/CalendarSearch";
import { FormSection, SubHeading, formatDuration, DurationChip } from "./calendar/FormParts";
import { StudioClassFields, isStudioCalendarName, studioColumns, type StudioClassForm } from "./calendar/StudioClassFields";

type CalendarType = "treatment" | "retreat" | "class";

export interface CalendarEntry {
  id: string;
  calendar_type: string;
  title: string;
  entry_date: string;
  /** Last day the entry covers. Null means it's a single-day entry. */
  end_date: string | null;
  start_time: string;
  end_time: string | null;
  duration_minutes: number;
  notes: string | null;
  color: string | null;
  /** When set, this entry occupies that room and blocks it on the website. */
  room_id: string | null;
  /** Happening away from the spa — reserves no room, so the spa stays bookable. */
  is_offsite: boolean;
  /** Free-text place for an off-site entry (hotel, villa, client's address). */
  offsite_location: string | null;
  /** Sub-calendar this entry belongs to — drives its color. */
  group_id: string | null;
  /** Spans the whole day; shown in a band above the timeline, not on it. */
  is_all_day: boolean;
  /** When true, hides ALL website availability during this window (lunch, off-site with no coverage). */
  blocks_availability: boolean;
  /** Minutes before start to push a staff reminder (0 = at start; null = none). */
  reminder_minutes?: number | null;
  /** On "Horario terapeutas" blocks: therapists on-site (caps online capacity). */
  therapist_count?: number | null;
  /** Per-therapist shifts [{name,start,end}] — capacity varies through the day. */
  therapist_shifts?: TherapistShift[] | null;
  /** Client contact + notification prefs (reminder before / review after). */
  client_name?: string | null;
  client_email?: string | null;
  client_reminder_hours?: number | null;
  client_review?: boolean | null;
  /** Booking details, each in its own field instead of typed into the notes. */
  charge_amount?: number | null;
  booked_by?: string | null;
  confirmed_by?: string | null;
  commission_to?: string | null;
  treatment_label?: string | null;
  link_url?: string | null;
  link_label?: string | null;
  /** Who did it (couples: two) and where — these pass to Contabilidad. */
  therapist?: string | null;
  therapist2?: string | null;
  call_type?: string | null;
  call_place?: string | null;
  /** Called outside hours (On call / Out call), each therapist. */
  therapist_called?: boolean | null;
  therapist2_called?: boolean | null;
  /** The Terapeuta's 2nd–4th treatments and the 2º terapeuta's own: [{slot, t, treatment, amount}]. */
  extra_treatments?: unknown;
  /** Precio local: every Cobrar already has the −35% (Contabilidad takes it as is). */
  local_price?: boolean | null;
  /** STUDIO HWC / Private Class entries: the class's Yoga Finance details. */
  client_phone?: string | null;
  yf_client_type?: string | null;
  yf_class?: string | null;
  yf_teacher?: string | null;
  yf_pax?: number | null;
  yf_payment_status?: string | null;
  yf_payment_method?: string | null;
  yf_teacher_pct?: number | null;
  yf_concierge?: string | null;
  yf_concierge_pct?: number | null;
  yf_taxi?: number | null;
  /** Shared by every occurrence of a repeating entry. Null when standalone. */
  series_id: string | null;
  recurrence: string;
  recurrence_until: string | null;
  /** Present only on rows derived from a real website booking (read-only). */
  booking?: BookingRef;
}

/** The real appointment behind a booking-derived calendar row. */
interface BookingRef {
  id: string;
  status: string;
  guest_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  service_title: string | null;
  total_price: number | null;
}

interface Room {
  id: string;
  name: string;
}

/** Form value for the location select: "" = unset, "offsite", or a room id. */
const OFFSITE = "offsite";

/** Website bookings are colored by status so their state reads at a glance. */
const BOOKING_STATUS_COLOR: Record<string, string> = {
  paid: "#10b981",
  confirmed: "#0ea5e9",
  completed: "#15803d",
  pending: "#f59e0b",
  pending_payment: "#f59e0b",
};
const bookingColor = (status: string) => BOOKING_STATUS_COLOR[status] ?? "#f59e0b";
/** Real appointments to surface on the treatments calendar (skip dead ones). */
const BOOKING_HIDDEN_STATUSES = new Set(["cancelled", "payment_failed"]);

/**
 * Day view. The default window is the spa's working day (9–7); entries outside
 * it stretch the timeline. Hour height is computed per screen (see hourPx) so
 * the window fits in one view, between these bounds — below MIN a row can't
 * hold its two lines of text, above MAX it just wastes space.
 */
const DEFAULT_DAY_START_H = 8;
const DEFAULT_DAY_END_H = 20;
const MIN_HOUR_PX = 54;
const MAX_HOUR_PX = 76;
/** Header + toolbar + dialog padding sitting above the timeline. */
const DAY_VIEW_CHROME_PX = 200;
/** Day-view horizontal layout: the time-label gutter, the smallest a column
 *  may shrink to before the timeline scrolls sideways, and the gap between
 *  columns. Keeps busy days (many overlapping bookings) readable on a phone —
 *  columns stay legible and you pan across them instead of them being clipped. */
const DAY_TIME_GUTTER_PX = 60;
const DAY_LANE_MIN_PX = 140;
const DAY_LANE_GAP_PX = 4;

export type Recurrence = "none" | "daily" | "weekly" | "biweekly" | "monthly";

export const RECURRENCE_LABELS: Record<Recurrence, string> = {
  none: "Does not repeat",
  daily: "Daily",
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
};

/** Hard stop so a typo in the end date can't generate thousands of rows. */
export const MAX_OCCURRENCES = 400;

/**
 * The dates a series lands on, inclusive of both ends. Monthly keeps the day of
 * the month and simply skips months that don't have it (a 31st series has no
 * February date) rather than silently sliding to the 28th.
 */
export function expandRecurrence(
  startISO: string,
  untilISO: string,
  rule: Recurrence,
  cap: number = MAX_OCCURRENCES,
): string[] {
  if (rule === "none" || !startISO) return startISO ? [startISO] : [];
  const start = parseISO(startISO);
  const until = untilISO ? parseISO(untilISO) : start;
  if (until < start) return [startISO];

  const out: string[] = [];
  if (rule === "monthly") {
    const dayOfMonth = start.getDate();
    for (let i = 0; out.length < cap; i++) {
      const cursor = addMonths(start, i);
      if (cursor > until) break;
      // addMonths clamps (Jan 31 -> Feb 28); a clamped date isn't this series'.
      if (cursor.getDate() === dayOfMonth) out.push(format(cursor, "yyyy-MM-dd"));
      if (i > cap) break;
    }
    return out;
  }

  const step = rule === "daily" ? 1 : rule === "weekly" ? 7 : 14;
  let cursor = start;
  while (cursor <= until && out.length < cap) {
    out.push(format(cursor, "yyyy-MM-dd"));
    cursor = addDays(cursor, step);
  }
  return out;
}

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** Minutes-of-day → "HH:MM" (wraps past midnight). */
const toHHMM = (mins: number): string => {
  const t = ((mins % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

export const minutesLabel = (mins: number): string => {
  // Wrap past midnight: an entry can end at or beyond 24:00, and 25:00 must
  // read as 1 AM rather than "13 PM".
  const h24 = Math.floor(mins / 60) % 24;
  const m = mins % 60;
  const suffix = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 > 12 ? h24 - 12 : h24 === 0 ? 12 : h24;
  return m === 0 ? `${h12} ${suffix}` : `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
};

/**
 * "9 – 10 AM" when both ends share a meridiem, "11 AM – 1:30 PM" when they
 * don't — the repeated AM/PM is noise in a block that's already tight.
 */
export const rangeLabel = (startMin: number, endMin: number): string => {
  const from = minutesLabel(startMin);
  const to = minutesLabel(endMin);
  return from.slice(-2) === to.slice(-2)
    ? `${from.slice(0, -3)} – ${to}`
    : `${from} – ${to}`;
};

export interface LaidOutEntry {
  entry: CalendarEntry;
  startMin: number;
  endMin: number;
  /** Column index among entries it overlaps, and how many columns that group needs. */
  lane: number;
  lanes: number;
}

/**
 * Position a day's entries like a calendar: stacked vertically by time, and
 * split into side-by-side columns wherever they overlap.
 */
export function layoutDay(dayEntries: CalendarEntry[]): LaidOutEntry[] {
  const items = dayEntries
    .map((entry) => {
      const startMin = toMinutes(entry.start_time);
      // Keep very short entries clickable.
      return { entry, startMin, endMin: startMin + Math.max(entry.duration_minutes || 0, 15) };
    })
    .sort((a, b) => a.startMin - b.startMin || a.endMin - b.endMin);

  const out: LaidOutEntry[] = [];
  let cluster: typeof items = [];
  let clusterEnd = -1;

  const flush = () => {
    if (!cluster.length) return;
    const laneEnds: number[] = [];
    const withLane = cluster.map((it) => {
      let lane = laneEnds.findIndex((end) => end <= it.startMin);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(it.endMin);
      } else {
        laneEnds[lane] = it.endMin;
      }
      return { ...it, lane };
    });
    withLane.forEach((it) => out.push({ ...it, lanes: laneEnds.length }));
    cluster = [];
    clusterEnd = -1;
  };

  for (const it of items) {
    // A gap with no overlap starts a fresh group, so unrelated entries stay full width.
    if (cluster.length && it.startMin >= clusterEnd) flush();
    cluster.push(it);
    clusterEnd = Math.max(clusterEnd, it.endMin);
  }
  flush();
  return out;
}

const TYPE_COLORS: Record<CalendarType, string> = {
  treatment: "#8B5CF6",
  retreat: "#F59E0B",
  class: "#10B981",
};

const TYPE_LABELS: Record<CalendarType, string> = {
  treatment: "Treatments",
  retreat: "Retreats",
  class: "Classes",
};

type TherapistShift = { name: string; start: string; end: string };

const emptyForm = {
  title: "",
  entry_date: format(new Date(), "yyyy-MM-dd"),
  end_date: format(new Date(), "yyyy-MM-dd"),
  start_time: "09:00",
  duration_minutes: 60,
  notes: "",
  location: "",
  offsite_location: "",
  group_id: "",
  is_all_day: false,
  blocks_availability: false,
  reminder_minutes: "",
  therapist_count: "",
  therapist_shifts: [] as TherapistShift[],
  client_name: "",
  client_email: "",
  client_reminder_hours: "",
  client_review: false,
  charge_amount: "",
  booked_by: "",
  confirmed_by: "",
  commission_to: "",
  treatment_label: "",
  link_url: "",
  link_label: "",
  therapist: "",
  therapist2: "",
  call_type: "",
  call_place: "",
  therapist_called: false,
  therapist2_called: false,
  extra_treatments: [] as ExtraTreatment[],
  local_price: false,
  // STUDIO HWC / Private Class: the class fields (Yoga Finance).
  client_phone: "",
  yf_client_type: "",
  yf_class: "",
  yf_teacher: "",
  yf_pax: "",
  yf_payment_status: "paid",
  yf_payment_method: "",
  yf_teacher_pct: "",
  yf_concierge: "",
  yf_concierge_pct: "",
  yf_taxi: "",
  recurrence: "none" as Recurrence,
  recurrence_until: "",
};
const numText = (n: number | null | undefined) => (n != null ? String(Number(n)) : "");

export { parseCharge };

/**
 * A box of the entry form that opens and closes, so the form stays short.
 * Closed, it still shows a one-line summary of what is inside.
 */
/** The header line under the title: day(s) and time. */
export function entrySummaryWhen(f: { entry_date: string; end_date: string; is_all_day: boolean; start_time: string; duration_minutes: number }): string {
  const day = (d: string) => { const x = parseISO(d); return Number.isNaN(x.getTime()) ? "" : format(x, "EEE d MMM yyyy"); };
  const days = f.end_date && f.end_date > f.entry_date ? `${day(f.entry_date)} – ${day(f.end_date)}` : day(f.entry_date);
  if (f.is_all_day) return `${days} · All day`;
  return `${days} · ${f.start_time}–${toHHMM(toMinutes(f.start_time) + f.duration_minutes)} (${formatDuration(f.duration_minutes)})`;
}

/** Where an entry happens, in one line (the closed "Where" box). */
export function entryWhereLine(
  f: { location: string; offsite_location: string; blocks_availability: boolean },
  rooms: { id: string; name: string }[],
  offsite: string,
): string {
  const where = f.location === offsite
    ? `Off-site${f.offsite_location.trim() ? ` — ${f.offsite_location.trim()}` : ""}`
    : rooms.find((r) => r.id === f.location)?.name ?? "Not specified";
  return f.blocks_availability ? `${where} · Bloquea el website` : where;
}

/** What the Client notifications box will send, in one line. */
export function notificationsLine(f: { client_email: string; client_reminder_hours: string; client_review: boolean }): string {
  const parts: string[] = [];
  if (f.client_email.trim()) parts.push(f.client_email.trim());
  const h = Number(f.client_reminder_hours);
  if (f.client_reminder_hours && h) parts.push(h % 24 === 0 ? `Recordatorio ${h / 24} día${h === 24 ? "" : "s"} antes` : `Recordatorio ${h} h antes`);
  if (f.client_review) parts.push("Pide reseña");
  return parts.join(" · ");
}

/** The extra treatments of an entry, saved or as typed in the form. */
export function extraTreatmentsOf(raw: unknown): { t: 1 | 2; treatment: string; amount: number | null }[] {
  if (!Array.isArray(raw)) return [];
  return (raw as any[])
    .filter((x) => x && (x.t === 1 || x.t === 2))
    .sort((a, b) => Number(a.slot) - Number(b.slot))
    .map((x) => {
      const n = x.amount === "" || x.amount == null ? null : Number(String(x.amount).replace(/[$,\s]/g, ""));
      return { t: x.t, treatment: typeof x.treatment === "string" ? x.treatment.trim() : "", amount: n != null && Number.isFinite(n) ? n : null };
    })
    .filter((x) => x.treatment || x.amount != null);
}

/** The booking details of an entry as one short line, for lists and cards. */
export function bookingDetailsLine(e: Partial<CalendarEntry>): string {
  const parts: string[] = [];
  if (e.client_name) parts.push(e.client_name);
  const extras = extraTreatmentsOf(e.extra_treatments);
  const treatments = [e.treatment_label, ...extras.map((x) => x.treatment)].map((t) => (t ?? "").trim()).filter(Boolean);
  if (treatments.length) parts.push(treatments.join(" + "));
  const who = [e.therapist, e.therapist2].map((t) => (t ?? "").trim()).filter(Boolean).join(" y ");
  if (who) parts.push(who);
  const amounts = [e.charge_amount, ...extras.map((x) => x.amount)].filter((a): a is number => a != null && Number.isFinite(Number(a))).map(Number);
  if (amounts.length) parts.push(`Cobrar $${amounts.reduce((a, b) => a + b, 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}${amounts.length > 1 ? " en total" : ""}`);
  if (e.booked_by) parts.push(`Reservó: ${e.booked_by}`);
  if (e.confirmed_by) parts.push(`Confirmó: ${e.confirmed_by}`);
  if (e.commission_to) parts.push(`Comisiona: ${e.commission_to}`);
  return parts.join(" · ");
}

/** Values already used in these entries — suggestions, never a fixed list. */
function usedValues(entries: CalendarEntry[], key: "booked_by" | "confirmed_by" | "commission_to" | "link_label"): string[] {
  const seen = new Map<string, string>();
  for (const e of entries) {
    const v = (e[key] ?? "").trim();
    if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
}

export function AdminInternalCalendars({ restrictToTreatment = false, readOnly = false }: { restrictToTreatment?: boolean; readOnly?: boolean } = {}) {
  const [calendarType, setCalendarType] = useState<CalendarType>(
    // Deep-link from Class Finances asks to open a class session directly.
    () => (typeof window !== "undefined" && !restrictToTreatment && sessionStorage.getItem("open_class_schedule_id") ? "class" : "treatment"),
  );
  // A coordinator only ever sees the treatments calendar.
  const visibleTypes = (Object.keys(TYPE_LABELS) as CalendarType[]).filter(
    (t) => !restrictToTreatment || t === "treatment",
  );
  // If Class Finances asks to open a class session, switch to the Classes tab.
  useEffect(() => {
    const handler = () => { if (!restrictToTreatment) setCalendarType("class"); };
    window.addEventListener("admin-cal-type-class", handler);
    return () => window.removeEventListener("admin-cal-type-class", handler);
  }, [restrictToTreatment]);
  const [currentDate, setCurrentDate] = useState(new Date());
  // Google-Calendar-style view switch: the month grid, or a chronological
  // agenda list of the month's entries. Phones default to Agenda (the grid is
  // cramped there), desktops to Month.
  const [viewMode, setViewMode] = useState<"month" | "agenda" | "day">(() =>
    // The read-only device (front desk) wants today's distribution at a glance,
    // so it opens straight on the hourly Day view.
    readOnly ? "day"
      : typeof window !== "undefined" && window.innerWidth < 768 ? "agenda" : "month",
  );
  // In-calendar access to the 30-day trash (bookings + entries).
  const [trashOpen, setTrashOpen] = useState(false);
  const [entries, setEntries] = useState<CalendarEntry[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<CalendarEntry | null>(null);
  const [form, setForm] = useState(emptyForm);
  // Forces the Reminder select to stay on "Custom…" even when the typed
  // amount happens to equal a preset (e.g. 60 min).
  const [reminderCustom, setReminderCustom] = useState(false);
  // "Detalles de la reserva" and "Client notifications" open on demand.
  const [detailsOpen, setDetailsOpen] = useState(false);
  // Contabilidad's lists, for the dropdowns of the details.
  const accSuggest = useAccountingSuggestions(!readOnly && modalOpen);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [dayViewDate, setDayViewDate] = useState<Date | null>(null);
  /** The day to reopen once the entry form closes, so adding or editing from
   *  the day view doesn't kick you back out to the month. */
  const [returnToDay, setReturnToDay] = useState<Date | null>(null);
  /** Same, for a website booking opened from the day view: closing it goes
   *  back to that day's agenda, not out to the whole calendar. */
  const [bookingReturnDay, setBookingReturnDay] = useState<Date | null>(null);
  /** Entry form sections the user opened / closed (else each one's default);
   *  a save error opens the section holding the field to fix. */
  const [entryParts, setEntryParts] = useState<Record<string, boolean>>({});
  const entryPart = (name: string, byDefault: boolean) => ({
    open: entryParts[name] ?? byDefault,
    onOpenChange: (v: boolean) => setEntryParts((o) => ({ ...o, [name]: v })),
  });
  const showEntryPart = (name: string) => setEntryParts((o) => ({ ...o, [name]: true }));
  /** When editing an occurrence: change just it, or the whole series. */
  const [editScope, setEditScope] = useState<"one" | "following" | "series">("one");
  const [deleteTarget, setDeleteTarget] = useState<CalendarEntry | null>(null);
  /** Naming a link in the notes, keyed by its href. */
  const [renamingLink, setRenamingLink] = useState<string | null>(null);
  const [linkNameDraft, setLinkNameDraft] = useState("");

  /** Write the name into the note itself, so notes stay plain text. */
  const applyLinkName = (link: ParsedLink) => {
    setForm((f) => ({ ...f, notes: renameLinkInText(f.notes, link, linkNameDraft) }));
    setRenamingLink(null);
    setLinkNameDraft("");
  };

  /** "Insert link" — two fields (display text + address), like Google's. */
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const [linkText, setLinkText] = useState("");
  const [linkUrl, setLinkUrl] = useState("");

  const openInsertLink = () => {
    setLinkText("");
    setLinkUrl("");
    setLinkDialogOpen(true);
  };

  const insertLink = () => {
    const href = normalizeLinkInput(linkUrl);
    if (!href) { toast.error("Enter a valid web address (starting with http:// or https://)"); return; }
    const label = sanitizeLinkLabel(linkText);
    // Store as [Text](url) when named, or the bare url — the same plain-text
    // form pasted links already use, so nothing downstream changes.
    const snippet = label ? `[${label}](${href})` : href;
    setForm((f) => ({ ...f, notes: f.notes ? `${f.notes.replace(/\s*$/, "")}\n${snippet}` : snippet }));
    setLinkDialogOpen(false);
  };
  const [groups, setGroups] = useState<CalendarGroup[]>([]);
  // The "Horario terapeutas" sub-calendar carries the on-site therapist count.
  const isTherapistGroup = (groupId: string) =>
    groups.find((g) => g.id === groupId)?.name.trim().toLowerCase() === "horario terapeutas";
  // "STUDIO HWC" / "Private Class": the entry is a class → Yoga Finance, not Contabilidad.
  const isStudioGroup = (groupId: string) => isStudioCalendarName(groups.find((g) => g.id === groupId)?.name);
  const [hiddenGroups, setHiddenGroups] = useState<Set<string>>(new Set());

  const loadGroups = useCallback(async () => {
    const { data } = await supabase
      .from("calendar_groups")
      .select("id, name, color, sort_order")
      .order("sort_order")
      .order("created_at");
    setGroups((data as CalendarGroup[]) ?? []);
  }, []);
  useEffect(() => { loadGroups(); }, [loadGroups]);

  const toggleGroup = (id: string) =>
    setHiddenGroups((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  // Create a sub-calendar without leaving the entry form — the moment you need
  // one is the moment you're filling this in.
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupDraft, setGroupDraft] = useState({ name: "", color: PALETTE[0] });
  const [savingGroup, setSavingGroup] = useState(false);

  const startNewGroup = () => {
    setGroupDraft({ name: "", color: PALETTE[groups.length % PALETTE.length] });
    setCreatingGroup(true);
  };

  const saveNewGroup = async () => {
    const name = groupDraft.name.trim();
    if (!name) { toast.error("Calendar name is required"); return; }
    setSavingGroup(true);
    try {
      const { data, error } = await supabase
        .from("calendar_groups")
        .insert({ name, color: groupDraft.color, sort_order: groups.length })
        .select("id, name, color, sort_order")
        .single();
      if (error) throw error;
      await loadGroups();
      // Select it straight away, so creating it is part of one flow.
      setForm((f) => ({ ...f, group_id: (data as CalendarGroup).id }));
      setCreatingGroup(false);
      toast.success(`Calendar "${name}" created`);
    } catch (e: any) {
      toast.error(e.message ?? "Failed to create calendar");
    } finally {
      setSavingGroup(false);
    }
  };

  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from("rooms")
        .select("id, name")
        .eq("is_active", true)
        .order("name");
      setRooms((data as Room[]) ?? []);
    })();
  }, []);

  // When the calendar last read the database — shown so everyone can see it is live.
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const loadEntries = useCallback(async () => {
    const start = format(startOfWeek(startOfMonth(currentDate)), "yyyy-MM-dd");
    const end = format(endOfWeek(endOfMonth(currentDate)), "yyyy-MM-dd");
    // Overlap, not containment: an entry that started before this month but
    // runs into it still belongs on the grid.
    const { data } = await supabase
      .from("admin_calendar_entries")
      .select("*")
      .eq("calendar_type", calendarType)
      .lte("entry_date", end)
      .or(`end_date.gte.${start},and(end_date.is.null,entry_date.gte.${start})`)
      .order("start_time", { ascending: true });
    setEntries((data as unknown as CalendarEntry[]) ?? []);
    setLastSync(new Date());
  }, [calendarType, currentDate]);

  useEffect(() => { loadEntries(); }, [loadEntries]);

  // Real website bookings, shown read-only alongside the manual entries — only
  // on the Treatments calendar (the day-to-day one), never Retreats/Classes.
  const [bookingEntries, setBookingEntries] = useState<CalendarEntry[]>([]);
  const loadBookings = useCallback(async () => {
    if (calendarType !== "treatment") { setBookingEntries([]); return; }
    const start = format(startOfWeek(startOfMonth(currentDate)), "yyyy-MM-dd");
    const end = format(endOfWeek(endOfMonth(currentDate)), "yyyy-MM-dd");

    let rows: any[];
    if (readOnly) {
      // Viewer: pull only operational fields via the safe RPC. Never touches
      // email/phone/price/card/intake — those columns aren't even returned.
      const { data } = await supabase.rpc("get_treatment_bookings", { _from: start, _to: end });
      rows = ((data as any[]) ?? []).map((b) => ({
        id: b.id,
        title: b.title,
        guest_name: b.guest_name,
        booking_date: b.booking_date,
        booking_time: b.booking_time,
        status: b.status,
        room_id: b.room_id,
        group_id: b.group_id ?? null,
        guest_email: null,
        guest_phone: null,
        total_price: null,
        services: { title: b.service_title, duration_minutes: b.duration_minutes, type: b.service_type },
      }));
    } else {
      const { data } = await supabase
        .from("bookings")
        .select("id, title, guest_name, guest_email, guest_phone, booking_date, booking_time, status, room_id, group_id, total_price, services(title, duration_minutes, type)")
        .gte("booking_date", start)
        .lte("booking_date", end);
      rows = (data as any[]) ?? [];
    }

    const mapped: CalendarEntry[] = rows
      // Treatment-type services only (packages included); skip dead bookings.
      .filter((b) => b.services?.type === "treatment" && !BOOKING_HIDDEN_STATUSES.has(b.status))
      .map((b) => {
        // "Visit at your location" bookings pick no room and no time slot
        // (booking_time stays 00:00). They can't sit on the hour timeline, so
        // show them as an all-day banner on their date, flagged as at-location.
        const isLocationVisit = !b.room_id && String(b.booking_time ?? "").startsWith("00:00");
        return {
          id: `booking:${b.id}`,
          calendar_type: "treatment",
          // A custom title (set in the booking edit modal) wins; otherwise fall
          // back to the auto "Guest — Service" label.
          title: (b.title && String(b.title).trim())
            ? String(b.title).trim()
            : `${b.guest_name ?? "Guest"} — ${b.services?.title ?? "Treatment"}`,
          entry_date: b.booking_date,
          end_date: null,
          start_time: String(b.booking_time ?? "09:00").slice(0, 5),
          end_time: null,
          duration_minutes: b.services?.duration_minutes ?? 60,
          notes: null,
          // Fallback color = booking status; entryColor() overrides it with the
          // sub-calendar (group) color when the booking is assigned one.
          color: bookingColor(b.status),
          room_id: b.room_id,
          is_offsite: isLocationVisit,
          offsite_location: isLocationVisit ? "At client location" : null,
          group_id: b.group_id ?? null,
          is_all_day: isLocationVisit,
          blocks_availability: false,
          series_id: null,
          recurrence: "none",
          recurrence_until: null,
          booking: {
            id: b.id,
            status: b.status,
            guest_name: b.guest_name,
            guest_email: b.guest_email,
            guest_phone: b.guest_phone,
            service_title: b.services?.title ?? null,
            total_price: b.total_price,
          },
        };
      });
    setBookingEntries(mapped);
  }, [calendarType, currentDate, readOnly]);
  useEffect(() => { loadBookings(); }, [loadBookings]);
  // Several people work on this calendar at once: ask again every few seconds
  // (and when coming back to the tab) so everyone sees the others' entries
  // and bookings without reloading the page.
  useAutoRefresh(() => { loadEntries(); loadBookings(); loadGroups(); });
  // And at once when anyone changes an entry, a booking or a sub-calendar.
  useRealtimeRefresh(["admin_calendar_entries", "bookings", "calendar_groups"], () => {
    loadEntries(); loadBookings(); loadGroups();
  });

  const days = eachDayOfInterval({
    start: startOfWeek(startOfMonth(currentDate)),
    end: endOfWeek(endOfMonth(currentDate)),
  });

  /** An entry wears its sub-calendar's color, else the calendar-type default. */
  const entryColor = (entry: CalendarEntry): string =>
    groups.find((g) => g.id === entry.group_id)?.color
      ?? entry.color
      ?? TYPE_COLORS[calendarType];

  /** Entries on hidden sub-calendars drop out; ungrouped ones always show. */
  const visibleEntries = entries.filter((e) => !e.group_id || !hiddenGroups.has(e.group_id));

  /** What the calendar grid + day view render: manual entries AND website
   *  bookings. The management list below stays manual-only. */
  const calendarItems = [...visibleEntries, ...bookingEntries];

  /** Sub-calendars actually present in what's on screen — drives the read-only
   *  legend so the front desk can tell Horario terapeutas from Out Call from
   *  Holis Spa (its group toggle bar is hidden). Order follows the groups' own
   *  sort order; ungrouped items don't need a legend row. */
  const legendGroups = groups.filter((g) => calendarItems.some((e) => e.group_id === g.id));

  /** yyyy-MM-dd strings compare correctly, so a plain range check is enough. */
  const coversDay = (e: CalendarEntry, dayKey: string) =>
    e.entry_date <= dayKey && (e.end_date ?? e.entry_date) >= dayKey;

  /** Multi-day entries read as banners, like all-day ones — not as a block
   *  pinned to one hour of one day. */
  const isBanner = (e: CalendarEntry) =>
    e.is_all_day || !!(e.end_date && e.end_date > e.entry_date);

  /** Where the entry happens, for the list view. Null when unspecified. */
  const locationLabel = (entry: CalendarEntry): string | null => {
    if (entry.is_offsite) {
      return entry.offsite_location ? `Off-site · ${entry.offsite_location}` : "Off-site";
    }
    if (entry.room_id) return rooms.find((r) => r.id === entry.room_id)?.name ?? null;
    return null;
  };

  // A website booking opens the full (editable) booking modal; a manual entry
  // opens the calendar-entry form.
  const [editBooking, setEditBooking] = useState<CalendarBooking | null>(null);
  const [bookingEditOpen, setBookingEditOpen] = useState(false);
  // Read-only detail card for the viewer role, for manual calendar entries.
  const [viewerDetail, setViewerDetail] = useState<CalendarEntry | null>(null);
  const [servicesForEdit, setServicesForEdit] = useState<any[]>([]);
  useEffect(() => {
    supabase.from("services").select("id, title, category, type, duration_minutes, price")
      .then(({ data }) => setServicesForEdit(data ?? []));
  }, []);

  const openBookingForEdit = async (bookingId: string) => {
    if (readOnly) return; // Viewers never load the full (sensitive) booking.
    const { data } = await supabase
      .from("bookings")
      .select("*, services(title, duration_minutes, category, type)")
      .eq("id", bookingId)
      .maybeSingle();
    if (!data) { toast.error("Booking not found"); return; }
    const b: any = data;
    setEditBooking({
      id: b.id, title: b.title ?? null, guest_name: b.guest_name, guest_email: b.guest_email, guest_phone: b.guest_phone,
      booking_date: b.booking_date, booking_time: b.booking_time, status: b.status,
      total_price: b.total_price, notes: b.notes, service_id: b.service_id,
      service_title: b.services?.title ?? null, service_category: b.services?.category ?? null,
      service_type: b.services?.type ?? null, duration_minutes: b.services?.duration_minutes ?? 60,
      intake_form: b.intake_form, card_authorization: b.card_authorization,
      staff_id: b.staff_id, room_id: b.room_id, payment_id: b.payment_id,
      offsite_location: b.offsite_location ?? null, blocks_availability: b.blocks_availability ?? false,
      group_id: b.group_id ?? null,
    });
    setBookingDetail(null);
    setBookingEditOpen(true);
  };

  // The viewer (holisdevices) sees every detail of a treatment booking — the
  // same modal an admin uses, locked. The card arrives masked.
  const [bookingDetail, setBookingDetail] = useState<any>(null);
  const openBookingForViewer = async (bookingId: string) => {
    const { data, error } = await supabase.rpc("get_treatment_booking_detail" as any, { _booking_id: bookingId });
    const b: any = data;
    if (error || !b) { toast.error("Booking not found"); return; }
    setEditBooking({
      id: b.id, title: b.title ?? null, guest_name: b.guest_name, guest_email: b.guest_email, guest_phone: b.guest_phone,
      booking_date: b.booking_date, booking_time: b.booking_time, status: b.status,
      total_price: b.total_price, notes: b.notes, service_id: b.service_id,
      service_title: b.service?.title ?? null, service_category: b.service?.category ?? null,
      service_type: b.service?.type ?? null, duration_minutes: b.service?.duration_minutes ?? 60,
      intake_form: b.intake_form, card_authorization: null,
      staff_id: b.staff_id, room_id: b.room_id, payment_id: b.payment_id,
      offsite_location: b.offsite_location ?? null, blocks_availability: b.blocks_availability ?? false,
      group_id: b.group_id ?? null,
    });
    setBookingDetail(b);
    setBookingEditOpen(true);
  };

  const openItem = (entry: CalendarEntry, fromDay?: Date | null) => {
    // Viewers see everything, but edit nothing: a booking opens the full modal
    // locked; a manual entry opens the read-only detail card.
    if (readOnly) {
      if (entry.booking) { setBookingReturnDay(dayViewDate); setDayViewDate(null); openBookingForViewer(entry.booking.id); return; }
      setViewerDetail(entry);
      return;
    }
    if (entry.booking) {
      // Only the day pop-up needs reopening; the day/agenda views stay put.
      setBookingReturnDay(dayViewDate);
      setDayViewDate(null);
      openBookingForEdit(entry.booking.id);
      return;
    }
    if (fromDay !== undefined) setReturnToDay(fromDay);
    setDayViewDate(null);
    openEdit(entry);
  };

  /**
   * A search result: go to its month, open it, and leave the person on that
   * day when they close it — so a search ends where the entry lives, not back
   * on whatever month they happened to be looking at.
   */
  const jumpToResult = (entry: CalendarEntry) => {
    const [y, m, d] = entry.entry_date.split("-").map(Number);
    const date = new Date(y, (m ?? 1) - 1, d ?? 1);
    setCurrentDate(date);
    openItem(entry, date);
  };

  /** Close the entry form and drop back into the day it was opened from. */
  const closeEntryModal = () => {
    setModalOpen(false);
    if (returnToDay) {
      setDayViewDate(returnToDay);
      setReturnToDay(null);
    }
  };

  const openNew = (date?: Date) => {
    if (readOnly) return;
    setEditingEntry(null);
    const day = format(date || new Date(), "yyyy-MM-dd");
    setForm({
      ...emptyForm,
      entry_date: day,
      end_date: day,
    });
    setCreatingGroup(false);
    setReminderCustom(false);
    setDetailsOpen(false);
    setNotifyOpen(false);
    setEntryParts({});
    setModalOpen(true);
  };

  const openEdit = (entry: CalendarEntry) => {
    if (readOnly) return;
    setEditingEntry(entry);
    setForm({
      title: entry.title,
      entry_date: entry.entry_date,
      end_date: entry.end_date ?? entry.entry_date,
      start_time: entry.start_time.slice(0, 5),
      duration_minutes: entry.duration_minutes,
      notes: entry.notes || "",
      location: entry.is_offsite ? OFFSITE : (entry.room_id ?? ""),
      offsite_location: entry.offsite_location || "",
      group_id: entry.group_id ?? "",
      is_all_day: entry.is_all_day,
      blocks_availability: entry.blocks_availability ?? false,
      reminder_minutes: entry.reminder_minutes != null ? String(entry.reminder_minutes) : "",
      therapist_count: entry.therapist_count != null ? String(entry.therapist_count) : "",
      therapist_shifts: Array.isArray(entry.therapist_shifts) ? entry.therapist_shifts : [],
      client_name: entry.client_name ?? "",
      client_email: entry.client_email ?? "",
      client_reminder_hours: entry.client_reminder_hours != null ? String(entry.client_reminder_hours) : "",
      client_review: entry.client_review ?? false,
      charge_amount: entry.charge_amount != null ? String(Number(entry.charge_amount)) : "",
      booked_by: entry.booked_by ?? "",
      confirmed_by: entry.confirmed_by ?? "",
      commission_to: entry.commission_to ?? "",
      treatment_label: entry.treatment_label ?? "",
      link_url: entry.link_url ?? "",
      link_label: entry.link_label ?? "",
      therapist: entry.therapist ?? "",
      therapist2: entry.therapist2 ?? "",
      call_type: entry.call_type ?? "",
      call_place: entry.call_place ?? "",
      therapist_called: !!entry.therapist_called,
      therapist2_called: !!entry.therapist2_called,
      extra_treatments: extrasToForm(entry.extra_treatments),
      local_price: !!entry.local_price,
      client_phone: entry.client_phone ?? "",
      yf_client_type: entry.yf_client_type ?? "",
      yf_class: entry.yf_class ?? "",
      yf_teacher: entry.yf_teacher ?? "",
      yf_pax: numText(entry.yf_pax),
      yf_payment_status: entry.yf_payment_status ?? "paid",
      yf_payment_method: entry.yf_payment_method ?? "",
      yf_teacher_pct: numText(entry.yf_teacher_pct),
      yf_concierge: entry.yf_concierge ?? "",
      yf_concierge_pct: numText(entry.yf_concierge_pct),
      yf_taxi: numText(entry.yf_taxi),
      recurrence: (entry.recurrence as Recurrence) ?? "none",
      recurrence_until: entry.recurrence_until ?? "",
    });
    setEditScope("one");
    setCreatingGroup(false);
    setReminderCustom(false);
    setDetailsOpen(false);
    setNotifyOpen(false);
    setEntryParts({});
    setModalOpen(true);
  };

  /**
   * Turn the open entry into a new one carrying the same details. Nothing is
   * written until Create, so the original is never touched.
   */
  const duplicateEntry = () => {
    if (readOnly) return;
    setEditingEntry(null);
    // Don't carry the availability block into copies — it's an explicit,
    // per-entry choice (otherwise duplicating a blocked entry silently hides
    // more of the website's availability).
    setForm((f) => ({ ...f, title: `${f.title} (copy)`, blocks_availability: false }));
    toast.info("Duplicated — change the title, then press Create");
  };

  const handleSave = async () => {
    if (readOnly) return;
    if (!form.title.trim()) { showEntryPart("appointment"); toast.error("Title is required"); return; }
    if (form.end_date && form.end_date < form.entry_date) {
      showEntryPart("when");
      toast.error("The end date can't be before the start date");
      return;
    }
    const charge = parseCharge(form.charge_amount);
    if (charge === undefined) { setDetailsOpen(true); toast.error("Cobrar: escribe solo el monto, por ejemplo 262 o 262.50"); return; }
    const extras = extrasToSave(form.extra_treatments, !!(form.therapist.trim() && form.therapist2.trim()), parseCharge);
    if (extras.badSlot != null) { setDetailsOpen(true); toast.error("Cobrar de un tratamiento: escribe solo el monto, por ejemplo 97 o 97.50"); return; }
    const detailLink = form.link_url.trim() ? normalizeLinkInput(form.link_url) : null;
    if (form.link_url.trim() && !detailLink) { setDetailsOpen(true); toast.error("Link: escribe una dirección web válida (https://…)"); return; }
    const studio = isStudioGroup(form.group_id);
    const studioCols = studioColumns(form);
    if (studio && "bad" in studioCols) { setDetailsOpen(true); toast.error(`${studioCols.bad}: escribe solo el número`); return; }
    setSaving(true);

    const hours = Math.floor(form.duration_minutes / 60);
    const mins = form.duration_minutes % 60;
    const [sh, sm] = form.start_time.split(":").map(Number);
    const endH = sh + hours + Math.floor((sm + mins) / 60);
    const endM = (sm + mins) % 60;
    const end_time = `${String(endH).padStart(2, "0")}:${String(endM).padStart(2, "0")}`;

    // An all-day entry is stored as midnight + a full day, so that if it holds a
    // room, the room reads as busy for the whole day on the website.
    const allDay = form.is_all_day;

    const payload = {
      calendar_type: calendarType,
      title: form.title.trim(),
      entry_date: form.entry_date,
      // Store a same-day range as null, so single-day entries stay simple.
      end_date: form.end_date && form.end_date > form.entry_date ? form.end_date : null,
      start_time: allDay ? "00:00" : form.start_time,
      end_time: allDay ? null : end_time,
      duration_minutes: allDay ? 1440 : form.duration_minutes,
      is_all_day: allDay,
      blocks_availability: form.blocks_availability,
      // Re-arm the reminder on every save so a rescheduled entry fires again.
      reminder_minutes: form.reminder_minutes === "" ? null : parseInt(form.reminder_minutes),
      reminder_sent_at: null,
      // Client contact + notification prefs. Re-arm both sends on every save so a
      // rescheduled appointment re-notifies the client.
      client_name: form.client_name.trim() || null,
      client_email: form.client_email.trim() || null,
      client_reminder_hours: form.client_reminder_hours === "" ? null : parseInt(form.client_reminder_hours),
      client_reminder_sent_at: null,
      client_review: !!form.client_review,
      client_review_sent_at: null,
      // Booking details (each its own field).
      charge_amount: charge,
      booked_by: form.booked_by.trim() || null,
      confirmed_by: form.confirmed_by.trim() || null,
      commission_to: form.commission_to.trim() || null,
      treatment_label: form.treatment_label.trim() || null,
      link_url: detailLink,
      link_label: detailLink ? (sanitizeLinkLabel(form.link_label) || null) : null,
      // Contabilidad: who and where (the database passes the entry on).
      therapist: form.therapist.trim() || null,
      therapist2: form.therapist.trim() ? (form.therapist2.trim() || null) : null,
      call_type: form.call_type === "on" || form.call_type === "out" ? form.call_type : null,
      call_place: form.call_type === "out" ? (form.call_place.trim() || null) : null,
      therapist_called: !!form.therapist.trim() && form.therapist_called,
      therapist2_called: !!(form.therapist.trim() && form.therapist2.trim()) && form.therapist2_called,
      extra_treatments: extras.items,
      local_price: !!form.local_price,
      // STUDIO HWC / Private Class: the class's details for Yoga Finance, and no
      // treatment fields (so it never reaches Contabilidad).
      ...(studio && "columns" in studioCols ? {
        ...studioCols.columns,
        therapist: null, therapist2: null, call_type: null, call_place: null,
        therapist_called: false, therapist2_called: false, extra_treatments: [], local_price: false,
      } : {}),
      // Only meaningful on "Horario terapeutas" blocks — capacity cap for the
      // website. Shifts (per-therapist hours) replace the flat count.
      ...(() => {
        const shifts = isTherapistGroup(form.group_id)
          ? form.therapist_shifts.filter((sh) => /^\d{2}:\d{2}$/.test(sh.start) && /^\d{2}:\d{2}$/.test(sh.end) && sh.end > sh.start)
          : [];
        return {
          therapist_shifts: shifts.length > 0 ? shifts : null,
          therapist_count:
            shifts.length === 0 && isTherapistGroup(form.group_id) && form.therapist_count !== ""
              ? Math.max(0, parseInt(form.therapist_count) || 0)
              : null,
        };
      })(),
      group_id: form.group_id || null,
      notes: form.notes || null,
      color: TYPE_COLORS[calendarType],
      // Only a room pins the entry to the spa; off-site leaves every room free.
      room_id: form.location && form.location !== OFFSITE ? form.location : null,
      is_offsite: form.location === OFFSITE,
      // Drop the place if the entry is no longer off-site, so a stale address
      // can't linger on a room booking.
      offsite_location: form.location === OFFSITE ? (form.offsite_location.trim() || null) : null,
    };

    const repeats = form.recurrence !== "none";
    const spanDays = payload.end_date
      ? differenceInCalendarDays(parseISO(payload.end_date), parseISO(payload.entry_date))
      : 0;

    let error;
    let created = 1;

    if (editingEntry && (editScope === "series" || editScope === "following") && editingEntry.series_id) {
      // Change the series (or this + every later occurrence) but leave each on
      // its own date — rescheduling dates is what delete + recreate is for.
      const { entry_date: _d, end_date: _e, ...seriesFields } = payload;
      let q = supabase.from("admin_calendar_entries").update(seriesFields).eq("series_id", editingEntry.series_id);
      if (editScope === "following") q = q.gte("entry_date", editingEntry.entry_date);
      ({ error } = await q);
    } else if (editingEntry && !editingEntry.series_id && repeats) {
      // Turn a standalone entry into a recurring series: this entry becomes the
      // first occurrence, and the remaining future dates are created.
      const seriesId = crypto.randomUUID();
      ({ error } = await supabase
        .from("admin_calendar_entries")
        .update({ ...payload, series_id: seriesId, recurrence: form.recurrence, recurrence_until: form.recurrence_until || null })
        .eq("id", editingEntry.id));
      if (!error) {
        const dates = expandRecurrence(form.entry_date, form.recurrence_until, form.recurrence).slice(1);
        if (dates.length > 0) {
          const rows = dates.map((d) => ({
            ...payload,
            entry_date: d,
            end_date: spanDays > 0 ? format(addDays(parseISO(d), spanDays), "yyyy-MM-dd") : null,
            series_id: seriesId,
            recurrence: form.recurrence,
            recurrence_until: form.recurrence_until || null,
          }));
          ({ error } = await supabase.from("admin_calendar_entries").insert(rows));
        }
        created = dates.length + 1;
      }
    } else if (editingEntry) {
      // Editing one occurrence detaches it from nothing — it keeps its
      // series_id so the series can still be managed as a whole.
      ({ error } = await supabase.from("admin_calendar_entries").update(payload).eq("id", editingEntry.id));
    } else if (repeats) {
      const dates = expandRecurrence(form.entry_date, form.recurrence_until, form.recurrence);
      const seriesId = crypto.randomUUID();
      const rows = dates.map((d) => ({
        ...payload,
        entry_date: d,
        end_date: spanDays > 0 ? format(addDays(parseISO(d), spanDays), "yyyy-MM-dd") : null,
        series_id: seriesId,
        recurrence: form.recurrence,
        recurrence_until: form.recurrence_until || null,
      }));
      created = rows.length;
      ({ error } = await supabase.from("admin_calendar_entries").insert(rows));
    } else {
      ({ error } = await supabase.from("admin_calendar_entries").insert(payload));
    }

    setSaving(false);
    if (error) { toast.error(error.message); return; }
    toast.success(
      editingEntry
        ? (editingEntry.series_id && editScope === "series" ? "All entries updated"
           : editingEntry.series_id && editScope === "following" ? "This and following entries updated"
           : created > 1 ? `Now repeats — ${created} entries created`
           : "Entry updated")
        : created > 1 ? `Created ${created} entries` : "Entry created",
    );
    closeEntryModal();
    loadEntries();
  };

  const handleDelete = async (entry: CalendarEntry) => {
    if (readOnly) return;
    // A recurring entry asks for the scope (this / following / all); a standalone
    // one goes straight to the 30-day trash.
    if (entry.series_id) { setDeleteTarget(entry); return; }
    await doDelete(entry, "one");
  };

  const doDelete = async (entry: CalendarEntry, scope: "one" | "following" | "series") => {
    const { error } = await supabase.rpc("soft_delete_entry" as any, {
      _id: entry.id,
      _whole_series: scope === "series",
      _from_date: scope === "following" ? entry.entry_date : null,
    });
    if (error) { toast.error(error.message); return; }
    toast.success(
      scope === "series" ? "Series moved to trash — restorable for 30 days"
        : scope === "following" ? "This and following entries moved to trash — restorable for 30 days"
        : "Moved to trash — restorable for 30 days",
    );
    setDeleteTarget(null);
    loadEntries();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-heading font-bold text-foreground">
            {readOnly ? "Treatments Calendar" : "Internal Calendars"}
            {readOnly && (
              <span className="ml-2 align-middle text-xs font-body font-medium uppercase tracking-wide text-muted-foreground border border-border rounded-full px-2 py-0.5">
                View only
              </span>
            )}
          </h2>
          <p className="text-sm text-muted-foreground">
            {readOnly ? "Schedule overview — read only" : "Private scheduling for management only"}
          </p>
          {lastSync && (
            <p className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground" title="Changes from everyone show here by themselves">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-spa-sage opacity-60" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-spa-sage" />
              </span>
              Live · updated {format(lastSync, "h:mm:ss a")}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2 flex-wrap justify-end">
          <CalendarSearch calendarType={calendarType} readOnly={readOnly} onPick={jumpToResult} />
          <PushNotificationsButton />
          {!readOnly && (
            <>
              <Button size="sm" variant="outline" onClick={() => setTrashOpen(true)} title="Deleted bookings & entries (30-day trash)">
                <Trash2 className="h-4 w-4 mr-1" /> Trash
              </Button>
              <Button size="sm" onClick={() => openNew()}>
                <Plus className="h-4 w-4 mr-1" /> Add Entry
              </Button>
            </>
          )}
        </div>
      </div>

      {/* 30-day trash, right inside the calendar (also lives in the sidebar tab). */}
      <Dialog open={trashOpen} onOpenChange={setTrashOpen}>
        <DialogContent className="max-w-4xl w-[96vw] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="sr-only">Trash</DialogTitle>
          </DialogHeader>
          <BookingsTrash />
        </DialogContent>
      </Dialog>

      <Tabs value={calendarType} onValueChange={(v) => setCalendarType(v as CalendarType)}>
        {/* One calendar type = no tab strip needed (coordinator view). */}
        {visibleTypes.length > 1 && (
          <TabsList>
            {visibleTypes.map((t) => (
              <TabsTrigger key={t} value={t} className="capitalize">{TYPE_LABELS[t]}</TabsTrigger>
            ))}
          </TabsList>
        )}

        {visibleTypes.map((t) => (
          <TabsContent key={t} value={t} className="mt-4">
            {t === "class" ? (
              <AdminClassCalendarWithAttendees />
            ) : (
              <>

            {/* Calendar Navigation — Month steps by month; Agenda/Day step by DAY. */}
            <div className="flex items-center justify-between mb-4 gap-2">
              <Button variant="outline" size="icon" onClick={() => setCurrentDate(viewMode !== "month" ? addDays(currentDate, -1) : subMonths(currentDate, 1))}>
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <div className="text-center min-w-0">
                <h3 className="font-heading text-lg font-semibold truncate">
                  {viewMode !== "month" ? format(currentDate, "EEEE, MMM d") : format(currentDate, "MMMM yyyy")}
                </h3>
                {/* Back to today in one tap — in every view (Month too). */}
                {(viewMode !== "month" ? !isSameDay(currentDate, new Date()) : !isSameMonth(currentDate, new Date())) && (
                  <button
                    type="button"
                    onClick={() => setCurrentDate(new Date())}
                    className="mt-1 rounded-full border border-spa-sage/40 px-3 py-0.5 text-xs font-body font-semibold text-spa-sage transition-colors hover:bg-spa-sage/10"
                  >
                    Today
                  </button>
                )}
              </div>
              <Button variant="outline" size="icon" onClick={() => setCurrentDate(viewMode !== "month" ? addDays(currentDate, 1) : addMonths(currentDate, 1))}>
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            {!readOnly && (
              <CalendarGroupsBar
                groups={groups}
                hidden={hiddenGroups}
                onToggle={toggleGroup}
                onChanged={loadGroups}
              />
            )}

            {/* Read-only device: the interactive group bar is hidden, so this
                static legend decodes the sub-calendar colors (Horario terapeutas,
                Out Call, Holis Spa…) — only the ones actually on screen. */}
            {readOnly && legendGroups.length > 0 && (
              <div className="flex items-center justify-center flex-wrap gap-x-4 gap-y-1 mb-4 text-xs font-body">
                {legendGroups.map((g) => (
                  <span key={g.id} className="inline-flex items-center gap-1.5 text-muted-foreground">
                    <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ backgroundColor: g.color }} />
                    {g.name}
                  </span>
                ))}
              </div>
            )}

            {/* View switch: month grid, Google-style agenda list, or hourly day timeline */}
            <div className="flex items-center justify-center gap-1 mb-4">
              {(["month", "agenda", "day"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setViewMode(v)}
                  className={cn(
                    "px-4 py-1.5 rounded-full text-xs font-body font-semibold transition-colors",
                    viewMode === v ? "bg-foreground text-background" : "bg-muted text-muted-foreground hover:bg-muted/70",
                  )}
                >
                  {v === "month" ? "Month" : v === "agenda" ? "Agenda" : "Day"}
                </button>
              ))}
            </div>

            {viewMode === "agenda" && (
              <div className="space-y-5 mb-4">
                {(() => {
                  // Day-by-day agenda: exactly ONE day (the arrows step by day).
                  const groups = [currentDate]
                    .map((d) => {
                      const key = format(d, "yyyy-MM-dd");
                      const items = calendarItems.filter((e) => coversDay(e, key));
                      const banners = items.filter(isBanner);
                      const timed = items.filter((e) => !isBanner(e)).sort((a, b) => toMinutes(a.start_time) - toMinutes(b.start_time));
                      return { d, key, banners, timed };
                    });
                  if (groups.every((g) => g.banners.length + g.timed.length === 0)) {
                    return <p className="text-sm text-muted-foreground py-8 text-center font-body">Nothing scheduled this day.</p>;
                  }
                  return groups.map(({ d, key, banners, timed }) => (
                    <div key={key}>
                      <div className="space-y-1.5">
                        {banners.map((e) => {
                          const color = entryColor(e); const loc = locationLabel(e);
                          return (
                            <div key={e.id} onClick={() => openItem(e, d)} className="rounded-lg border shadow-sm px-3 py-2 cursor-pointer hover:brightness-95 transition-all" style={{ backgroundColor: color, borderColor: color, color: readableOn(color) }}>
                              <p className="text-[10px] font-bold uppercase tracking-wide opacity-80">All day</p>
                              <p className="text-sm font-semibold break-words">{e.title}</p>
                              {loc && <p className="text-xs font-medium opacity-90">{loc}</p>}
                            </div>
                          );
                        })}
                        {timed.map((e) => {
                          const color = entryColor(e); const loc = locationLabel(e); const s = toMinutes(e.start_time);
                          return (
                            <div key={e.id} onClick={() => openItem(e, d)} className="flex items-stretch gap-2 cursor-pointer group">
                              <div className="w-16 shrink-0 text-right pt-1">
                                <p className="text-xs font-semibold text-foreground">{minutesLabel(s)}</p>
                                <p className="text-[10px] text-muted-foreground">{minutesLabel(s + e.duration_minutes)}</p>
                              </div>
                              <div className="flex-1 rounded-lg border shadow-sm px-3 py-1.5 group-hover:brightness-95 transition-all" style={{ backgroundColor: color, borderColor: color, color: readableOn(color) }}>
                                <p className="text-sm font-bold break-words">{e.booking ? "🌐 " : ""}{e.title}</p>
                                {loc && <p className="text-xs font-medium opacity-90">{loc}</p>}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ));
                })()}
              </div>
            )}

            {/* Day view: Google-style hourly timeline for ONE day, inline (works
                on phones too — busy days pan sideways instead of clipping). */}
            {viewMode === "day" && (() => {
              const key = format(currentDate, "yyyy-MM-dd");
              const dayEntries = calendarItems.filter((e) => coversDay(e, key));
              const allDayEntries = dayEntries.filter(isBanner);
              const laid = layoutDay(dayEntries.filter((e) => !isBanner(e)));
              const startH = Math.min(DEFAULT_DAY_START_H, ...laid.map((l) => Math.floor(l.startMin / 60)));
              const endH = Math.max(DEFAULT_DAY_END_H, ...laid.map((l) => Math.ceil(l.endMin / 60)));
              const dayStartMin = startH * 60;
              const hours = Array.from({ length: endH - startH + 1 }, (_, i) => startH + i);
              const hourPx = 64;
              const maxLanes = Math.max(1, ...laid.map((l) => l.lanes));
              // Columns keep a readable width; the timeline scrolls sideways when
              // the day is too busy to fit them all on screen at once.
              const availW = (typeof window !== "undefined" ? window.innerWidth : 900) - DAY_TIME_GUTTER_PX - 64;
              const laneW = Math.max(110, Math.floor(availW / maxLanes));
              const canvasW = DAY_TIME_GUTTER_PX + maxLanes * laneW;
              return (
                <div className="mb-4">
                  {allDayEntries.length > 0 && (
                    <div className="mb-3 space-y-1">
                      {allDayEntries.map((entry) => {
                        const color = entryColor(entry);
                        const loc = locationLabel(entry);
                        return (
                          <div
                            key={entry.id}
                            onClick={() => openItem(entry, currentDate)}
                            className="flex items-start gap-2 rounded-lg border shadow-sm px-3 py-2 cursor-pointer hover:brightness-95 transition-all"
                            style={{ backgroundColor: color, borderColor: color, color: readableOn(color) }}
                          >
                            <span className="text-[10px] font-bold uppercase tracking-wide opacity-80 shrink-0 mt-0.5">
                              {entry.end_date && entry.end_date > entry.entry_date
                                ? `${format(parseISO(entry.entry_date), "MMM d")} – ${format(parseISO(entry.end_date), "MMM d")}`
                                : "All day"}
                            </span>
                            <span className="text-sm font-semibold min-w-0 break-words">{entry.title}</span>
                            {loc && <span className="ml-auto shrink-0 text-xs font-semibold opacity-90">{loc}</span>}
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="border border-border rounded-xl overflow-auto max-h-[70vh] pt-3 pb-2">
                    {laid.length === 0 ? (
                      <p className="text-sm text-muted-foreground py-8 text-center font-body">Nothing scheduled at a set time.</p>
                    ) : (
                      <div className="relative" style={{ height: (endH - startH) * hourPx + 8, width: canvasW, minWidth: "100%" }}>
                        {hours.map((h, i) => (
                          <div key={h} className="absolute left-0 right-0 flex items-start" style={{ top: i * hourPx }}>
                            <span className="w-[60px] shrink-0 -translate-y-2 pr-2 text-right text-xs font-semibold text-muted-foreground">
                              {minutesLabel(h * 60)}
                            </span>
                            <div className="flex-1 border-t border-border" />
                          </div>
                        ))}
                        <div className="absolute inset-y-0 right-0" style={{ left: DAY_TIME_GUTTER_PX }}>
                          {laid.map(({ entry, startMin, endMin, lane }) => {
                            const color = entryColor(entry);
                            const loc = locationLabel(entry);
                            return (
                              <div
                                key={entry.id}
                                onClick={() => openItem(entry, currentDate)}
                                className={cn(
                                  "absolute rounded-lg border shadow-sm px-2 py-1 overflow-hidden cursor-pointer hover:brightness-95 hover:shadow-md transition-all",
                                  entry.booking && "ring-2 ring-inset ring-white/40",
                                )}
                                style={{
                                  top: ((startMin - dayStartMin) / 60) * hourPx,
                                  height: Math.max(((endMin - startMin) / 60) * hourPx - 2, 28),
                                  left: lane * laneW + 2,
                                  width: laneW - DAY_LANE_GAP_PX,
                                  backgroundColor: color,
                                  borderColor: color,
                                  color: readableOn(color),
                                }}
                                title={`${entry.booking ? "Website booking · " : ""}${rangeLabel(startMin, endMin)} · ${entry.title}${loc ? ` · ${loc}` : ""}`}
                              >
                                <p className="text-xs font-bold leading-tight break-words">
                                  {entry.booking ? "🌐 " : ""}{entry.title}
                                </p>
                                <p className="text-[10px] font-semibold leading-tight opacity-90">{rangeLabel(startMin, endMin)}</p>
                                {loc && <p className="text-[10px] font-semibold leading-tight break-words opacity-90">{loc}</p>}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Calendar Grid */}
            <div className={cn("border border-border rounded-xl overflow-hidden", viewMode !== "month" && "hidden")}>
              {/* Weekday headers */}
              <div className="grid grid-cols-7 bg-muted">
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
                  <div key={d} className="p-2 text-center text-xs font-semibold text-muted-foreground uppercase tracking-wide border-b border-border">
                    {d}
                  </div>
                ))}
              </div>
              {/* Day cells */}
              <div className="grid grid-cols-7">
                {days.map((day) => {
                  const dayKey = format(day, "yyyy-MM-dd");
                  const dayEntries = calendarItems
                    .filter((e) => coversDay(e, dayKey))
                    // Banners read as headers for the day, so float them up.
                    .sort((a, b) => Number(isBanner(b)) - Number(isBanner(a)));
                  const isToday = isSameDay(day, new Date());
                  const inMonth = isSameMonth(day, currentDate);

                  return (
                    <div
                      key={day.toISOString()}
                      className={cn(
                        "min-h-[100px] border-b border-r border-border p-1.5 cursor-pointer hover:bg-muted/30 transition-colors",
                        !inMonth && "opacity-40 bg-muted/10"
                      )}
                      onClick={() => setDayViewDate(day)}
                      title="Open day view"
                    >
                      <div className={cn(
                        "text-xs font-medium mb-1 w-6 h-6 flex items-center justify-center rounded-full",
                        isToday && "bg-primary text-primary-foreground"
                      )}>
                        {format(day, "d")}
                      </div>
                      <div className="space-y-0.5">
                        {dayEntries.slice(0, 3).map((entry) => {
                          const color = entryColor(entry);
                          return (
                            <div
                              key={entry.id}
                              onClick={(e) => { e.stopPropagation(); openItem(entry); }}
                              className={cn(
                                "text-[10px] leading-tight px-1.5 py-0.5 rounded truncate font-medium cursor-pointer hover:opacity-80",
                                entry.booking && "ring-1 ring-inset",
                              )}
                              style={
                                isBanner(entry)
                                  ? { backgroundColor: color, color: readableOn(color) }
                                  : { backgroundColor: `${color}20`, color }
                              }
                              title={entry.booking ? "Website booking" : undefined}
                            >
                              {entry.booking ? "🌐 " : ""}{isBanner(entry) ? entry.title : `${entry.start_time.slice(0, 5)} ${entry.title}`}
                            </div>
                          );
                        })}
                        {dayEntries.length > 3 && (
                          <div className="text-[10px] text-muted-foreground px-1.5">+{dayEntries.length - 3} more</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* List view below calendar — collapsed by default so it doesn't
                clutter the calendar; click to expand the full month list. */}
            <details className="mt-6 group">
              <summary className="flex items-center gap-2 cursor-pointer list-none select-none py-2 font-heading text-sm font-semibold text-muted-foreground uppercase tracking-wide hover:text-foreground">
                <ChevronRight className="h-4 w-4 transition-transform group-open:rotate-90" />
                Entries this month ({visibleEntries.length})
              </summary>
              <div className="space-y-2 pt-2">
              {visibleEntries.length === 0 && (
                <p className="text-sm text-muted-foreground py-4 text-center">No entries for this month. Click a day or "Add Entry" to create one.</p>
              )}
              {visibleEntries.map((entry) => (
                <Card key={entry.id} className="p-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-2 h-8 rounded-full shrink-0" style={{ backgroundColor: entryColor(entry) }} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate">{entry.title}</p>
                      <p className="text-xs text-muted-foreground">
                        {format(parseISO(entry.entry_date), "MMM d, yyyy")}
                        {entry.end_date && entry.end_date > entry.entry_date
                          && ` – ${format(parseISO(entry.end_date), "MMM d, yyyy")}`}
                        {entry.is_all_day
                          ? " · All day"
                          : ` · ${entry.start_time.slice(0, 5)}${entry.end_time ? ` – ${entry.end_time.slice(0, 5)}` : ""} · ${entry.duration_minutes}min`}
                        {locationLabel(entry) && ` · ${locationLabel(entry)}`}
                      </p>
                      {bookingDetailsLine(entry) && (
                        <p className="text-xs mt-0.5 truncate">{bookingDetailsLine(entry)}</p>
                      )}
                      {entry.notes && (
                        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2 break-words">
                          <LinkifiedText text={entry.notes} linkClassName="text-spa-sage" />
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      title="Duplicate"
                      onClick={() => { openEdit(entry); duplicateEntry(); }}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7" title="Edit" onClick={() => openEdit(entry)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" title="Delete" onClick={() => handleDelete(entry)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </Card>
              ))}
              </div>
            </details>
              </>
            )}
          </TabsContent>
        ))}
      </Tabs>

      {/* Day view — a single day laid out on a timeline */}
      <Dialog open={!!dayViewDate} onOpenChange={(o) => { if (!o) setDayViewDate(null); }}>
        <DialogContent className="max-w-[1320px] w-[96vw] max-h-[95vh]">
          <DialogHeader>
            <DialogTitle>{dayViewDate ? format(dayViewDate, "EEEE, MMMM d, yyyy") : ""}</DialogTitle>
          </DialogHeader>
          {dayViewDate && (() => {
            const dayKey = format(dayViewDate, "yyyy-MM-dd");
            const dayEntries = calendarItems.filter((e) => coversDay(e, dayKey));
            // All-day and multi-day entries sit in a band above the timeline,
            // out of the way of the hour-by-hour schedule.
            const allDayEntries = dayEntries.filter(isBanner);
            const laid = layoutDay(dayEntries.filter((e) => !isBanner(e)));
            // Stretch the default window to fit anything outside it.
            const startH = Math.min(DEFAULT_DAY_START_H, ...laid.map((l) => Math.floor(l.startMin / 60)));
            const endH = Math.max(DEFAULT_DAY_END_H, ...laid.map((l) => Math.ceil(l.endMin / 60)));
            const dayStartMin = startH * 60;
            const hours = Array.from({ length: endH - startH + 1 }, (_, i) => startH + i);
            // Size the hours to the screen so the whole window lands in one view
            // rather than assuming a laptop height. Clamped so rows stay
            // readable on a short screen and don't balloon on a tall one.
            const availPx = (typeof window !== "undefined" ? window.innerHeight : 900) - DAY_VIEW_CHROME_PX;
            const hourPx = Math.max(
              MIN_HOUR_PX,
              Math.min(MAX_HOUR_PX, Math.floor((availPx - 8) / Math.max(endH - startH, 1))),
            );

            // Horizontal sizing: give each overlapping column a readable width.
            // When they'd get too narrow to read (busy day), the timeline scrolls
            // sideways instead of squishing/clipping the columns.
            const maxLanes = Math.max(1, ...laid.map((l) => l.lanes));
            const availW = (typeof window !== "undefined" ? Math.min(window.innerWidth * 0.96, 1320) : 900)
              - DAY_TIME_GUTTER_PX - 48; // dialog padding + scrollbar allowance
            const laneW = Math.max(DAY_LANE_MIN_PX, Math.floor(availW / maxLanes));
            const canvasW = DAY_TIME_GUTTER_PX + maxLanes * laneW;

            return (
              <div className="min-w-0">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <p className="text-sm text-muted-foreground min-w-0 truncate">
                    {dayEntries.length === 0
                      ? "Nothing scheduled"
                      : `${dayEntries.length} ${dayEntries.length === 1 ? "entry" : "entries"}`}
                  </p>
                  {!readOnly && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="shrink-0"
                      onClick={() => { const d = dayViewDate; setReturnToDay(d); setDayViewDate(null); openNew(d); }}
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" /> Add entry
                    </Button>
                  )}
                </div>

                {allDayEntries.length > 0 && (
                  <div className="mb-3 space-y-1 border-b border-border pb-3">
                    {allDayEntries.map((entry) => {
                      const color = entryColor(entry);
                      const loc = locationLabel(entry);
                      return (
                        <div
                          key={entry.id}
                          onClick={() => openItem(entry, dayViewDate)}
                          className="flex items-start md:items-center gap-2 rounded-lg border shadow-sm px-3 py-2 cursor-pointer hover:opacity-90 transition-opacity"
                          style={{ backgroundColor: color, borderColor: color, color: readableOn(color) }}
                          title={`All day · ${entry.title}${loc ? ` · ${loc}` : ""}`}
                        >
                          <span className="text-xs font-bold uppercase tracking-wide opacity-80 shrink-0 mt-0.5 md:mt-0">
                            {entry.end_date && entry.end_date > entry.entry_date
                              ? `${format(parseISO(entry.entry_date), "MMM d")} – ${format(parseISO(entry.end_date), "MMM d")}`
                              : "All day"}
                          </span>
                          {/* Wrap fully so the whole title reads, on mobile and desktop. */}
                          <span className="text-sm font-semibold min-w-0 break-words">{entry.title}</span>
                          {loc && <span className="ml-auto shrink-0 text-xs font-semibold opacity-90">{loc}</span>}
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Mobile: a plain vertical list of the timed entries. The
                    desktop timeline below packs overlapping bookings into side
                    columns, which get clipped on a phone — coordinators need to
                    read the whole day, so on <md we list them top-to-bottom. */}
                <div className="md:hidden space-y-2 overflow-y-auto max-h-[calc(100vh-11rem)] pr-0.5">
                  {laid.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-6 text-center">Nothing scheduled at a set time.</p>
                  ) : (
                    [...laid]
                      .sort((a, b) => a.startMin - b.startMin)
                      .map(({ entry, startMin, endMin }) => {
                        const color = entryColor(entry);
                        const loc = locationLabel(entry);
                        return (
                          <div
                            key={entry.id}
                            onClick={() => openItem(entry, dayViewDate)}
                            className="rounded-lg border shadow-sm px-3 py-2.5 cursor-pointer active:brightness-95 transition-all"
                            style={{ backgroundColor: color, borderColor: color, color: readableOn(color) }}
                          >
                            <p className="text-xs font-bold opacity-90">{rangeLabel(startMin, endMin)}</p>
                            <p className="text-sm font-bold leading-snug mt-0.5 break-words">
                              {entry.booking ? "🌐 " : ""}{entry.title}
                            </p>
                            {loc && <p className="text-xs font-semibold opacity-90 mt-0.5 break-words">{loc}</p>}
                          </div>
                        );
                      })
                  )}
                </div>

                {/* pt-2 gives the first hour label room — it sits half a line
                    above its own gridline and would otherwise clip at the top. */}
                <div className="hidden md:block overflow-auto max-h-[calc(100vh-11rem)] pr-1 pt-2">
                  <div className="relative" style={{ height: (endH - startH) * hourPx + 8, width: canvasW, minWidth: "100%" }}>
                    {hours.map((h, i) => (
                      <div key={h} className="absolute left-0 right-0 flex items-start" style={{ top: i * hourPx }}>
                        <span className="w-[60px] shrink-0 -translate-y-2 pr-2 text-right text-sm font-semibold text-muted-foreground">
                          {minutesLabel(h * 60)}
                        </span>
                        <div className="flex-1 border-t border-border" />
                      </div>
                    ))}

                    <div className="absolute inset-y-0 right-0" style={{ left: DAY_TIME_GUTTER_PX }}>
                      {laid.map(({ entry, startMin, endMin, lane }) => {
                        const color = entryColor(entry);
                        const loc = locationLabel(entry);
                        return (
                          <div
                            key={entry.id}
                            onClick={() => openItem(entry, dayViewDate)}
                            className={cn(
                              "absolute rounded-lg border shadow-sm px-2.5 py-1.5 overflow-hidden cursor-pointer hover:brightness-95 hover:shadow-md transition-all",
                              entry.booking && "ring-2 ring-inset ring-white/40",
                            )}
                            style={{
                              top: ((startMin - dayStartMin) / 60) * hourPx,
                              height: Math.max(((endMin - startMin) / 60) * hourPx - 2, 30),
                              left: lane * laneW + 2,
                              width: laneW - DAY_LANE_GAP_PX,
                              backgroundColor: color,
                              borderColor: color,
                              color: readableOn(color),
                            }}
                            title={`${entry.booking ? "Website booking · " : ""}${rangeLabel(startMin, endMin)} · ${entry.title}${loc ? ` · ${loc}` : ""}`}
                          >
                            <p className="text-[13px] font-bold leading-tight break-words">
                              {entry.booking ? "🌐 " : ""}{rangeLabel(startMin, endMin)} · {entry.title}
                            </p>
                            {loc && <p className="text-[11px] font-semibold leading-tight break-words opacity-90">{loc}</p>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Website booking — full editable modal (with card-on-file reveal) */}
      <BookingEditModal
        booking={editBooking}
        open={bookingEditOpen}
        onOpenChange={(o) => {
          setBookingEditOpen(o);
          if (!o && bookingReturnDay) { setDayViewDate(bookingReturnDay); setBookingReturnDay(null); }
        }}
        onSaved={() => { loadBookings(); loadEntries(); }}
        services={servicesForEdit}
        onDuplicated={(newId) => {
          // The copy opens straight away: keep the day to return to for it,
          // and don't show the day pop-up underneath in the meantime.
          setDayViewDate(null);
          setBookingReturnDay(bookingReturnDay);
          openBookingForEdit(newId);
        }}
        readOnly={readOnly}
        detail={readOnly ? bookingDetail : null}
      />

      {/* Delete scope for a recurring entry (Google-Calendar style). */}
      <Dialog open={!!deleteTarget} onOpenChange={(o) => { if (!o) setDeleteTarget(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete recurring entry</DialogTitle>
          </DialogHeader>
          {deleteTarget && (
            <div className="space-y-2">
              <p className="text-sm text-muted-foreground">“{deleteTarget.title}” repeats. What would you like to move to the trash?</p>
              <Button variant="outline" className="w-full justify-start" onClick={() => doDelete(deleteTarget, "one")}>
                This entry only
              </Button>
              <Button variant="outline" className="w-full justify-start" onClick={() => doDelete(deleteTarget, "following")}>
                This and following entries
              </Button>
              <Button variant="outline" className="w-full justify-start text-destructive" onClick={() => doDelete(deleteTarget, "series")}>
                All entries in the series
              </Button>
              <Button variant="ghost" className="w-full" onClick={() => setDeleteTarget(null)}>Cancel</Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Viewer role: read-only detail card for a manual calendar entry. */}
      <Dialog open={!!viewerDetail} onOpenChange={(o) => { if (!o) setViewerDetail(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="font-heading text-base">{viewerDetail?.title}</DialogTitle>
          </DialogHeader>
          {viewerDetail && (() => {
            const [h, m] = String(viewerDetail.start_time).split(":").map(Number);
            const startMin = (h || 0) * 60 + (m || 0);
            const endMin = startMin + (viewerDetail.duration_minutes || 60);
            const loc = locationLabel(viewerDetail);
            return (
              <div className="space-y-2.5 text-sm font-body">
                <p><span className="text-muted-foreground">Date:</span> <span className="font-medium">{format(parseISO(viewerDetail.entry_date), "EEEE, MMM d, yyyy")}</span></p>
                {!viewerDetail.is_all_day && (
                  <p><span className="text-muted-foreground">Time:</span> <span className="font-medium">{rangeLabel(startMin, endMin)}</span> <span className="text-muted-foreground">({viewerDetail.duration_minutes} min)</span></p>
                )}
                {loc && <p><span className="text-muted-foreground">Location:</span> <span className="font-medium">{loc}</span></p>}
                {viewerDetail.booking && (
                  <>
                    <p><span className="text-muted-foreground">Guest:</span> <span className="font-medium">{viewerDetail.booking.guest_name ?? "—"}</span></p>
                    <p><span className="text-muted-foreground">Service:</span> <span className="font-medium">{viewerDetail.booking.service_title ?? "—"}</span></p>
                    <p><span className="text-muted-foreground">Status:</span> <span className="font-medium capitalize">{viewerDetail.booking.status}</span></p>
                  </>
                )}
                {!viewerDetail.booking && (viewerDetail as any).client_name && (
                  <p><span className="text-muted-foreground">Client:</span> <span className="font-medium">{(viewerDetail as any).client_name}</span></p>
                )}
                {!viewerDetail.booking && viewerDetail.treatment_label && (
                  <p><span className="text-muted-foreground">Tratamiento:</span> <span className="font-medium">{viewerDetail.treatment_label}</span></p>
                )}
                {!viewerDetail.booking && extraTreatmentsOf(viewerDetail.extra_treatments).length > 0 && (
                  <div>
                    <span className="text-muted-foreground">Más tratamientos:</span>
                    <ul className="ml-4 list-disc">
                      {extraTreatmentsOf(viewerDetail.extra_treatments).map((x, i) => (
                        <li key={i} className="font-medium">
                          {x.treatment || "—"}
                          {x.amount != null && <> · ${x.amount.toLocaleString("en-US", { maximumFractionDigits: 2 })}</>}
                          {x.t === 2 && viewerDetail.therapist2 && <span className="text-muted-foreground font-normal"> ({viewerDetail.therapist2})</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!viewerDetail.booking && viewerDetail.therapist && (
                  <p><span className="text-muted-foreground">Terapeuta:</span> <span className="font-medium">{[viewerDetail.therapist, viewerDetail.therapist2].filter(Boolean).join(" y ")}</span></p>
                )}
                {!viewerDetail.booking && viewerDetail.call_type && (
                  <p><span className="text-muted-foreground">Dónde:</span> <span className="font-medium">{viewerDetail.call_type === "out" ? (viewerDetail.call_place || "Afuera") : "En el Spa (HWC)"}</span></p>
                )}
                {!viewerDetail.booking && ([[viewerDetail.therapist, viewerDetail.therapist_called], [viewerDetail.therapist2, viewerDetail.therapist2_called]] as const)
                  .filter(([n, c]) => n && c)
                  .map(([n]) => (
                    <p key={n as string}><span className="text-muted-foreground">{callPayLabel(true, viewerDetail.call_type ?? "")}:</span> <span className="font-medium">{n}</span></p>
                  ))}
                {!viewerDetail.booking && viewerDetail.charge_amount != null && (
                  <p><span className="text-muted-foreground">Cobrar:</span> <span className="font-medium">${Number(viewerDetail.charge_amount).toLocaleString("en-US", { maximumFractionDigits: 2 })}</span>{viewerDetail.local_price && <span className="text-muted-foreground"> · precio local</span>}</p>
                )}
                {!viewerDetail.booking && viewerDetail.booked_by && (
                  <p><span className="text-muted-foreground">Reservó:</span> <span className="font-medium">{viewerDetail.booked_by}</span></p>
                )}
                {!viewerDetail.booking && viewerDetail.confirmed_by && (
                  <p><span className="text-muted-foreground">Confirmó:</span> <span className="font-medium">{viewerDetail.confirmed_by}</span></p>
                )}
                {!viewerDetail.booking && viewerDetail.commission_to && (
                  <p><span className="text-muted-foreground">Comisiona:</span> <span className="font-medium">{viewerDetail.commission_to}</span></p>
                )}
                {!viewerDetail.booking && viewerDetail.link_url && (
                  <p><span className="text-muted-foreground">Link:</span>{" "}
                    <a href={viewerDetail.link_url} target="_blank" rel="noopener noreferrer" className="font-medium text-spa-sage hover:underline">
                      {viewerDetail.link_label || prettyUrl(viewerDetail.link_url)}
                    </a>
                  </p>
                )}
                {!viewerDetail.booking && (viewerDetail as any).client_email && (
                  <p><span className="text-muted-foreground">Email:</span> <span className="font-medium">{(viewerDetail as any).client_email}</span></p>
                )}
                {!viewerDetail.booking && viewerDetail.therapist_count != null && (
                  <p><span className="text-muted-foreground">Therapists on site:</span> <span className="font-medium">{viewerDetail.therapist_count}</span></p>
                )}
                {!viewerDetail.booking && (viewerDetail.therapist_shifts ?? []).length > 0 && (
                  <div>
                    <span className="text-muted-foreground">Shifts:</span>
                    <ul className="mt-1 space-y-0.5">
                      {(viewerDetail.therapist_shifts ?? []).map((sh, i) => (
                        <li key={i} className="font-medium">{sh.name} · {sh.start}–{sh.end}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {!viewerDetail.booking && viewerDetail.notes && (
                  <p className="whitespace-pre-wrap"><span className="text-muted-foreground">Notes:</span> {viewerDetail.notes}</p>
                )}
                <p className="text-[11px] uppercase tracking-wide text-muted-foreground pt-1">View only</p>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Add/Edit Modal */}
      <Dialog open={modalOpen} onOpenChange={(o) => { if (o) setModalOpen(true); else closeEntryModal(); }}>
        <DialogContent className="max-w-xl gap-0 p-0">
          <DialogHeader className="sticky top-0 z-10 space-y-1 border-b border-border bg-background px-5 pb-3 pt-5 pr-12 text-left">
            <DialogTitle>{editingEntry ? "Edit Entry" : "New Entry"} — {TYPE_LABELS[calendarType]}</DialogTitle>
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
              <span className="h-2.5 w-2.5 rounded-full border border-border" style={{ backgroundColor: groups.find((g) => g.id === form.group_id)?.color ?? TYPE_COLORS[calendarType] }} />
              <span>{groups.find((g) => g.id === form.group_id)?.name ?? `Default — ${TYPE_LABELS[calendarType]}`}</span>
              <span aria-hidden>·</span>
              <span>{entrySummaryWhen(form)}</span>
            </p>
          </DialogHeader>
          {/* Order: how it shows on the calendar, when, where, then the long
              optional parts. Every box opens / closes; closed ones keep a
              one-line summary. Keyed per entry so each one opens fresh. */}
          <div key={editingEntry?.id ?? "new"} className="space-y-4 px-5 py-4">
            <FormSection
              icon={CalendarDays}
              title="Appointment"
              {...entryPart("appointment", true)}
              summary={`${form.title.trim() || "Sin título"} · ${groups.find((g) => g.id === form.group_id)?.name ?? `Default — ${TYPE_LABELS[calendarType]}`}`}
            >
              <div className="space-y-1.5">
                <Label>Title</Label>
                <Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Deep Tissue Massage" />
              </div>
              <div className="space-y-1.5">
                <Label>Calendar</Label>
                <div className="flex items-center gap-2">
                  <span
                    className="h-3.5 w-3.5 rounded-full shrink-0 border border-border"
                    style={{ backgroundColor: groups.find((g) => g.id === form.group_id)?.color ?? TYPE_COLORS[calendarType] }}
                  />
                  <select
                    value={form.group_id}
                    onChange={(e) => setForm({ ...form, group_id: e.target.value })}
                    className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm"
                  >
                    <option value="">Default — {TYPE_LABELS[calendarType]}</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                  {!creatingGroup && (
                    <Button type="button" variant="outline" size="sm" className="h-9 shrink-0" onClick={startNewGroup}>
                      <Plus className="h-3.5 w-3.5 mr-1" /> New
                    </Button>
                  )}
                </div>

                {isTherapistGroup(form.group_id) && (
                  <div className="rounded-md border border-border bg-muted/40 p-2 space-y-2">
                    <Label>Terapeutas on-site</Label>
                    {form.therapist_shifts.map((sh, i) => (
                      // Phone: the name on its own line, the hours under it (side by side
                      // the name box was squeezed to a sliver). Wider screens: one row.
                      <div key={i} className="flex flex-col gap-1.5 rounded-md border border-border/60 bg-background/70 p-1.5 sm:flex-row sm:items-center sm:border-0 sm:bg-transparent sm:p-0">
                        <Input
                          value={sh.name}
                          placeholder="Nombre"
                          aria-label={`Terapeuta ${i + 1}`}
                          className="h-9 min-w-0 text-sm sm:h-8 sm:flex-1"
                          onChange={(e) => {
                            const next = [...form.therapist_shifts];
                            next[i] = { ...next[i], name: e.target.value };
                            setForm({ ...form, therapist_shifts: next });
                          }}
                        />
                        <div className="flex items-center gap-1.5">
                        <Input
                          type="time"
                          value={sh.start}
                          aria-label="Desde"
                          className="h-9 min-w-0 flex-1 text-sm sm:h-8 sm:w-[6.5rem] sm:flex-none"
                          onChange={(e) => {
                            const next = [...form.therapist_shifts];
                            next[i] = { ...next[i], start: e.target.value };
                            setForm({ ...form, therapist_shifts: next });
                          }}
                        />
                        <span className="text-xs text-muted-foreground">–</span>
                        <Input
                          type="time"
                          value={sh.end}
                          aria-label="Hasta"
                          className="h-9 min-w-0 flex-1 text-sm sm:h-8 sm:w-[6.5rem] sm:flex-none"
                          onChange={(e) => {
                            const next = [...form.therapist_shifts];
                            next[i] = { ...next[i], end: e.target.value };
                            setForm({ ...form, therapist_shifts: next });
                          }}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-9 w-9 p-0 shrink-0 text-muted-foreground sm:h-8 sm:w-8"
                          aria-label="Quitar terapeuta"
                          onClick={() => setForm({ ...form, therapist_shifts: form.therapist_shifts.filter((_, j) => j !== i) })}
                        >
                          ✕
                        </Button>
                        </div>
                      </div>
                    ))}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8"
                      onClick={() =>
                        setForm({
                          ...form,
                          therapist_shifts: [
                            ...form.therapist_shifts,
                            // Default the new shift to the block's own hours.
                            { name: "", start: form.start_time, end: toHHMM(toMinutes(form.start_time) + form.duration_minutes) },
                          ],
                        })
                      }
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" /> Agregar terapeuta
                    </Button>
                    {form.therapist_shifts.length > 0 ? (
                      <p className="text-xs text-muted-foreground">
                        Cada turno suma 1 a la capacidad online durante sus horas: capacidad = MIN(cuartos libres, terapeutas en ese momento).
                        Los nombres son internos, los clientes nunca los ven.
                      </p>
                    ) : (
                      <>
                        <div className="flex items-center gap-2 pt-1">
                          <Label className="text-xs">O solo un número:</Label>
                          <Input
                            type="number"
                            min={0}
                            className="w-20 h-8"
                            placeholder="—"
                            value={form.therapist_count}
                            onChange={(e) => setForm({ ...form, therapist_count: e.target.value })}
                          />
                        </div>
                        <p className="text-xs text-muted-foreground">
                          Capacidad = MIN(cuartos libres, terapeutas). 0 = sin terapeutas (solo "request at your location"). Vacío = no limita.
                        </p>
                      </>
                    )}
                  </div>
                )}

                {creatingGroup && (
                  <div className="rounded-md border border-border p-2 space-y-2">
                    <Input
                      autoFocus
                      value={groupDraft.name}
                      onChange={(e) => setGroupDraft({ ...groupDraft, name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") { e.preventDefault(); saveNewGroup(); }
                        if (e.key === "Escape") { e.preventDefault(); setCreatingGroup(false); }
                      }}
                      placeholder="Calendar name — e.g. Ashley, No show, On call"
                      className="h-8 text-sm"
                    />
                    <div className="flex flex-wrap gap-1">
                      {PALETTE.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setGroupDraft({ ...groupDraft, color: c })}
                          className={cn(
                            "h-6 w-6 rounded-full border-2 transition-transform",
                            groupDraft.color === c ? "border-foreground scale-110" : "border-transparent",
                          )}
                          style={{ backgroundColor: c }}
                          title={c}
                        />
                      ))}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button size="sm" className="h-7 text-xs" onClick={saveNewGroup} disabled={savingGroup}>
                        {savingGroup ? "Creating..." : "Create calendar"}
                      </Button>
                      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setCreatingGroup(false)} disabled={savingGroup}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
              </div>

            </FormSection>

            <FormSection icon={Clock} title="When" summary={entrySummaryWhen(form)} {...entryPart("when", true)} aside={<label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-muted-foreground">
                    All day
                    <Switch checked={form.is_all_day} onCheckedChange={(v) => setForm({ ...form, is_all_day: v === true })} aria-label="All day" />
                  </label>
            }>
              <div className="space-y-1.5">
                <Label>Dates</Label>
                <div className="flex items-center gap-2">
                  <Input
                    type="date"
                    className="min-w-0"
                    value={form.entry_date}
                    onChange={(e) => {
                      const start = e.target.value;
                      // Drag the end along so the range can never go backwards.
                      setForm({ ...form, entry_date: start, end_date: form.end_date < start ? start : form.end_date });
                    }}
                  />
                  <span className="text-sm text-muted-foreground shrink-0">to</span>
                  <Input
                    type="date"
                    className="min-w-0"
                    min={form.entry_date}
                    value={form.end_date}
                    onChange={(e) => setForm({ ...form, end_date: e.target.value })}
                  />
                </div>
                {form.end_date > form.entry_date && (
                  <p className="text-xs text-muted-foreground">
                    Spans {differenceInCalendarDays(parseISO(form.end_date), parseISO(form.entry_date)) + 1} days — it shows on every day in the range.
                  </p>
                )}
              </div>
              {!form.is_all_day && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Start</Label>
                    <Input type="time" value={form.start_time} onChange={(e) => setForm({ ...form, start_time: e.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <Label>End</Label>
                    <Input
                      type="time"
                      value={toHHMM(toMinutes(form.start_time) + form.duration_minutes)}
                      onChange={(e) => {
                        // Duration stays the stored field; derive it from the picked
                        // end (an end "before" the start means it crosses midnight).
                        const raw = toMinutes(e.target.value) - toMinutes(form.start_time);
                        setForm({ ...form, duration_minutes: raw > 0 ? raw : raw + 1440 });
                      }}
                    />
                  </div>
                  <p className="col-span-2 -mt-1">
                    <DurationChip mins={form.duration_minutes} />
                  </p>
                </div>
              )}
              {/* Repeat rules when creating OR when turning a standalone entry into
                  a recurring series. An entry already in a series is changed via
                  the scope control instead. */}
              {!editingEntry?.series_id && (
                <div className="space-y-1.5">
                  <Label>Repeats</Label>
                  {/* Phone: "until <date>" drops under the select instead of squeezing it. */}
                  <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                    <select
                      value={form.recurrence}
                      onChange={(e) => {
                        const recurrence = e.target.value as Recurrence;
                        setForm({
                          ...form,
                          recurrence,
                          // Default the series to ~3 months so it's never unbounded.
                          recurrence_until:
                            recurrence !== "none" && !form.recurrence_until
                              ? format(addMonths(parseISO(form.entry_date), 3), "yyyy-MM-dd")
                              : form.recurrence_until,
                        });
                      }}
                      className="min-w-0 flex-1 basis-full rounded-md border border-border bg-background px-3 py-2 text-sm sm:basis-auto"
                    >
                      {(Object.keys(RECURRENCE_LABELS) as Recurrence[]).map((r) => (
                        <option key={r} value={r}>
                          {r === "weekly" || r === "biweekly"
                            ? `${RECURRENCE_LABELS[r]} on ${format(parseISO(form.entry_date), "EEEE")}`
                            : r === "monthly"
                              ? `${RECURRENCE_LABELS[r]} on day ${format(parseISO(form.entry_date), "d")}`
                              : RECURRENCE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                    {form.recurrence !== "none" && (
                      <>
                        <span className="text-sm text-muted-foreground shrink-0">until</span>
                        <Input
                          type="date"
                          className="min-w-0 flex-1 sm:w-auto sm:flex-none"
                          min={form.entry_date}
                          value={form.recurrence_until}
                          onChange={(e) => setForm({ ...form, recurrence_until: e.target.value })}
                        />
                      </>
                    )}
                  </div>
                  {form.recurrence !== "none" && (
                    <p className="text-xs text-muted-foreground">
                      Creates {expandRecurrence(form.entry_date, form.recurrence_until, form.recurrence).length} entries — each one can be edited or deleted on its own afterwards.
                    </p>
                  )}
                </div>
              )}

              {editingEntry?.series_id && (
                <div className="space-y-1.5 rounded-md border border-border bg-muted/30 p-2">
                  <Label>This entry repeats — apply changes to</Label>
                  <select
                    value={editScope}
                    onChange={(e) => setEditScope(e.target.value as "one" | "following" | "series")}
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                  >
                    <option value="one">This entry only</option>
                    <option value="following">This and following entries</option>
                    <option value="series">All entries in the series</option>
                  </select>
                  {editScope !== "one" && (
                    <p className="text-xs text-muted-foreground">
                      Dates stay as they are — everything else (title, time, room, calendar, notes) is applied to {editScope === "following" ? "this and every later entry" : "the whole series"}.
                    </p>
                  )}
                </div>
              )}
              {!form.is_all_day && (
                <div className="space-y-1.5">
                  <Label>Reminder</Label>
                  <select
                    value={
                      reminderCustom || !["", "0", "15", "30", "60", "120", "1440"].includes(form.reminder_minutes)
                        ? "custom"
                        : form.reminder_minutes
                    }
                    onChange={(e) => {
                      if (e.target.value === "custom") {
                        setReminderCustom(true);
                        if (form.reminder_minutes === "") setForm({ ...form, reminder_minutes: "180" });
                      } else {
                        setReminderCustom(false);
                        setForm({ ...form, reminder_minutes: e.target.value });
                      }
                    }}
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                  >
                    <option value="">No reminder</option>
                    <option value="0">At start time</option>
                    <option value="15">15 minutes before</option>
                    <option value="30">30 minutes before</option>
                    <option value="60">1 hour before</option>
                    <option value="120">2 hours before</option>
                    <option value="1440">1 day before</option>
                    <option value="custom">Custom…</option>
                  </select>
                  {(reminderCustom || !["", "0", "15", "30", "60", "120", "1440"].includes(form.reminder_minutes)) && (() => {
                    const mins = parseInt(form.reminder_minutes) || 0;
                    // Show the friendliest unit that divides evenly.
                    const unit = mins > 0 && mins % 1440 === 0 ? 1440 : mins > 0 && mins % 60 === 0 ? 60 : 1;
                    return (
                      <div className="flex gap-2 items-center">
                        <Input
                          type="number"
                          min={0}
                          className="w-24"
                          value={mins / unit}
                          onChange={(e) => {
                            const n = Math.max(0, parseInt(e.target.value) || 0);
                            setForm({ ...form, reminder_minutes: String(n * unit) });
                          }}
                        />
                        <select
                          value={unit}
                          onChange={(e) => {
                            const newUnit = parseInt(e.target.value);
                            setForm({ ...form, reminder_minutes: String((mins / unit) * newUnit) });
                          }}
                          className="rounded-md border border-border bg-background px-3 py-2 text-sm"
                        >
                          <option value={1}>minutes before</option>
                          <option value={60}>hours before</option>
                          <option value={1440}>days before</option>
                        </select>
                      </div>
                    );
                  })()}
                  <p className="text-xs text-muted-foreground">Push a todos los dispositivos con la campanita activada.</p>
                </div>
              )}

            </FormSection>

            <FormSection icon={MapPin} title="Where" summary={entryWhereLine(form, rooms, OFFSITE)} {...entryPart("where", !editingEntry)}>
              <div className="space-y-1.5">
                <Label>Location</Label>
                <select
                  value={form.location}
                  onChange={(e) => {
                    const loc = e.target.value;
                    // Treatments: a room = en el Spa, off-site = afuera (Contabilidad).
                    const where = calendarType !== "treatment" || !loc ? form.call_type : loc === OFFSITE ? "out" : "on";
                    setForm({
                      ...form, location: loc, call_type: where,
                      call_place: where === "out" && !form.call_place.trim() ? form.offsite_location : form.call_place,
                    });
                  }}
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                >
                  <option value="">Not specified</option>
                  <option value={OFFSITE}>Off-site (client's location)</option>
                  {rooms.map((r) => (
                    <option key={r.id} value={r.id}>Holis Wellness Center — {r.name}</option>
                  ))}
                </select>
                <p className="text-xs text-muted-foreground">
                  {form.location === OFFSITE
                    ? "No room is held — the spa stays fully bookable online."
                    : form.location
                      ? "This room shows as unavailable on the website for this time."
                      : "Pick a room to hold it, or Off-site to leave the spa free."}
                </p>
              </div>
              {form.location === OFFSITE && (
                <div className="space-y-1.5">
                  <Label>Place <span className="font-normal text-muted-foreground">(optional)</span></Label>
                  <Input
                    value={form.offsite_location}
                    onChange={(e) => {
                      const v = e.target.value;
                      // Keep the Contabilidad place in step while it still matches.
                      const follow = form.call_type === "out" && form.call_place === form.offsite_location;
                      setForm({ ...form, offsite_location: v, call_place: follow ? v : form.call_place });
                    }}
                    placeholder="e.g. Hotel Costa Verde, Villa 4"
                  />
                </div>
              )}
              {/* Only on the Treatments calendar: hide website availability during
                  this window (lunch, off-site with no coverage). */}
              {calendarType === "treatment" && (
                <label className="flex items-start gap-2 cursor-pointer w-fit rounded-md border border-amber-300/60 bg-amber-50/60 px-3 py-2">
                  <Checkbox
                    className="mt-0.5"
                    checked={form.blocks_availability}
                    onCheckedChange={(v) => setForm({ ...form, blocks_availability: v === true })}
                  />
                  <span className="text-sm">
                    Block website availability
                    <span className="block text-xs text-muted-foreground">
                      No online slots during this time (e.g. lunch, or off-site with no therapist free). WhatsApp &amp; at-your-location requests stay open.
                    </span>
                  </span>
                </label>
              )}

            </FormSection>

            {!form.is_all_day && isStudioGroup(form.group_id) && (
              <FormSection
                title="Clase · Yoga Finance"
                icon={ClipboardList}
                summary={[form.client_name.trim(), form.yf_client_type || "Private class", form.charge_amount.trim() ? `$${form.charge_amount.trim()}` : ""].filter(Boolean).join(" · ")}
                open={detailsOpen}
                onOpenChange={setDetailsOpen}
              >
                <StudioClassFields
                  values={form as StudioClassForm}
                  onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
                  enabled={modalOpen && !readOnly}
                />
              </FormSection>
            )}

            {!form.is_all_day && !isStudioGroup(form.group_id) && (
              <FormSection
                title="Detalles de la reserva"
                icon={ClipboardList}
                summary={bookingDetailsLine({ client_name: form.client_name, treatment_label: form.treatment_label, therapist: form.therapist, therapist2: form.therapist2, charge_amount: parseCharge(form.charge_amount) ?? null, extra_treatments: form.therapist2.trim() ? form.extra_treatments : form.extra_treatments.filter((x) => x.t === 1), booked_by: form.booked_by, confirmed_by: form.confirmed_by, commission_to: form.commission_to })}
                open={detailsOpen}
                onOpenChange={setDetailsOpen}
              >
                <p className="text-xs text-muted-foreground">Cada dato en su campo, en vez de escribirlo en las notas. Todos son opcionales.</p>
                <SubHeading icon={UserRound}>Cliente y reserva</SubHeading>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Cliente</Label>
                    <Input
                      value={form.client_name}
                      onChange={(e) => setForm({ ...form, client_name: e.target.value })}
                      placeholder="ej. Peter"
                      list="cal-clients"
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Reservó (quién / por dónde)</Label>
                    <Input
                      value={form.booked_by}
                      onChange={(e) => setForm({ ...form, booked_by: e.target.value })}
                      placeholder="ej. WhatsApp Peter"
                      list="cal-booked-by"
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Confirmó</Label>
                    <Input
                      value={form.confirmed_by}
                      onChange={(e) => setForm({ ...form, confirmed_by: e.target.value })}
                      placeholder="ej. Mario / Maryeling"
                      list="cal-confirmed-by"
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Comisiona</Label>
                    <Input
                      value={form.commission_to}
                      onChange={(e) => setForm({ ...form, commission_to: e.target.value })}
                      placeholder="ej. Recepción"
                      list="cal-commission"
                      className="h-9"
                    />
                  </div>
                </div>
                <SubHeading icon={MapPin}>On Call / Out Call</SubHeading>
                <AccountingFields
                  values={form}
                  onChange={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
                  suggestions={accSuggest}
                  idPrefix="cal"
                  hideTherapists
                  part="where"
                  offsitePlace={form.location === OFFSITE ? form.offsite_location : ""}
                  naWhere={calendarType !== "treatment" || !form.location ? undefined : form.location === OFFSITE ? "out" : "on"}
                  missing={[]}
                />
                <SubHeading icon={Sparkles}>Terapeutas y tratamientos</SubHeading>
                <TherapistTreatments
                  therapist={form.therapist}
                  therapist2={form.therapist2}
                  treatment={form.treatment_label}
                  charge={form.charge_amount}
                  extras={form.extra_treatments}
                  therapistCalled={form.therapist_called}
                  therapist2Called={form.therapist2_called}
                  callType={form.call_type}
                  localPrice={form.local_price}
                  onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
                  treatmentList="cal-treatments"
                  therapistList="cal-therapists"
                  idPrefix="cal"
                />
                {(() => {
                  const acc = entryAccountingRows({
                    client: form.client_name, therapist: form.therapist, therapist2: form.therapist2,
                    treatment: form.treatment_label, cost: parseCharge(form.charge_amount) ?? null,
                    extras: form.extra_treatments, parse: parseCharge,
                  });
                  return (
                    <AccountingFields
                      values={form}
                      onChange={(k, v) => setForm((f) => ({ ...f, [k]: v }))}
                      suggestions={accSuggest}
                      idPrefix="cal"
                      hideTherapists
                      part="note"
                      passNote={acc.rows > 1 ? ` (${acc.rows} filas, una por tratamiento)` : ""}
                      missing={acc.missing}
                      localPrice={form.local_price}
                    />
                  );
                })()}
                <SubHeading icon={LinkIcon}>Link</SubHeading>
                <div className="grid grid-cols-1 sm:grid-cols-[1fr_2fr] gap-2">
                  <div className="space-y-1">
                    <Label className="text-xs">Nombre del link</Label>
                    <Input
                      value={form.link_label}
                      onChange={(e) => setForm({ ...form, link_label: e.target.value })}
                      placeholder="ej. Link CC"
                      list="cal-link-labels"
                      className="h-9"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">Link</Label>
                    <div className="flex items-center gap-1">
                      <Input
                        value={form.link_url}
                        onChange={(e) => setForm({ ...form, link_url: e.target.value })}
                        placeholder="https://…"
                        inputMode="url"
                        className="h-9"
                      />
                      {normalizeLinkInput(form.link_url) && (
                        <Button asChild type="button" variant="outline" size="sm" className="h-9 shrink-0 text-xs">
                          <a href={normalizeLinkInput(form.link_url)!} target="_blank" rel="noopener noreferrer">
                            <LinkIcon className="h-3.5 w-3.5 mr-1" /> Abrir
                          </a>
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
                <datalist id="cal-treatments">
                  {(accSuggest.treatment.length ? accSuggest.treatment : Array.from(new Set(servicesForEdit
                    .filter((sv: any) => sv.type === "treatment" && sv.title)
                    .map((sv: any) => /\d\s*min/i.test(sv.title) || !sv.duration_minutes ? String(sv.title) : `${sv.title} ${sv.duration_minutes} mins`))))
                    .map((t) => <option key={t} value={t} />)}
                </datalist>
                <datalist id="cal-clients">{accSuggest.client.map((v) => <option key={v} value={v} />)}</datalist>
                <datalist id="cal-booked-by">{usedValues(entries, "booked_by").map((v) => <option key={v} value={v} />)}</datalist>
                <datalist id="cal-confirmed-by">{usedValues(entries, "confirmed_by").map((v) => <option key={v} value={v} />)}</datalist>
                <datalist id="cal-commission">{mergeOptions(accSuggest.hotel, usedValues(entries, "commission_to")).map((v) => <option key={v} value={v} />)}</datalist>
                <datalist id="cal-link-labels">{usedValues(entries, "link_label").map((v) => <option key={v} value={v} />)}</datalist>
              </FormSection>
            )}


            {!form.is_all_day && (
              <FormSection
                title="Client notifications"
                icon={Mail}
                summary={notificationsLine(form)}
                open={notifyOpen}
                onOpenChange={setNotifyOpen}
              >
                <div className="space-y-1">
                  <Label className="text-xs">Client email</Label>
                  <Input
                    type="email"
                    value={form.client_email}
                    onChange={(e) => setForm({ ...form, client_email: e.target.value })}
                    placeholder="cliente@correo.com"
                    className="h-9"
                  />
                  <p className="text-[11px] text-muted-foreground">The emails greet the client by the name in <strong>Detalles de la reserva</strong>.</p>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Reminder before the appointment</Label>
                  <select
                    value={form.client_reminder_hours}
                    onChange={(e) => setForm({ ...form, client_reminder_hours: e.target.value })}
                    className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                  >
                    <option value="">No email reminder</option>
                    <option value="1">1 hour before</option>
                    <option value="2">2 hours before</option>
                    <option value="4">4 hours before</option>
                    <option value="24">1 day before</option>
                    <option value="48">2 days before</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 cursor-pointer">
                  <Checkbox
                    checked={form.client_review}
                    onCheckedChange={(v) => setForm({ ...form, client_review: !!v })}
                  />
                  <span className="text-sm">Ask for a review after the appointment</span>
                </label>
                <p className="text-xs text-muted-foreground">
                  Emails go to the client's address (needs a valid email). Edit the wording in{" "}
                  <strong>Client Emails → Appointment reminders &amp; reviews</strong>. The review sends ~5&nbsp;min after the appointment ends.
                </p>
              </FormSection>
            )}


            <FormSection icon={StickyNote} title="Notes" hint="Internal — the client never sees them." summary={form.notes.trim().split("\n")[0]} {...entryPart("notes", false)}>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs text-muted-foreground">Optional</Label>
                  <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={openInsertLink}>
                    <LinkIcon className="h-3.5 w-3.5 mr-1" /> Insert link
                  </Button>
                </div>
                <Textarea
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  rows={3}
                  placeholder="Internal notes — use Insert link, or paste a link and it becomes clickable"
                />
                {/* The textarea can't be clicked through, so surface the note's
                    links here — where they can be opened and renamed. */}
                {extractLinks(form.notes).length > 0 && (
                  <div className="space-y-1.5 rounded-md border border-border bg-muted/30 p-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Links in this note
                    </p>
                    {extractLinks(form.notes).map((link) =>
                      renamingLink === link.href ? (
                        <div key={link.href} className="space-y-1.5 rounded border border-border bg-background p-2">
                          <Input
                            autoFocus
                            value={linkNameDraft}
                            onChange={(e) => setLinkNameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") { e.preventDefault(); applyLinkName(link); }
                              if (e.key === "Escape") { e.preventDefault(); setRenamingLink(null); }
                            }}
                            placeholder="e.g. Ficha del cliente"
                            className="h-7 text-xs"
                          />
                          <div className="flex items-center gap-1">
                            <Button size="sm" className="h-6 text-[11px]" onClick={() => applyLinkName(link)}>Save</Button>
                            <Button size="sm" variant="ghost" className="h-6 text-[11px]" onClick={() => setRenamingLink(null)}>Cancel</Button>
                            <span className="ml-auto truncate text-[10px] text-muted-foreground" title={link.href}>
                              {prettyUrl(link.href)}
                            </span>
                          </div>
                        </div>
                      ) : (
                        <div
                          key={link.href}
                          className="flex items-center gap-2 rounded border border-border bg-background px-2 py-1.5"
                        >
                          <LinkIcon className="h-3.5 w-3.5 shrink-0 text-spa-sage" />
                          <a
                            href={link.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-w-0 flex-1"
                            title={link.href}
                          >
                            <span className="block truncate text-xs font-medium text-spa-sage hover:underline">
                              {link.named ? link.label : prettyUrl(link.href)}
                            </span>
                            {link.named && (
                              <span className="block truncate text-[10px] text-muted-foreground">
                                {prettyUrl(link.href)}
                              </span>
                            )}
                          </a>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-6 shrink-0 px-2 text-[11px]"
                            onClick={() => { setRenamingLink(link.href); setLinkNameDraft(link.named ? link.label : ""); }}
                          >
                            {link.named ? "Rename" : "Name it"}
                          </Button>
                        </div>
                      ),
                    )}
                  </div>
                )}
              </div>
            </FormSection>
          </div>
          <div className="sticky bottom-0 z-10 border-t border-border bg-background px-5 py-3">
            {/* Phone: two per row (Delete · Duplicate, then Cancel · Save), so the
                bar stays short and Save sits under the thumb. Desktop: one row,
                Delete/Duplicate left, Cancel/Save pushed to the right. */}
            <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
              {editingEntry && (
                <>
                  <Button
                    variant="destructive"
                    disabled={saving}
                    title="Move to the 30-day trash"
                    onClick={async () => { const e = editingEntry; closeEntryModal(); await handleDelete(e); }}
                  >
                    <Trash2 className="h-4 w-4 mr-1.5" /> Delete
                  </Button>
                  <Button variant="ghost" onClick={duplicateEntry} disabled={saving} title="Copy this entry into a new one">
                    <Copy className="h-4 w-4 mr-1.5" /> Duplicate
                  </Button>
                </>
              )}
              <Button variant="outline" className="sm:ml-auto" onClick={closeEntryModal}>Cancel</Button>
              <Button onClick={handleSave} disabled={saving}>{saving ? "Saving..." : editingEntry ? "Update" : "Create"}</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Insert link — display text + address, like Google Calendar's */}
      <Dialog open={linkDialogOpen} onOpenChange={setLinkDialogOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Insert link</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>Text to display</Label>
              <Input
                autoFocus
                value={linkText}
                onChange={(e) => setLinkText(e.target.value)}
                placeholder="e.g. Ficha del cliente"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Link to web address</Label>
              <Input
                value={linkUrl}
                onChange={(e) => setLinkUrl(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); insertLink(); } }}
                placeholder="https://docs.google.com/…"
              />
              <p className="text-xs text-muted-foreground">
                Leave the text blank to show the address itself.
              </p>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setLinkDialogOpen(false)}>Cancel</Button>
              <Button onClick={insertLink} disabled={!linkUrl.trim()}>Insert</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

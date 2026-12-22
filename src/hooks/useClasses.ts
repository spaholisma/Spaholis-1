import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchClosedClassDays, spaDateKey } from "@/lib/classClosures";
import { useLanguage } from "@/i18n/LanguageProvider";
import type { Language } from "@/i18n";
import { localizeRow, localizeRows } from "@/lib/localizeRow";
import { fetchRequestClassIds } from "@/lib/classRequests";
import { properName } from "@/lib/teacherPortfolioNames";

export interface ClassRow {
  id: string;
  title: string;
  description: string | null;
  category: string;
  duration_minutes: number;
  price: number;
  image_url: string | null;
  location: string | null;
  instructor: string | null;
  is_active: boolean;
  is_recurring: boolean;
  recurrence_rule: string | null;
  requires_payment: boolean;
  max_capacity: number;
  /** Custom display price label shown instead of the numeric USD price. */
  price_label: string | null;
  /** Direct-to-teacher payment instructions (when not paid through the site). */
  payment_instructions: string | null;
  /** Feature this class prominently on the web until this timestamp. */
  featured_until: string | null;
}

export interface ScheduleRow {
  id: string;
  class_id: string;
  start_time: string;
  end_time: string;
  spots_remaining: number;
  is_cancelled: boolean;
  classes: ClassRow;
}

const CLASS_I18N_FIELDS = ["title", "description", "location", "instructor", "payment_instructions"];

/** One-off events (workshops, special events…), apart from the weekly classes. */
export const EVENT_CATEGORIES = new Set(["Workshop", "Special Event", "Sound Bath", "Breathwork", "Meditation", "Retreat"]);

export function useClasses() {
  const { language } = useLanguage();
  return useQuery({
    queryKey: ["classes", language],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("classes")
        .select("*")
        .eq("is_active", true)
        .order("title");
      if (error) throw error;
      return localizeRows(data as any[], language, CLASS_I18N_FIELDS) as ClassRow[];
    },
  });
}

/** Active special events offered on request (no date needed): see classRequests.ts. */
export function useRequestEvents() {
  const { language } = useLanguage();
  return useQuery({
    queryKey: ["request-events", language],
    queryFn: async () => {
      const ids = await fetchRequestClassIds();
      if (ids.length === 0) return [] as ClassRow[];
      const { data, error } = await supabase
        .from("classes")
        .select("*")
        .in("id", ids)
        .eq("is_active", true)
        .order("title");
      if (error) throw error;
      return localizeRows(data as any[], language, CLASS_I18N_FIELDS) as ClassRow[];
    },
  });
}

/** One event with all its dates. */
export interface EventDates { cls: ClassRow; sessions: ScheduleRow[] }

/**
 * One entry per event, with every date inside, soonest first. The schedule has
 * a row per date, so an event repeated every week showed once per week.
 */
export function groupByEvent(rows: ScheduleRow[]): EventDates[] {
  const byId = new Map<string, EventDates>();
  for (const r of [...rows].sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime())) {
    const found = byId.get(r.class_id);
    if (found) found.sessions.push(r);
    else byId.set(r.class_id, { cls: r.classes, sessions: [r] });
  }
  return [...byId.values()];
}

/** How far ahead the Classes pages list sessions. */
export const UPCOMING_WINDOW_DAYS = 42;

/**
 * Upcoming sessions for the Classes pages: everything in the next 6 weeks, plus
 * the next session of any class that only happens later. (Before, only the
 * first 50 sessions were read, so with many classes on the schedule a class
 * whose first date came after them never showed on the website.)
 */
export function pickUpcomingSessions<T extends { class_id: string; start_time: string }>(rows: T[], now: Date = new Date()): T[] {
  const horizon = now.getTime() + UPCOMING_WINDOW_DAYS * 86_400_000;
  const inWindow = new Set<string>();
  for (const r of rows) if (new Date(r.start_time).getTime() <= horizon) inWindow.add(r.class_id);
  const firstLater = new Set<string>();
  return rows.filter((r) => {
    if (new Date(r.start_time).getTime() <= horizon) return true;
    if (inWindow.has(r.class_id) || firstLater.has(r.class_id)) return false;
    firstLater.add(r.class_id);
    return true;
  });
}

// What the public pages need of a session (not the internal pay fields).
const SESSION_COLUMNS = "id, class_id, start_time, end_time, spots_remaining, is_cancelled, instructor";

/**
 * Sessions + their class, without repeating the class in every row: the
 * sessions, the active classes and the closed days load at the same time and
 * are joined here. (Before, `classes(*)` copied each class's full description
 * into all ~280 sessions: ~440 KB per load instead of ~100 KB.)
 */
async function loadSessions(
  build: (q: any) => any,
  language: Language,
): Promise<ScheduleRow[]> {
  const [sessions, classes, closed] = await Promise.all([
    build(supabase.from("class_schedule").select(SESSION_COLUMNS)).eq("is_cancelled", false).order("start_time", { ascending: true }).limit(1000),
    supabase.from("classes").select("*").eq("is_active", true),
    fetchClosedClassDays(),
  ]);
  if (sessions.error) throw sessions.error;
  if (classes.error) throw classes.error;
  const byId = new Map<string, ClassRow>();
  for (const c of (classes.data ?? []) as any[]) {
    const cls = localizeRow(c, language, CLASS_I18N_FIELDS) as ClassRow;
    byId.set(c.id, { ...cls, instructor: cls.instructor && properName(cls.instructor) });
  }
  // Closed days (studio shut) are hidden; the database refuses bookings on them too.
  return ((sessions.data ?? []) as any[])
    .filter((s) => byId.has(s.class_id) && !closed.has(spaDateKey(s.start_time)))
    .map((s) => ({ ...s, instructor: s.instructor && properName(s.instructor), classes: byId.get(s.class_id)! })) as ScheduleRow[];
}

export function useUpcomingEvents() {
  const { language } = useLanguage();
  return useQuery({
    queryKey: ["upcoming-events", language],
    queryFn: async () => {
      const now = new Date().toISOString();
      const open = await loadSessions((q) => q.gte("start_time", now), language);
      return pickUpcomingSessions(open);
    },
  });
}

export function useWeekEvents() {
  const { language } = useLanguage();
  return useQuery({
    queryKey: ["week-events", language],
    queryFn: async () => {
      const { startOfWeek, addDays } = await import("date-fns");
      const weekStart = startOfWeek(new Date(), { weekStartsOn: 1 });
      // Every week the admin has scheduled (before: only 5 weeks, so the
      // calendar showed later weeks empty although the classes were saved).
      const rangeEnd = addDays(weekStart, 371); // ~1 year
      return loadSessions(
        (q) => q.gte("start_time", weekStart.toISOString()).lt("start_time", rangeEnd.toISOString()),
        language,
      );
    },
  });
}

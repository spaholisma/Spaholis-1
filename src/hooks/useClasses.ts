import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchClosedClassDays, spaDateKey } from "@/lib/classClosures";
import { useLanguage } from "@/i18n/LanguageProvider";
import { localizeRow, localizeRows } from "@/lib/localizeRow";
import { fetchRequestClassIds } from "@/lib/classRequests";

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

export function useUpcomingEvents() {
  const { language } = useLanguage();
  return useQuery({
    queryKey: ["upcoming-events", language],
    queryFn: async () => {
      const now = new Date().toISOString();
      const { data, error } = await supabase
        .from("class_schedule")
        .select("*, classes(*)")
        .gte("start_time", now)
        .eq("is_cancelled", false)
        .order("start_time", { ascending: true })
        .limit(1000);
      if (error) throw error;
      // Closed days (studio shut) are hidden; the database refuses bookings on them too.
      const closed = await fetchClosedClassDays();
      const open = (data ?? []).filter((s: any) => s.classes?.is_active && !closed.has(spaDateKey(s.start_time)));
      return pickUpcomingSessions(open as any[])
        .map((s: any) => ({
          ...s,
          classes: localizeRow(s.classes, language, CLASS_I18N_FIELDS),
        })) as ScheduleRow[];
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
      const { data, error } = await supabase
        .from("class_schedule")
        .select("*, classes(*)")
        .gte("start_time", weekStart.toISOString())
        .lt("start_time", rangeEnd.toISOString())
        .eq("is_cancelled", false)
        .order("start_time", { ascending: true })
        .limit(1000);
      if (error) throw error;
      // Closed days (studio shut) are hidden; the database refuses bookings on them too.
      const closed = await fetchClosedClassDays();
      return (data ?? [])
        .filter((s: any) => s.classes?.is_active && !closed.has(spaDateKey(s.start_time)))
        .map((s: any) => ({
          ...s,
          classes: localizeRow(s.classes, language, CLASS_I18N_FIELDS),
        })) as ScheduleRow[];
    },
  });
}

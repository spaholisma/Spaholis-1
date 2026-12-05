import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, ChevronDown, Mail, Sparkles, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ui/skeleton";
import { useWeekEvents } from "@/hooks/useClasses";
import { cn } from "@/lib/utils";
import { formatCRCWithUsd, USD_RATE } from "@/lib/currency";
import {
  buildClassOptions, initials, type PrivateKind, type SessionWithClass, type TeacherRow,
} from "@/lib/privateClassRequest";
import {
  addCatalogChoices, buildPrivateChoices, findChoice, holisPrivateChoices, offeringPrice, toHolisChoice, usePrivateOfferings,
  type CatalogClass, type PrivateChoice,
} from "@/lib/privateOfferings";
import { useLanguage } from "@/i18n/LanguageProvider";
import { useSiteContent } from "@/hooks/useSiteContent";
import { privatePricing } from "@/lib/otherOfferings";
import { TEACHER_PANEL_ENABLED } from "@/lib/features";

function Face({ name, photo }: { name: string | null; photo: string | null }) {
  if (photo) return <img src={photo} alt="" className="h-10 w-10 shrink-0 rounded-full object-cover ring-2 ring-background" />;
  return (
    <span className={cn(
      "flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-body text-xs font-semibold ring-2 ring-background",
      name ? "bg-spa-sage/25 text-spa-sage" : "bg-muted text-muted-foreground",
    )}>
      {name ? initials(name) : <Sparkles className="h-4 w-4" />}
    </span>
  );
}

function Row({ title, subtitle, name, photo }: { title: string; subtitle: string; name: string | null; photo: string | null }) {
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Face name={name} photo={photo} />
      <span className="flex min-w-0 flex-col text-left">
        <span className="truncate font-body text-sm font-medium text-foreground">{title}</span>
        <span className="truncate font-body text-xs text-muted-foreground">{subtitle}</span>
      </span>
    </span>
  );
}

/**
 * "Choose a class & teacher" for a private class request. Optional: the
 * default is "No specific class". The list is the teachers' own private
 * classes, each at her price (she sets them in her Teacher Panel) — only the
 * ones offered for this kind and this many people. A teacher who has not
 * listed hers yet still appears with the classes she teaches on the schedule,
 * and the price is confirmed by her.
 *
 * Since 2026-10 Holis runs the private classes (TEACHER_PANEL_ENABLED off):
 * the list is the kinds of class, one line each, at Holis' fixed prices, with
 * no teacher's name — except the teachers in NAMED_PRIVATE_TEACHERS (Evelina),
 * whose own classes keep it.
 *
 * A plain scrolling list rather than a Select: the wheel, the trackpad and a
 * finger then move it like the rest of the page, instead of the step-by-step
 * arrows a Select brings.
 */
export function PrivateClassPicker({
  kind,
  people,
  value,
  onChange,
  preselect,
}: {
  kind: PrivateKind;
  people: number;
  value: PrivateChoice | null;
  onChange: (choice: PrivateChoice | null) => void;
  /** Chosen on the way in — from a teacher's class page. Applied once. */
  preselect?: { offeringId?: string | null; classId?: string | null; teacherName?: string | null } | null;
}) {
  const { t } = useTranslation();
  const { data: offerings, isLoading: loadingOfferings } = usePrivateOfferings();
  // The classes we are actually teaching, for teachers who have not listed
  // their private classes yet: the scheduled sessions, as the Classes page shows.
  const { data: sessions, isLoading: loadingSessions } = useWeekEvents();
  const [teachers, setTeachers] = useState<TeacherRow[] | null>(null);
  // Upcoming sessions often have no teacher on them yet, so who has been
  // giving each class recently fills that in.
  const [recent, setRecent] = useState<SessionWithClass[] | null>(null);
  // Every class and event in the system, active or not (names only).
  const [catalog, setCatalog] = useState<CatalogClass[] | null>(null);
  const { language } = useLanguage();
  const [open, setOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    // 60 days: the same window send-private-class-request checks a teacher against.
    const since = new Date(Date.now() - 60 * 86_400_000).toISOString();
    Promise.all([
      (supabase as any).rpc("public_teachers"),
      supabase.from("class_schedule").select("class_id, instructor").eq("is_cancelled", false)
        .gte("start_time", since).lte("start_time", new Date().toISOString())
        .not("instructor", "is", null).order("start_time", { ascending: false }).limit(500),
      // If it can't be read, the list is as before (the schedule's classes).
      Promise.resolve((supabase as any).rpc("public_class_catalog")).catch(() => null),
    ]).then(([tr, r, cat]: any[]) => {
      if (!alive) return;
      setTeachers((tr?.data as TeacherRow[]) ?? []);
      setRecent(((r?.data as SessionWithClass[]) ?? []));
      setCatalog(Array.isArray(cat?.data) ? (cat.data as CatalogClass[]) : []);
    });
    return () => { alive = false; };
  }, []);

  // Every choice as the teachers set them up (her own private classes, her classes on the schedule).
  const allOptions = useMemo(() => {
    if (loadingOfferings || loadingSessions || teachers === null || recent === null || catalog === null) return null;
    const schedule = buildClassOptions((sessions ?? []) as any, teachers, recent);
    // If her private classes could not be read, the schedule still works.
    return buildPrivateChoices(offerings ?? [], schedule, kind, people);
  }, [offerings, loadingOfferings, sessions, loadingSessions, teachers, recent, catalog, kind, people]);
  // While Holis runs the private classes: the kinds of class at Holis' prices,
  // without the teacher's name (except the teachers who keep theirs) — and
  // then every other class and event in the system, each once.
  const options = useMemo(() => {
    if (!allOptions) return allOptions;
    const base = TEACHER_PANEL_ENABLED ? allOptions : holisPrivateChoices(allOptions);
    return addCatalogChoices(base, catalog ?? [], language === "es" ? "es" : "en");
  }, [allOptions, catalog, language]);
  const { data: siteContent } = useSiteContent();
  const studio = privatePricing((siteContent as any)?.privateSessions);
  const studioPrice = offeringPrice(
    { price_one: studio.onePerson, price_two: studio.twoPeople, price_group: studio.upToFour, price_extra: studio.extraPerson },
    kind, people,
  );

  // Arriving from a teacher's page: her private class is already chosen, and
  // the guest can still change it. A teacher who is not found picks nothing,
  // so a request never goes to somebody else by accident.
  const preselected = useRef(false);
  useEffect(() => {
    if (preselected.current || !options || !allOptions || !preselect) return;
    preselected.current = true;
    if (value) return;
    const raw = findChoice(allOptions, preselect);
    if (!raw) return;
    if (TEACHER_PANEL_ENABLED) { onChange(raw); return; }
    // Its line in Holis' list (the same class, the teacher's name only if she keeps it).
    const h = toHolisChoice(raw);
    const c = options.find((o) => o.key === h.key)
      ?? options.find((o) => o.title === h.title && o.teacherName === h.teacherName);
    if (c) onChange(c);
  }, [options, allOptions, preselect]); // eslint-disable-line react-hooks/exhaustive-deps

  const noClassTitle = t("consultation.privateNoClass", { defaultValue: "No specific class" });
  const noClassHint = t("consultation.privateNoClassHint", { defaultValue: "We'll help you choose" });
  const line = (c: PrivateChoice) => {
    if (!TEACHER_PANEL_ENABLED) {
      // Holis' fixed price, the same whoever teaches; the name only for the teachers who keep it.
      const who = c.teacherName ? t("consultation.privateWith", { name: c.teacherName, defaultValue: "with {{name}}" }) : null;
      return [who, studioPrice != null ? formatCRCWithUsd(studioPrice * USD_RATE) : null].filter(Boolean).join(" · ");
    }
    if (!c.teacherName) return t("consultation.privateTeacherTbc", { defaultValue: "Teacher to be confirmed" });
    const who = t("consultation.privateWith", { name: c.teacherName, defaultValue: "with {{name}}" });
    const price = c.offering ? offeringPrice(c.offering, kind, people) : null;
    return price != null
      ? `${who} · ${formatCRCWithUsd(price * USD_RATE)}`
      : `${who} · ${t("consultation.privatePriceByTeacher", { defaultValue: "price confirmed by her" })}`;
  };

  const pick = (option: PrivateChoice | null) => {
    onChange(option);
    setOpen(false);
  };

  const itemClass = (selected: boolean) =>
    cn(
      "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-spa-sage/10",
      selected && "bg-spa-sage/15",
    );

  return (
    <div className="relative overflow-hidden rounded-3xl border border-spa-sage/30 bg-gradient-to-br from-spa-sage/15 via-background to-background p-5 sm:p-6 shadow-sm">
      <div aria-hidden className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-spa-sage/20 blur-2xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-16 -left-10 h-40 w-40 rounded-full bg-primary/10 blur-2xl" />

      <div className="relative space-y-1.5">
        <p className="flex items-center gap-2 font-body text-[11px] font-semibold uppercase tracking-[0.22em] text-spa-sage">
          <Sparkles className="h-3.5 w-3.5" /> {t("consultation.privateEyebrow", { defaultValue: "Make it yours" })}
        </p>
        <h2 className="font-heading text-xl sm:text-2xl font-light text-foreground">
          {TEACHER_PANEL_ENABLED
            ? t("consultation.privatePickTitle", { defaultValue: "Choose a class & teacher" })
            : t("consultation.privatePickTitleHolis", { defaultValue: "Choose your class" })}
        </h2>
        <p className="font-body text-xs sm:text-sm text-muted-foreground leading-relaxed">
          {TEACHER_PANEL_ENABLED
            ? t("consultation.privatePickSubtitle", { defaultValue: "Optional — pick a class you love and your request goes straight to its teacher." })
            : t("consultation.privatePickSubtitleHolis", { defaultValue: "Optional — pick the class you would like and the Holis team arranges it with you." })}
        </p>
      </div>

      <div className="relative mt-4">
        {options === null ? (
          <Skeleton className="h-16 w-full rounded-2xl" />
        ) : (
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                role="combobox"
                aria-expanded={open}
                aria-label={TEACHER_PANEL_ENABLED
                  ? t("consultation.privatePickTitle", { defaultValue: "Choose a class & teacher" })
                  : t("consultation.privatePickTitleHolis", { defaultValue: "Choose your class" })}
                className="flex w-full items-center justify-between gap-2 rounded-2xl border border-spa-sage/40 bg-background/90 px-3 py-2.5 text-left shadow-sm backdrop-blur transition focus:outline-none focus-visible:ring-2 focus-visible:ring-spa-sage"
              >
                {value
                  ? <Row title={value.title} subtitle={line(value)} name={value.teacherName} photo={value.teacherPhoto} />
                  : <Row title={noClassTitle} subtitle={noClassHint} name={null} photo={null} />}
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              sideOffset={6}
              className="w-[var(--radix-popover-trigger-width)] rounded-2xl p-1.5"
              onOpenAutoFocus={(e) => {
                // Keep the page still; the list is scrolled, not focused into.
                e.preventDefault();
                listRef.current?.focus({ preventScroll: true });
              }}
            >
              {/* Plain scrolling: wheel, trackpad and finger all behave normally. */}
              <div
                ref={listRef}
                role="listbox"
                tabIndex={-1}
                className="max-h-[19rem] space-y-1 overflow-y-auto overscroll-contain pr-0.5 outline-none"
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={value === null}
                  onClick={() => pick(null)}
                  className={itemClass(value === null)}
                >
                  <Row title={noClassTitle} subtitle={noClassHint} name={null} photo={null} />
                  {value === null && <Check className="h-4 w-4 shrink-0 text-spa-sage" />}
                </button>
                {options.map((o) => {
                  const selected = value?.key === o.key;
                  return (
                    <button
                      key={o.key}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => pick(o)}
                      className={itemClass(selected)}
                    >
                      <Row title={o.title} subtitle={line(o)} name={o.teacherName} photo={o.teacherPhoto} />
                      {selected && <Check className="h-4 w-4 shrink-0 text-spa-sage" />}
                    </button>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </div>

      <p className="relative mt-3 flex items-start gap-2 font-body text-xs text-muted-foreground">
        {!TEACHER_PANEL_ENABLED ? (
          <>
            <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-spa-sage" />
            <span>{value?.teacherName
              ? t("consultation.privateGoesToHolisWith", { name: value.teacherName, defaultValue: "Your request goes to the Holis team, who will arrange it with {{name}} and you." })
              : t("consultation.privateGoesToHolis", { defaultValue: "Your request goes to the Holis team, who will arrange your private class with you." })}</span>
          </>
        ) : value?.teacherName ? (
          <>
            <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-spa-sage" />
            <span>{t("consultation.privateGoesTo", { name: value.teacherName, defaultValue: "Your request goes straight to {{name}} and the Holis team." })}</span>
          </>
        ) : (
          <>
            <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-spa-sage" />
            <span>{t("consultation.privateGoesToTeam", { defaultValue: "Our team will help you find the right class and teacher." })}</span>
          </>
        )}
      </p>
    </div>
  );
}

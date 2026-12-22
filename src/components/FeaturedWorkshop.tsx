import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { CalendarDays, Clock, ChevronLeft, ChevronRight } from "lucide-react";
import { groupByEvent, useUpcomingEvents, type ScheduleRow } from "@/hooks/useClasses";
import { useLanguage } from "@/i18n/LanguageProvider";
import { formatCRC } from "@/lib/currency";
import { RichText } from "@/components/ui/rich-text";
import { framed } from "@/lib/imageFrame";
import { cn } from "@/lib/utils";

const FALLBACK_IMG = "/class-placeholder.jpg";

/**
 * A prominent, self-hiding highlight for one-off featured classes/workshops.
 * Rotates through every class whose `featured_until` is in the future, one slide
 * each (its next date with a free spot), soonest first. Renders nothing when there are none, so it can be
 * dropped onto any page and simply disappears after the dates pass.
 */
export function useFeaturedEvents(): ScheduleRow[] {
  const { data: events } = useUpcomingEvents();
  const now = Date.now();
  const open = (events ?? [])
    .filter((e) => {
      const until = (e.classes as any)?.featured_until;
      return until && new Date(until).getTime() > now && new Date(e.start_time).getTime() > now;
    });
  // One slide per class: one that repeats every week filled the banner with itself.
  return groupByEvent(open)
    .map((g) => g.sessions.find((s) => s.spots_remaining > 0) ?? g.sessions[0])
    .sort((a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime());
}

/** The soonest upcoming featured event (kept for callers that just need one). */
export function useFeaturedEvent(): ScheduleRow | undefined {
  return useFeaturedEvents()[0];
}

export function FeaturedWorkshop({ variant = "full" }: { variant?: "full" | "compact" }) {
  const featuredList = useFeaturedEvents();
  const [idx, setIdx] = useState(0);
  const count = featuredList.length;

  // Auto-rotate through the featured events.
  useEffect(() => {
    if (count <= 1) return;
    const t = setInterval(() => setIdx((i) => (i + 1) % count), 5000);
    return () => clearInterval(t);
  }, [count]);
  useEffect(() => {
    if (idx >= count && count > 0) setIdx(0);
  }, [count, idx]);

  if (count === 0) return null;

  const current = Math.min(idx, count - 1);

  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-spa-sage/30 shadow-md"
      style={{ background: "linear-gradient(135deg, #1f5f6b 0%, #16424b 100%)" }}
    >
      {/* Every slide sits in the same grid cell, so the banner is as tall as its
          tallest slide and keeps that size when it changes — whatever the photo's
          shape or the length of the text. */}
      <div className="grid">
        {featuredList.map((event, i) => (
          <div
            key={event.class_id}
            aria-hidden={i !== current}
            className={cn(
              "[grid-area:1/1] min-w-0 transition-[opacity,visibility] duration-500",
              i === current ? "visible opacity-100" : "invisible opacity-0",
            )}
          >
            <Slide event={event} variant={variant} />
          </div>
        ))}
      </div>

      {/* Prev / next arrows */}
      {count > 1 && (
        <>
          <button
            type="button"
            onClick={() => setIdx((i) => (i - 1 + count) % count)}
            aria-label="Previous event"
            className="absolute left-2 top-[6.5rem] md:top-1/2 -translate-y-1/2 z-10 h-10 w-10 rounded-full bg-spa-charcoal/40 hover:bg-spa-charcoal/50 text-spa-cream flex items-center justify-center transition-colors backdrop-blur-sm"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <button
            type="button"
            onClick={() => setIdx((i) => (i + 1) % count)}
            aria-label="Next event"
            className="absolute right-2 top-[6.5rem] md:top-1/2 -translate-y-1/2 z-10 h-10 w-10 rounded-full bg-spa-charcoal/40 hover:bg-spa-charcoal/50 text-spa-cream flex items-center justify-center transition-colors backdrop-blur-sm"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </>
      )}

      {/* Rotation dots */}
      {count > 1 && (
        <div className="absolute bottom-3 right-4 flex items-center gap-1.5 z-10">
          {featuredList.map((_, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setIdx(i)}
              aria-label={`Show featured event ${i + 1}`}
              className={`h-2 rounded-full transition-all ${i === current ? "w-5 bg-spa-cream" : "w-2 bg-spa-cream/40 hover:bg-spa-cream/70"}`}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** One featured class: its photo in a frame of fixed shape, and its details. */
function Slide({ event, variant }: { event: ScheduleRow; variant: "full" | "compact" }) {
  const { language } = useLanguage();
  const locale = language === "es" ? "es-CR" : "en-US";
  const cls = event.classes;
  const start = new Date(event.start_time);
  const dateLabel = start.toLocaleDateString(locale, {
    weekday: "long", month: "long", day: "numeric", timeZone: "America/Costa_Rica",
  });
  const timeLabel = start.toLocaleTimeString(locale, {
    hour: "numeric", minute: "2-digit", timeZone: "America/Costa_Rica",
  });
  const priceLabel = (cls as any).price_label || (Number(cls.price) > 0 ? formatCRC(cls.price) : "");
  const teacher = (event as any).instructor?.trim() || cls.instructor;

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)] grid-rows-[13rem_1fr] md:min-h-[340px] md:grid-cols-[38%_minmax(0,1fr)] md:grid-rows-1">
      {/* The photo fills its frame and never stretches it. */}
      <div className="relative overflow-hidden bg-[#16424b]">
        <img
          {...framed(cls.image_url || FALLBACK_IMG)}
          alt={cls.title}
          className="absolute inset-0 h-full w-full object-cover"
          loading="lazy"
          onError={(e) => { const el = e.currentTarget as HTMLImageElement; if (!el.src.endsWith(FALLBACK_IMG)) el.src = FALLBACK_IMG; }}
        />
      </div>

      {/* Content — on a computer it stays clear of the right arrow */}
      <div className="p-4 sm:p-5 md:py-6 md:pl-6 md:pr-16 pb-10 md:pb-10 flex flex-col justify-center text-spa-cream">
        <span className="self-start rounded-full bg-spa-cream/15 px-2.5 py-0.5 mb-2 font-body text-[11px] font-semibold uppercase tracking-[0.16em]">
          Special event
        </span>

        <h2 className="font-heading text-lg sm:text-xl md:text-2xl font-semibold leading-tight mb-1.5">
          {cls.title}
        </h2>

        {variant === "full" && cls.description && (
          // The box is hidden on a phone, not the text itself: md:block on the
          // text would switch its line-clamp off and let it grow.
          <div className="mb-3 hidden md:block">
            <p className="font-body text-sm text-spa-cream/80 leading-relaxed line-clamp-4">
              <RichText value={cls.description} />
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-4 font-body text-xs sm:text-sm text-spa-cream/90">
          <span className="inline-flex items-center gap-1.5 capitalize">
            <CalendarDays className="h-3.5 w-3.5" /> {dateLabel}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5" /> {timeLabel} · {cls.duration_minutes} min
          </span>
          {priceLabel && (
            <span className="font-heading text-base font-semibold text-spa-cream">{priceLabel}</span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Button asChild size="sm" className="bg-spa-cream text-[#16424b] hover:bg-white">
            <Link to={`/class-booking?class=${event.id}`}>Reserve your spot</Link>
          </Button>
          {teacher && (
            <span className="font-body text-xs sm:text-sm text-spa-cream/70">with {teacher}</span>
          )}
        </div>
      </div>
    </div>
  );
}

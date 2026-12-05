import { useState } from "react";
import { ChevronDown, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

// The pieces both appointment windows share (Edit Entry for the ones made by
// hand, Edit Booking for website bookings): a card per part of the form, each
// with a round icon and a title, and small headings inside.

/** The round icon at the head of each part of the form. */
export function SectionIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-foreground/70">
      <Icon className="h-4 w-4" />
    </span>
  );
}

/** Shown under a closed section's title when it has nothing in it yet. */
export const EMPTY_SECTION_SUMMARY = "Vacío — toca para abrir";

/**
 * One part of the form: icon, title, and its fields in a card. Every part can
 * be closed (tap its header) so the window stays short; a closed part shows a
 * one-line summary of what is in it, so nothing is hidden. `open`/`onOpenChange`
 * control it from outside; otherwise it starts as `defaultOpen`.
 */
export function FormSection({
  icon, title, hint, aside, children, className, summary, defaultOpen = true, open: openProp, onOpenChange,
}: {
  icon: LucideIcon; title: string; hint?: string; aside?: React.ReactNode; children: React.ReactNode; className?: string;
  summary?: string; defaultOpen?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void;
}) {
  const [openState, setOpenState] = useState(defaultOpen);
  const open = openProp ?? openState;
  const toggle = () => { setOpenState(!open); onOpenChange?.(!open); };
  return (
    <section className={cn("rounded-xl border bg-card shadow-sm transition-colors", open ? "border-border/70" : "border-border/50 bg-card/70", className)}>
      {/* The whole header opens / closes the part; the button is stretched over it. */}
      <div className="relative flex items-center gap-3 p-4">
        <SectionIcon icon={icon} />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold leading-tight">
            <button
              type="button"
              onClick={toggle}
              aria-expanded={open}
              className="text-left after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
            >
              {title}
            </button>
          </h3>
          {open
            ? hint && <p className="text-xs text-muted-foreground">{hint}</p>
            : <p className="truncate text-xs text-muted-foreground">{summary || EMPTY_SECTION_SUMMARY}</p>}
        </div>
        {open && aside && <div className="relative z-10">{aside}</div>}
        <ChevronDown aria-hidden className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </div>
      {open && <div className="space-y-3 px-4 pb-4">{children}</div>}
    </section>
  );
}

/** A small heading inside a section (e.g. "Cliente y reserva"). */
export function SubHeading({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-1.5 border-t border-border/60 pt-3 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground first:border-t-0 first:pt-0">
      <Icon className="h-3.5 w-3.5" /> {children}
    </p>
  );
}

/** "60 min" / "1 h 30 min". */
export function formatDuration(mins: number): string {
  if (!Number.isFinite(mins) || mins <= 0) return "";
  const h = Math.floor(mins / 60), m = mins % 60;
  return h === 0 ? `${m} min` : m === 0 ? `${h} h` : `${h} h ${m} min`;
}

/** A duration as a small pill ("1 h"). */
export function DurationChip({ mins }: { mins: number }) {
  const text = formatDuration(mins);
  if (!text) return null;
  return <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground/80">{text}</span>;
}

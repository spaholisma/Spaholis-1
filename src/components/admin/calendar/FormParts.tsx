import type { LucideIcon } from "lucide-react";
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

/** One part of the form: icon, title, and its fields in a card. */
export function FormSection({
  icon, title, hint, aside, children, className,
}: { icon: LucideIcon; title: string; hint?: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("space-y-3 rounded-xl border border-border/70 bg-card p-4 shadow-sm", className)}>
      <div className="flex items-center gap-3">
        <SectionIcon icon={icon} />
        <div className="min-w-0 flex-1">
          <h3 className="text-sm font-semibold leading-tight">{title}</h3>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {aside}
      </div>
      {children}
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

import { cn } from "@/lib/utils";
import { money } from "@/lib/accounting";
import { type YogaEntry, classReport, clientTypeReport, teacherReport } from "@/lib/yogaFinance";

// Yoga Finance → Reportes: by teacher (what to pay), by client type and by
// class, from the rows of the month (or the whole year in the Resumen).

export function YogaReports({ entries, periodLabel, onFilter }: { entries: YogaEntry[]; periodLabel: string; onFilter?: (text: string) => void }) {
  const teachers = teacherReport(entries);
  const types = clientTypeReport(entries);
  const classes = classReport(entries);
  const th = "px-3 py-2 font-semibold border-b-2 border-r border-border last:border-r-0 whitespace-nowrap";
  const td = "px-3 py-2 border-b border-r border-border/70 last:border-r-0 tabular-nums";
  const name = (n: string) => onFilter
    ? <button type="button" className="text-left font-medium text-foreground hover:underline underline-offset-2" onClick={() => onFilter(n)}>{n}</button>
    : <span className="font-medium text-foreground">{n}</span>;

  const Box = ({ title, children }: { title: string; children: React.ReactNode }) => (
    <div className="space-y-2">
      <h4 className="font-heading text-base font-medium text-foreground">{title} <span className="text-sm font-body font-normal text-muted-foreground">· {periodLabel}</span></h4>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">{children}</div>
    </div>
  );

  return (
    <div className="grid gap-5 xl:grid-cols-2">
      <Box title="Teachers">
        <table className="w-full border-separate border-spacing-0 font-body text-sm">
          <thead><tr className="bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
            <th className={cn(th, "text-left")}>Teacher</th><th className={cn(th, "text-right")}>Clases</th><th className={cn(th, "text-right")}>No show</th>
            <th className={cn(th, "text-right")}>Salario</th><th className={cn(th, "text-right")}>% privadas</th><th className={cn(th, "text-right bg-spa-sage/20 text-foreground")}>Total a pagar</th>
          </tr></thead>
          <tbody>
            {teachers.map((r) => (
              <tr key={r.name}>
                <td className={td}>{name(r.name)}</td><td className={cn(td, "text-right")}>{r.classes}</td><td className={cn(td, "text-right")}>{r.noShows || "—"}</td>
                <td className={cn(td, "text-right")}>{money(r.pay)}</td><td className={cn(td, "text-right")}>{r.commission ? money(r.commission) : "—"}</td>
                <td className={cn(td, "text-right font-semibold bg-spa-sage/10")}>{money(r.total)}</td>
              </tr>
            ))}
            {teachers.length === 0 && <tr><td colSpan={6} className="py-6 text-center text-muted-foreground">Sin datos.</td></tr>}
          </tbody>
        </table>
      </Box>
      <Box title="Tipos de cliente">
        <table className="w-full border-separate border-spacing-0 font-body text-sm">
          <thead><tr className="bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
            <th className={cn(th, "text-left")}>Tipo</th><th className={cn(th, "text-right")}># PAX</th><th className={cn(th, "text-right")}>Ingresos</th><th className={cn(th, "text-right")}>HWC</th>
          </tr></thead>
          <tbody>
            {types.map((r) => (
              <tr key={r.name}>
                <td className={td}>{name(r.name)}</td><td className={cn(td, "text-right")}>{r.pax}</td>
                <td className={cn(td, "text-right")}>{money(r.income)}</td><td className={cn(td, "text-right")}>{money(r.hwc)}</td>
              </tr>
            ))}
            {types.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-muted-foreground">Sin datos.</td></tr>}
          </tbody>
        </table>
      </Box>
      <Box title="Clases">
        <table className="w-full border-separate border-spacing-0 font-body text-sm">
          <thead><tr className="bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">
            <th className={cn(th, "text-left")}>Clase</th><th className={cn(th, "text-right")}>Veces</th><th className={cn(th, "text-right")}># PAX</th>
            <th className={cn(th, "text-right")}>Ingresos</th><th className={cn(th, "text-right")}>Pago teachers</th>
          </tr></thead>
          <tbody>
            {classes.map((r) => (
              <tr key={r.name}>
                <td className={td}>{name(r.name)}</td><td className={cn(td, "text-right")}>{r.sessions}</td><td className={cn(td, "text-right")}>{r.pax}</td>
                <td className={cn(td, "text-right")}>{money(r.income)}</td><td className={cn(td, "text-right")}>{money(r.pay)}</td>
              </tr>
            ))}
            {classes.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-muted-foreground">Sin datos.</td></tr>}
          </tbody>
        </table>
      </Box>
    </div>
  );
}

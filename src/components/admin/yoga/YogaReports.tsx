import { cn } from "@/lib/utils";
import { money } from "@/lib/accounting";
import { type YogaEntry, classReport, clientTypeReport, productReport, teacherReport } from "@/lib/yogaFinance";

// Yoga Finance → Reportes: by teacher (what to pay), by class, by client type
// and the membership / pass sales, from the rows of the month (or the whole
// year in the Resumen). Two columns on a wide screen so nothing leaves a hole:
// Teachers + Clases on the left, Tipos de cliente + Ventas on the right.

const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = <T,>(rows: T[], f: (r: T) => number) => r2(rows.reduce((s, r) => s + f(r), 0));

const TH = "px-3 py-2 font-semibold border-b-2 border-r border-border last:border-r-0 whitespace-nowrap";
const TD = "px-3 py-2 border-b border-r border-border/70 last:border-r-0 tabular-nums";
const TF = "px-3 py-2 border-r border-border/70 last:border-r-0 tabular-nums";

function Box({ title, periodLabel, help, children }: { title: string; periodLabel: string; help?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 min-w-0">
      <div>
        <h4 className="font-heading text-base font-medium text-foreground">
          {title} <span className="text-sm font-body font-normal text-muted-foreground">· {periodLabel}</span>
        </h4>
        {help && <p className="font-body text-xs text-muted-foreground">{help}</p>}
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-card">{children}</div>
    </section>
  );
}

function Table({ head, children, foot, empty, cols }: { head: React.ReactNode; children: React.ReactNode; foot?: React.ReactNode; empty: boolean; cols: number }) {
  return (
    <table className="w-full border-separate border-spacing-0 font-body text-sm">
      <thead><tr className="bg-muted/60 text-[11px] uppercase tracking-wider text-muted-foreground">{head}</tr></thead>
      <tbody className="[&>tr:nth-child(even)]:bg-muted/20">
        {children}
        {empty && <tr><td colSpan={cols} className="py-6 text-center text-muted-foreground">Sin datos.</td></tr>}
      </tbody>
      {foot && !empty && <tfoot><tr className="bg-muted/50 font-semibold">{foot}</tr></tfoot>}
    </table>
  );
}

export function YogaReports({ entries, periodLabel, onFilter }: { entries: YogaEntry[]; periodLabel: string; onFilter?: (text: string) => void }) {
  const teachers = teacherReport(entries);
  const types = clientTypeReport(entries);
  const classes = classReport(entries);
  const products = productReport(entries);
  const name = (n: string) => onFilter
    ? <button type="button" className="text-left font-medium text-foreground hover:underline underline-offset-2" onClick={() => onFilter(n)}>{n}</button>
    : <span className="font-medium text-foreground">{n}</span>;
  const right = (extra?: string) => cn(TD, "text-right", extra);

  return (
    <div className="grid gap-6 xl:grid-cols-2 items-start">
      <div className="space-y-6 min-w-0">
        <Box title="Teachers" periodLabel={periodLabel} help="Clases = las que dio (Pago de clase). Total a pagar = salario + su % de las clases privadas.">
          <Table cols={6} empty={teachers.length === 0}
            head={<>
              <th className={cn(TH, "text-left")}>Teacher</th><th className={cn(TH, "text-right")}>Clases</th><th className={cn(TH, "text-right")}>No show</th>
              <th className={cn(TH, "text-right")}>Salario</th><th className={cn(TH, "text-right")}>% privadas</th><th className={cn(TH, "text-right bg-spa-sage/20 text-foreground")}>Total a pagar</th>
            </>}
            foot={<>
              <td className={TF}>Total</td><td className={cn(TF, "text-right")}>{sum(teachers, (r) => r.classes)}</td>
              <td className={cn(TF, "text-right")}>{sum(teachers, (r) => r.noShows) || "—"}</td>
              <td className={cn(TF, "text-right")}>{money(sum(teachers, (r) => r.pay))}</td>
              <td className={cn(TF, "text-right")}>{money(sum(teachers, (r) => r.commission))}</td>
              <td className={cn(TF, "text-right bg-spa-sage/20")}>{money(sum(teachers, (r) => r.total))}</td>
            </>}>
            {teachers.map((r) => (
              <tr key={r.name}>
                <td className={TD}>{name(r.name)}</td><td className={right()}>{r.classes || "—"}</td><td className={right()}>{r.noShows || "—"}</td>
                <td className={right()}>{money(r.pay)}</td><td className={right()}>{r.commission ? money(r.commission) : "—"}</td>
                <td className={right("font-semibold bg-spa-sage/10")}>{money(r.total)}</td>
              </tr>
            ))}
          </Table>
        </Box>

        <Box title="Clases" periodLabel={periodLabel} help="Veces = días y horas distintas en que se dio. Pago teachers = salario + %.">
          <Table cols={5} empty={classes.length === 0}
            head={<>
              <th className={cn(TH, "text-left")}>Clase</th><th className={cn(TH, "text-right")}>Veces</th><th className={cn(TH, "text-right")}># PAX</th>
              <th className={cn(TH, "text-right")}>Ingresos</th><th className={cn(TH, "text-right")}>Pago teachers</th>
            </>}
            foot={<>
              <td className={TF}>Total</td><td className={cn(TF, "text-right")}>{sum(classes, (r) => r.sessions)}</td>
              <td className={cn(TF, "text-right")}>{sum(classes, (r) => r.pax)}</td>
              <td className={cn(TF, "text-right")}>{money(sum(classes, (r) => r.income))}</td>
              <td className={cn(TF, "text-right")}>{money(sum(classes, (r) => r.pay))}</td>
            </>}>
            {classes.map((r) => (
              <tr key={r.name}>
                <td className={TD}>{name(r.name)}</td><td className={right()}>{r.sessions}</td><td className={right()}>{r.pax}</td>
                <td className={right()}>{money(r.income)}</td><td className={right()}>{money(r.pay)}</td>
              </tr>
            ))}
          </Table>
        </Box>
      </div>

      <div className="space-y-6 min-w-0">
        <Box title="Tipos de cliente" periodLabel={periodLabel} help="HWC = lo que queda para Holis después de comisiones.">
          <Table cols={4} empty={types.length === 0}
            head={<>
              <th className={cn(TH, "text-left")}>Tipo</th><th className={cn(TH, "text-right")}># PAX</th><th className={cn(TH, "text-right")}>Ingresos</th><th className={cn(TH, "text-right")}>HWC</th>
            </>}
            foot={<>
              <td className={TF}>Total</td><td className={cn(TF, "text-right")}>{sum(types, (r) => r.pax)}</td>
              <td className={cn(TF, "text-right")}>{money(sum(types, (r) => r.income))}</td>
              <td className={cn(TF, "text-right")}>{money(sum(types, (r) => r.hwc))}</td>
            </>}>
            {types.map((r) => (
              <tr key={r.name}>
                <td className={TD}>{name(r.name)}</td><td className={right()}>{r.pax || "—"}</td>
                <td className={right()}>{r.income ? money(r.income) : "—"}</td><td className={right()}>{r.hwc ? money(r.hwc) : "—"}</td>
              </tr>
            ))}
          </Table>
        </Box>

        {products.length > 0 && (
          <Box title="Membresías, pases y otros" periodLabel={periodLabel} help="Ventas escritas en la columna Clase (no son clases).">
            <Table cols={3} empty={false}
              head={<>
                <th className={cn(TH, "text-left")}>Producto</th><th className={cn(TH, "text-right")}>Ventas</th><th className={cn(TH, "text-right")}>Ingresos</th>
              </>}
              foot={<>
                <td className={TF}>Total</td><td className={cn(TF, "text-right")}>{sum(products, (r) => r.sales)}</td>
                <td className={cn(TF, "text-right")}>{money(sum(products, (r) => r.income))}</td>
              </>}>
              {products.map((r) => (
                <tr key={r.name}>
                  <td className={TD}>{name(r.name)}</td><td className={right()}>{r.sales || "—"}</td><td className={right()}>{money(r.income)}</td>
                </tr>
              ))}
            </Table>
          </Box>
        )}
      </div>
    </div>
  );
}

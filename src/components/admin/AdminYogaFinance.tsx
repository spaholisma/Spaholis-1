import { Flower2 } from "lucide-react";

// Admin → Finance → Yoga Finance. The yoga studio's monthly finance sheets
// (the "Finance Yoga Studio" Excel), built the same way as Contabilidad.
// For now only the page itself: how the classes calendar feeds it is being
// planned with the owner first.
export function AdminYogaFinance() {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-heading font-bold text-foreground">Yoga Finance</h2>
        <p className="font-body text-sm text-muted-foreground">
          Las finanzas del estudio de yoga: clases, pases y membresías, pago a teachers, gastos y ganancia neta.
        </p>
      </div>
      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-card px-6 py-14 text-center">
        <Flower2 className="h-8 w-8 text-muted-foreground" aria-hidden />
        <p className="font-body text-sm font-medium text-foreground">En preparación</p>
        <p className="max-w-md font-body text-sm text-muted-foreground">
          Aquí van a estar los meses del año como en el Excel. Primero estamos definiendo cómo llegan los datos desde el calendario de clases.
        </p>
      </div>
    </div>
  );
}

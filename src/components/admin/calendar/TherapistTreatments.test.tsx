import { describe, it, expect } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { TherapistTreatments, type ExtraTreatment } from "./AccountingFields";

// The block of the agenda form: Terapeuta and her treatments (up to 4), then
// the 2º terapeuta and his own.
function Harness({ t2 = "" }: { t2?: string }) {
  const [f, setF] = useState({ therapist: "Susana", therapist2: t2, treatment_label: "Holisynergie 90 min", charge_amount: "97", extra_treatments: [] as ExtraTreatment[] });
  return (
    <>
      <TherapistTreatments
        therapist={f.therapist} therapist2={f.therapist2} treatment={f.treatment_label} charge={f.charge_amount}
        extras={f.extra_treatments} onChange={(p) => setF((x) => ({ ...x, ...p }))}
        treatmentList="t" therapistList="th" idPrefix="x"
      />
      <output data-testid="state">{JSON.stringify(f.extra_treatments)}</output>
    </>
  );
}
const state = () => JSON.parse(screen.getByTestId("state").textContent || "[]");

describe("Several treatments per therapist", () => {
  it("adds up to 4 treatments for the Terapeuta, each with its own Cobrar", () => {
    render(<Harness />);
    expect(screen.getByDisplayValue("Holisynergie 90 min")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Agregar tratamiento \(1 de 4\)/ }));
    fireEvent.click(screen.getByRole("button", { name: /Agregar tratamiento \(2 de 4\)/ }));
    fireEvent.click(screen.getByRole("button", { name: /Agregar tratamiento \(3 de 4\)/ }));
    // 4 now: no more button.
    expect(screen.queryByRole("button", { name: /Agregar tratamiento \(/ })).toBeNull();
    expect(screen.getAllByText(/^Cobrar \(\$\)$/)).toHaveLength(4);
    expect(state().map((x: ExtraTreatment) => x.slot)).toEqual([2, 3, 4]);

    const inputs = screen.getAllByPlaceholderText("ej. Pure Bliss 60 min");
    fireEvent.change(inputs[0], { target: { value: "Pure Bliss 60 min" } });
    expect(state()[0]).toMatchObject({ slot: 2, t: 1, treatment: "Pure Bliss 60 min" });

    // Remove the 2nd: the others keep their slot.
    fireEvent.click(screen.getByRole("button", { name: "Quitar tratamiento 2" }));
    expect(state().map((x: ExtraTreatment) => x.slot)).toEqual([3, 4]);
    expect(screen.getByRole("button", { name: /Agregar tratamiento \(3 de 4\)/ })).toBeTruthy();
  });

  it("the 2º terapeuta shares the first treatment until he gets his own", () => {
    render(<Harness t2="Jenny" />);
    expect(screen.getByText(/Comparte el primer tratamiento/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Agregar tratamiento de Jenny \(0 de 4\)/ }));
    expect(screen.queryByText(/Comparte el primer tratamiento/)).toBeNull();
    expect(state()).toEqual([{ slot: 5, t: 2, treatment: "", amount: "" }]);
  });

  it("no 2º terapeuta, no treatments for him", () => {
    render(<Harness />);
    expect(screen.queryByRole("button", { name: /Agregar tratamiento de/ })).toBeNull();
  });
});

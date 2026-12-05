import { describe, it, expect } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { AccountingFields, EMPTY_SUGGESTIONS, TherapistTreatments, callChoice, type ExtraTreatment } from "./AccountingFields";

// The block of the agenda form: Terapeuta and her treatments (up to 4), then
// the 2º terapeuta and his own.
function Harness({ t2 = "", where = "", called = [false, false] }: { t2?: string; where?: string; called?: [boolean, boolean] }) {
  const [f, setF] = useState({
    therapist: "Susana", therapist2: t2, treatment_label: "Holisynergie 90 min", charge_amount: "97",
    extra_treatments: [] as ExtraTreatment[], therapist_called: called[0], therapist2_called: called[1],
  });
  return (
    <>
      <TherapistTreatments
        therapist={f.therapist} therapist2={f.therapist2} treatment={f.treatment_label} charge={f.charge_amount}
        extras={f.extra_treatments} onChange={(p) => setF((x) => ({ ...x, ...p }))}
        therapistCalled={f.therapist_called} therapist2Called={f.therapist2_called} callType={where}
        treatmentList="t" therapistList="th" idPrefix="x"
      />
      <output data-testid="state">{JSON.stringify(f.extra_treatments)}</output>
      <output data-testid="called">{JSON.stringify([f.therapist_called, f.therapist2_called])}</output>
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

  it("N/A (nobody called): no 'called outside hours' ticks at all", () => {
    render(<Harness t2="Jenny" where="on" />);
    expect(screen.queryByLabelText(/Se llamó a/)).toBeNull();
  });

  it("On Call: each therapist ticked at 40%, one can be unticked", () => {
    render(<Harness t2="Jenny" where="on" called={[true, true]} />);
    expect(screen.getAllByText("On Call · 40%")).toHaveLength(2);
    fireEvent.click(screen.getByLabelText("Se llamó a Jenny fuera de horario"));
    expect(JSON.parse(screen.getByTestId("called").textContent || "")).toEqual([true, false]);
    expect(screen.getAllByText("On Call · 40%")).toHaveLength(1);
    expect(screen.getByText("Horario normal (su % de siempre)")).toBeTruthy();
  });

  it("…and Out call 45% when the treatment is outside", () => {
    render(<Harness where="out" called={[true, false]} />);
    expect(screen.getByText("Out Call · 45%")).toBeTruthy();
    // No 2º terapeuta: no second switch.
    expect(screen.queryByLabelText(/Se llamó a Jenny/)).toBeNull();
    // Unticking the only one called = N/A again: the tick goes away.
    fireEvent.click(screen.getByLabelText("Se llamó a Susana fuera de horario"));
    expect(screen.queryByLabelText(/Se llamó a/)).toBeNull();
  });
});

// The "On Call / Out Call" menu: N/A is the usual case and the default.
function MenuHarness({ where = "on", t2 = "" }: { where?: string; t2?: string }) {
  const [v, setV] = useState({ therapist: "Jenny", therapist2: t2, call_type: where, call_place: "", therapist_called: false, therapist2_called: false });
  return (
    <>
      <AccountingFields values={v} onChange={(k, x) => setV((o) => ({ ...o, [k]: x }))} suggestions={EMPTY_SUGGESTIONS}
        idPrefix="m" hideTherapists part="where" missing={[]} offsitePlace="Villa Grace" naWhere={where as any} />
      <output data-testid="v">{JSON.stringify(v)}</output>
    </>
  );
}
const menuState = () => JSON.parse(screen.getByTestId("v").textContent || "{}");

describe("On Call / Out Call menu with N/A", () => {
  it("starts at N/A when nobody was called (a room no longer means On Call)", () => {
    render(<MenuHarness />);
    const sel = screen.getByLabelText(/On Call \/ Out Call/) as HTMLSelectElement;
    expect(sel.value).toBe("na");
    expect([...sel.options].map((o) => o.value)).toEqual(["na", "on", "out"]);
    expect(screen.getByText(/N\/A/, { selector: "strong" })).toBeTruthy();
  });

  it("On Call marks the therapists called; N/A clears it and keeps the place from the room", () => {
    render(<MenuHarness t2="Ana" />);
    const sel = screen.getByLabelText(/On Call \/ Out Call/) as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: "on" } });
    expect(menuState()).toMatchObject({ call_type: "on", therapist_called: true, therapist2_called: true });
    expect(sel.value).toBe("on");
    fireEvent.change(sel, { target: { value: "out" } });
    expect(menuState()).toMatchObject({ call_type: "out", call_place: "Villa Grace", therapist_called: true });
    fireEvent.change(sel, { target: { value: "na" } });
    expect(menuState()).toMatchObject({ call_type: "on", therapist_called: false, therapist2_called: false });
    expect(sel.value).toBe("na");
  });

  it("callChoice reads it from who was called", () => {
    const base = { call_type: "out", therapist2: "", therapist_called: false, therapist2_called: false };
    expect(callChoice(base)).toBe("na");
    expect(callChoice({ ...base, therapist_called: true })).toBe("out");
    expect(callChoice({ ...base, call_type: "on", therapist_called: true })).toBe("on");
    // A leftover tick on a 2º terapeuta who is not there does not count.
    expect(callChoice({ ...base, therapist2_called: true })).toBe("na");
  });
});

import { describe, it, expect } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { AccountingFields, EMPTY_SUGGESTIONS, TherapistTreatments, entryAccountingRows, localPriceAmount, nationalPriceAmount, netOfIva, priceKindAmount, type ExtraTreatment } from "./AccountingFields";

// Precio local: −35% on every Cobrar of the entry; that price still has
// IVA in it, so Contabilidad takes it ÷ 1.13 like any other.

describe("localPriceAmount", () => {
  it("takes 35% off and puts it back", () => {
    expect(localPriceAmount("232", true)).toBe("150.8");
    expect(localPriceAmount("150.8", false)).toBe("232");
    expect(localPriceAmount("173", true)).toBe("112.45");
    expect(localPriceAmount("112.45", false)).toBe("173");
    expect(localPriceAmount("$1,000", true)).toBe("650");
  });
  it("leaves empty or non-amount text alone", () => {
    expect(localPriceAmount("", true)).toBe("");
    expect(localPriceAmount("abc", true)).toBe("abc");
  });
});

function Harness() {
  const [f, setF] = useState({
    therapist: "Thiara", therapist2: "Jenny", treatment_label: "Somato Awareness System 120", charge_amount: "232",
    extra_treatments: [
      { slot: 2, t: 1, treatment: "Cupping", amount: "35" },
      { slot: 5, t: 2, treatment: "Pure Bliss 60 min", amount: "" },
    ] as ExtraTreatment[],
    therapist_called: false, therapist2_called: false, local_price: false, national_price: false,
  });
  return (
    <>
      <TherapistTreatments
        therapist={f.therapist} therapist2={f.therapist2} treatment={f.treatment_label} charge={f.charge_amount}
        extras={f.extra_treatments} onChange={(p) => setF((x) => ({ ...x, ...p }))}
        therapistCalled={f.therapist_called} therapist2Called={f.therapist2_called} callType=""
        localPrice={f.local_price}
        nationalPrice={f.national_price}
        treatmentList="t" therapistList="th" idPrefix="x"
      />
      <output data-testid="state">{JSON.stringify({ c: f.charge_amount, x: f.extra_treatments.map((e) => e.amount), l: f.local_price, n: f.national_price })}</output>
    </>
  );
}
const state = () => JSON.parse(screen.getByTestId("state").textContent || "{}");

describe("Precio local checkbox", () => {
  it("lowers every Cobrar by 35% and restores them when unticked", () => {
    render(<Harness />);
    const box = screen.getByLabelText(/Precio local/);
    fireEvent.click(box);
    expect(state()).toEqual({ c: "150.8", x: ["22.75", ""], l: true, n: false });
    expect(screen.getByDisplayValue("150.8")).toBeTruthy();
    fireEvent.click(box);
    expect(state()).toEqual({ c: "232", x: ["35", ""], l: false, n: false });
  });

  it("the Contabilidad line says how the Costo passes", () => {
    const values = { therapist: "Thiara", therapist2: "", call_type: "", call_place: "", therapist_called: false, therapist2_called: false };
    const { rerender } = render(
      <AccountingFields values={values} onChange={() => {}} suggestions={EMPTY_SUGGESTIONS} idPrefix="n" missing={[]} part="note" />,
    );
    expect(screen.getByText("Se guarda sola en Contabilidad")).toBeTruthy();
    expect(screen.queryByText(/Queda marcada como/)).toBeNull();
    rerender(<AccountingFields values={values} onChange={() => {}} suggestions={EMPTY_SUGGESTIONS} idPrefix="n" missing={[]} part="note" localPrice totals={{ charged: 150.8, cost: netOfIva(150.8) }} />);
    expect(screen.getByText(/Cobrar con IVA/).textContent).toBe("Cobrar con IVA $150.80 → Costo sin IVA $133.45");
    expect(screen.getByText(/Queda marcada como/).textContent).toBe("Queda marcada como Local.");
  });
});

describe("the figures that go to Contabilidad", () => {
  const parse = (s: string) => (s.trim() === "" ? null : Number(s));
  const base = { client: "Ana", therapist: "Susana", therapist2: "", treatment: "Aloe", parse };
  it("adds every treatment, each Costo without IVA to the cent", () => {
    expect(netOfIva(174)).toBe(153.98);
    expect(netOfIva(232)).toBe(205.31);
    expect(entryAccountingRows({ ...base, cost: 65.65, extras: [{ slot: 2, t: 1, treatment: "Facial", amount: "50.7" }] }))
      .toMatchObject({ rows: 2, charged: 116.35, cost: 102.97 });
    expect(entryAccountingRows({ ...base, client: "", cost: 65.65, extras: [] })).toMatchObject({ rows: 0, charged: 0, cost: 0 });
  });
  it("nothing is explained under the checkboxes until one is ticked", () => {
    render(<Harness />);
    expect(screen.queryByText(/Marca solo uno/)).toBeNull();
    fireEvent.click(screen.getByLabelText(/Precio local/));
    expect(screen.getByText(/ya tiene el −35% y sigue con IVA/)).toBeTruthy();
  });
});

describe("Precio Nacional (−25%)", () => {
  it("takes 25% off and puts it back", () => {
    expect(nationalPriceAmount("232", true)).toBe("174");
    expect(nationalPriceAmount("174", false)).toBe("232");
    expect(nationalPriceAmount("173", true)).toBe("129.75");
    expect(nationalPriceAmount("129.75", false)).toBe("173");
    expect(nationalPriceAmount("abc", true)).toBe("abc");
  });
  it("moves straight from local to nacional and back", () => {
    expect(priceKindAmount("150.8", "local", "national")).toBe("174");
    expect(priceKindAmount("174", "national", "local")).toBe("150.8");
    expect(priceKindAmount("232", "normal", "normal")).toBe("232");
  });

  it("only one of the two is ticked; switching recalculates every Cobrar", () => {
    render(<Harness />);
    const local = screen.getByLabelText(/Precio local/) as HTMLInputElement;
    const nat = screen.getByLabelText(/Precio Nacional/) as HTMLInputElement;
    fireEvent.click(nat);
    expect(state()).toEqual({ c: "174", x: ["26.25", ""], l: false, n: true });
    fireEvent.click(local);
    expect(state()).toEqual({ c: "150.8", x: ["22.75", ""], l: true, n: false });
    expect(local.checked).toBe(true);
    expect(nat.checked).toBe(false);
    fireEvent.click(nat);
    expect(state()).toEqual({ c: "174", x: ["26.25", ""], l: false, n: true });
    fireEvent.click(nat);
    expect(state()).toEqual({ c: "232", x: ["35", ""], l: false, n: false });
  });

  it("the Contabilidad line says it passes as Nacional", () => {
    const values = { therapist: "Thiara", therapist2: "", call_type: "", call_place: "", therapist_called: false, therapist2_called: false };
    render(<AccountingFields values={values} onChange={() => {}} suggestions={EMPTY_SUGGESTIONS} idPrefix="n" missing={[]} part="note" nationalPrice />);
    expect(screen.getByText(/Queda marcada como/).textContent).toBe("Queda marcada como Nacional.");
  });
});

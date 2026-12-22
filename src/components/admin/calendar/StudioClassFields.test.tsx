import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { useState } from "react";

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    rpc: () => Promise.resolve({
      data: [
        { kind: "client_type", label: "Private class", default_pct: null },
        { kind: "client_type", label: "DROP IN TURIST", default_pct: null },
        { kind: "client_type", label: "Pago de clase", default_pct: null },
        { kind: "client_type", label: "NO SHOW", default_pct: null },
        { kind: "concierge", label: "RECEPCION HWC", default_pct: 15 },
        { kind: "instructor", label: "Evelina Bolognini", default_pct: null },
      ],
      error: null,
    }),
  },
}));

import { StudioClassFields, type StudioClassForm } from "./StudioClassFields";

const EMPTY: StudioClassForm = {
  client_name: "", client_email: "", client_phone: "", charge_amount: "", yf_client_type: "", yf_class: "", yf_teacher: "",
  yf_pax: "", yf_payment_status: "paid", yf_payment_method: "", yf_teacher_pct: "", yf_concierge: "", yf_concierge_pct: "", yf_taxi: "",
};

function Harness({ onState }: { onState: (f: StudioClassForm) => void }) {
  const [f, setF] = useState(EMPTY);
  return <StudioClassFields values={f} onChange={(p) => setF((o) => { const n = { ...o, ...p }; onState(n); return n; })} />;
}

describe("StudioClassFields (STUDIO HWC / Private Class entry window)", () => {
  it("shows the attendee fields, a Private class default and no pay-row types", async () => {
    render(<Harness onState={() => {}} />);
    const type = screen.getByLabelText("Tipo de cliente") as HTMLSelectElement;
    await waitFor(() => expect(type.options.length).toBe(2));
    expect(type.value).toBe("Private class");
    expect([...type.options].map((o) => o.value)).toEqual(["Private class", "DROP IN TURIST"]);
    for (const l of ["Name", "Email", "Phone", "Price paid", "Clase", "Teacher", "# PAX", "% teacher", "Taxi ($)"]) {
      expect(screen.getByText(l)).toBeTruthy();
    }
  });

  it("a drop-in fills $23 cash; PayPal says it goes to the PayPal column; a commission brings its %", async () => {
    let last = EMPTY;
    render(<Harness onState={(f) => { last = f; }} />);
    const type = screen.getByLabelText("Tipo de cliente") as HTMLSelectElement;
    await waitFor(() => expect(type.options.length).toBe(2));
    fireEvent.change(type, { target: { value: "DROP IN TURIST" } });
    expect(last).toMatchObject({ yf_client_type: "DROP IN TURIST", charge_amount: "23", yf_payment_method: "cash", yf_payment_status: "paid" });
    expect(screen.getByText("Yoga Finance: va a la columna Drop In $")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Payment method"), { target: { value: "paypal" } });
    expect(screen.getByText("Yoga Finance: va a la columna PayPal $")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("ej. RECEPCION HWC"), { target: { value: "recepcion hwc" } });
    expect(last).toMatchObject({ yf_concierge: "recepcion hwc", yf_concierge_pct: "15" });
  });

  it("Precio local / Nacional: one at a time, lowers Price paid and puts it back", async () => {
    let last = EMPTY;
    render(<Harness onState={(f) => { last = f; }} />);
    fireEvent.change(screen.getAllByPlaceholderText("0")[0], { target: { value: "232" } });
    const local = screen.getByLabelText(/Precio local/) as HTMLInputElement;
    const nat = screen.getByLabelText(/Precio Nacional/) as HTMLInputElement;
    expect(screen.getByText(/calculan después del IVA 13%/)).toBeTruthy();
    fireEvent.click(local);
    expect(last).toMatchObject({ charge_amount: "150.8", local_price: true, national_price: false });
    expect(screen.getByText(/calculan después del IVA 13%/)).toBeTruthy();
    expect(screen.getByText(/ya tiene el −35% y sigue con IVA/)).toBeTruthy();
    fireEvent.click(nat);
    expect(last).toMatchObject({ charge_amount: "174", local_price: false, national_price: true });
    expect(local.checked).toBe(false);
    expect(nat.checked).toBe(true);
    fireEvent.click(nat);
    expect(last).toMatchObject({ charge_amount: "232", local_price: false, national_price: false });
  });

  it("a type with its own price takes the discount off; a private class keeps it", async () => {
    let last = EMPTY;
    render(<Harness onState={(f) => { last = f; }} />);
    const type = screen.getByLabelText("Tipo de cliente") as HTMLSelectElement;
    await waitFor(() => expect(type.options.length).toBe(2));
    fireEvent.change(screen.getAllByPlaceholderText("0")[0], { target: { value: "100" } });
    fireEvent.click(screen.getByLabelText(/Precio Nacional/));
    fireEvent.change(type, { target: { value: "Private class" } });
    expect(last).toMatchObject({ charge_amount: "75", national_price: true });
    fireEvent.change(type, { target: { value: "DROP IN TURIST" } });
    expect(last).toMatchObject({ charge_amount: "23", local_price: false, national_price: false });
  });
});

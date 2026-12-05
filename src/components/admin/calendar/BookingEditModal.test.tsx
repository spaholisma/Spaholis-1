import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// The window of a website booking: every part in its own section, and the
// Contabilidad details filled from the booking without an error.

let bookingRow: any = null;
vi.mock("@/integrations/supabase/client", () => {
  const chain = (table: string) => {
    const c: any = {};
    for (const m of ["select", "eq", "or", "order", "limit", "in", "neq", "is", "not", "gte", "lte"]) c[m] = () => c;
    c.maybeSingle = () => Promise.resolve({ data: table === "bookings" ? bookingRow : null, error: null });
    c.then = (res: any, rej: any) =>
      Promise.resolve({ data: table === "rooms" ? [{ id: "r2", name: "Room 2", forbidden_categories: [] }] : [], error: null }).then(res, rej);
    return c;
  };
  return {
    supabase: {
      from: chain,
      auth: { getUser: () => Promise.resolve({ data: { user: null } }) },
      rpc: () => Promise.resolve({ data: { treatment: [], therapist: ["Jenny"], location: [], hotel: [], client: [], service_map: { s1: "Pure Bliss 60 min" } }, error: null }),
    },
  };
});

import { BookingEditModal } from "./BookingEditModal";

const booking = (over: Partial<any> = {}) => ({
  id: "b1", title: null, guest_name: "Norbert", guest_email: "n@example.com", guest_phone: "+506 8888 8888",
  booking_date: "2026-12-04", booking_time: "13:40:00", status: "confirmed", total_price: 113, notes: null,
  service_id: "s1", service_title: "Pure Bliss", service_category: "massage", service_type: "treatment",
  duration_minutes: 60, intake_form: null, card_authorization: null, staff_id: null, room_id: "r2",
  payment_id: null, offsite_location: null, blocks_availability: false, group_id: null, ...over,
});
const services = [{ id: "s1", title: "Pure Bliss", category: "massage", type: "treatment", duration_minutes: 60, price: 113 }];
const row = (over: Partial<any> = {}) => ({
  created_at: "2026-12-01T10:00:00Z", start_time: null, notification_sent_at: null, cancelled_at: null,
  cancellation_fee_percent: null, cancellation_requested_at: null, booked_by: "WhatsApp", confirmed_by: null,
  commission_to: "Recepcion", link_url: null, link_label: null, charge_amount: null, treatment_label: null,
  therapist: "Jenny", therapist2: null, call_type: null, call_place: null, therapist_called: false, therapist2_called: false,
  ...over,
});

beforeEach(() => { bookingRow = row(); });

const open = (b = booking()) =>
  render(<BookingEditModal booking={b as any} open onOpenChange={() => {}} onSaved={() => {}} services={services} />);
/** Opens a closed section by tapping its title. */
const openPart = (title: string) => fireEvent.click(screen.getByRole("button", { name: title }));

describe("Edit Booking (website) window", () => {
  it("shows the booking at the top and each part in its section", async () => {
    open();
    expect(screen.getByText("Website")).toBeTruthy();
    expect(screen.getAllByText("Norbert").length).toBeGreaterThan(0);
    // On the calendar first, then who, what, when, where, and the long parts.
    const order = ["On the calendar", "Client", "Service", "When", "Where", "Detalles de la reserva", "Notes"];
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(order);
    expect(screen.getByText("1 h")).toBeTruthy();
    // The long parts start closed, each with a one-line summary.
    expect(screen.getByRole("button", { name: "On the calendar" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Where" }).getAttribute("aria-expanded")).toBe("false");
    await waitFor(() => expect(screen.getByText("Room 2")).toBeTruthy());
    await waitFor(() => expect(screen.getByText("Jenny · Reservó WhatsApp · Comisiona Recepcion")).toBeTruthy());
    expect(screen.queryByDisplayValue("Jenny")).toBeNull();
    openPart("Detalles de la reserva");
    await waitFor(() => expect(screen.getByDisplayValue("Jenny")).toBeTruthy());
    expect(screen.getByDisplayValue("WhatsApp")).toBeTruthy();
    expect(screen.getByDisplayValue("Recepcion")).toBeTruthy();
  });

  it("in a room: starts at N/A (nobody called); On Call marks Jenny 40%", async () => {
    open();
    openPart("Detalles de la reserva");
    const where = await screen.findByLabelText(/On Call \/ Out Call/) as HTMLSelectElement;
    await waitFor(() => expect(screen.getByDisplayValue("Jenny")).toBeTruthy());
    expect(where.value).toBe("na");
    expect(screen.queryByLabelText("Se llamó a Jenny fuera de horario")).toBeNull();
    expect(screen.getByText(/Vacío = se usa/)).toBeTruthy();
    expect(screen.getByText("Pure Bliss 60 min")).toBeTruthy();
    fireEvent.change(where, { target: { value: "on" } });
    expect(screen.getByText("On Call · 40%")).toBeTruthy();
    expect((screen.getByLabelText("Se llamó a Jenny fuera de horario") as HTMLInputElement).checked).toBe(true);
    // Back to N/A: no longer called.
    fireEvent.change(where, { target: { value: "na" } });
    expect(screen.queryByText("On Call · 40%")).toBeNull();
  });

  it("off-site: N/A keeps the villa as the place; Out Call is 45%", async () => {
    open(booking({ room_id: null, offsite_location: "Villa Grace" }));
    openPart("Where");
    openPart("Detalles de la reserva");
    const where = await screen.findByLabelText(/On Call \/ Out Call/) as HTMLSelectElement;
    await waitFor(() => expect(screen.getAllByDisplayValue("Villa Grace").length).toBe(2));
    expect(where.value).toBe("na");
    fireEvent.change(where, { target: { value: "out" } });
    expect(screen.getByText("Out Call · 45%")).toBeTruthy();
  });

  it("keeps what was saved before", async () => {
    bookingRow = row({ call_type: "out", call_place: "Casa Fantastica", therapist_called: true });
    open();
    openPart("Detalles de la reserva");
    const where = await screen.findByLabelText(/On Call \/ Out Call/) as HTMLSelectElement;
    await waitFor(() => expect(where.value).toBe("out"));
    expect(screen.getByDisplayValue("Casa Fantastica")).toBeTruthy();
    expect(screen.getByText("Out Call · 45%")).toBeTruthy();
  });
});

describe("Edit Booking: every section opens and closes", () => {
  it("closing a section hides its fields and shows its summary instead", async () => {
    open();
    expect(screen.getByDisplayValue("Norbert")).toBeTruthy();
    openPart("Client");
    expect(screen.queryByDisplayValue("Norbert")).toBeNull();
    expect(screen.getByText("Norbert · +506 8888 8888 · n@example.com")).toBeTruthy();
    openPart("Client");
    expect(screen.getByDisplayValue("Norbert")).toBeTruthy();
  });

  it("an empty closed section says so", () => {
    open();
    // Notes is empty and starts closed.
    expect(screen.getAllByText("Vacío — toca para abrir").length).toBeGreaterThan(0);
  });
});

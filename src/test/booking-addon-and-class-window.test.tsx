import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { readFileSync } from "node:fs";

// 1) "Add another treatment": the second person's time must not reuse the room
//    of the first person (the server refused it with "slot just booked").
// 2) Classes pages: a class scheduled later than the first 50 sessions shows.

const calls: any[] = [];
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 20, h + 6, m)); // 20 Dec, spa time h:m
const label = (d: Date) => {
  const h = (d.getUTCHours() + 18) % 24; const m = d.getUTCMinutes();
  return `${h > 12 ? h - 12 : h}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
};
vi.mock("@/hooks/useRoomAvailability", () => ({
  useRoomAvailability: (...args: any[]) => {
    calls.push(args);
    const pending: any[] = args[4] ?? [];
    // Two rooms free at 5:30 and 6:30 PM — minus the rooms this order already holds.
    const all = [at(17, 30), at(18, 30)].flatMap((time) =>
      [{ id: "r1", name: "Room 1" }, { id: "r2", name: "Room 2" }].map((room) => ({ time, label: label(time), room })));
    const free = all.filter((s) => !pending.some((p) => p.room_id === s.room.id && s.time < p.end && new Date(s.time.getTime() + 3600000) > p.start));
    return { data: args[1] ? free : [], isLoading: false };
  },
}));

import { AddOnTreatments, type AddonItem } from "@/components/booking/AddOnTreatments";
import { pickUpcomingSessions } from "@/hooks/useClasses";

const services: any[] = [{ id: "fg", title: "Facial Glow (60min)", type: "treatment", category: "Organic Facials", duration_minutes: 60, price: 89 }];
const primary = { room_id: "r1", secondary_room_id: null, start: at(17, 30), end: at(18, 30) };

function Harness({ onChange }: { onChange: (a: AddonItem[]) => void }) {
  const React = require("react");
  const [addons, setAddons] = React.useState([] as AddonItem[]);
  React.useEffect(() => onChange(addons), [addons]);
  return <AddOnTreatments date={new Date(2026, 11, 20)} services={services} primaryName="Mario" addons={addons} setAddons={setAddons} primary={primary} />;
}

beforeEach(() => { calls.length = 0; });

describe("Add another treatment (same day)", () => {
  it("someone else at the same time gets ANOTHER room, one button per time", () => {
    let last: AddonItem[] = [];
    render(<Harness onChange={(a) => { last = a; }} />);
    fireEvent.click(screen.getByText("Add a treatment"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "fg" } });
    // The first person's room is passed as taken.
    expect(calls.at(-1)[4]).toEqual([primary]);
    fireEvent.click(screen.getByText("For someone else"));
    fireEvent.change(screen.getByPlaceholderText("Guest name"), { target: { value: "Marye" } });
    expect(screen.getAllByRole("button", { name: "5:30 PM" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "5:30 PM" }));
    fireEvent.click(screen.getByText("Add to order"));
    expect(last).toHaveLength(1);
    expect(last[0].recipientName).toBe("Marye");
    expect(last[0].slot!.room.id).toBe("r2");
  });

  it("for me: only times that don't overlap my own treatment", () => {
    render(<Harness onChange={() => {}} />);
    fireEvent.click(screen.getByText("Add a treatment"));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "fg" } });
    expect(screen.queryByRole("button", { name: "5:30 PM" })).toBeNull();
    expect(screen.getByRole("button", { name: "6:30 PM" })).toBeTruthy();
  });

  it("the booking page passes the first person's slot, clears add-ons when it changes, and keeps the first booking if one add-on fails", () => {
    const src = readFileSync("src/pages/Booking.tsx", "utf8").replace(/\r\n/g, "\n");
    expect(src).toContain("primary={primaryInterval}");
    expect(src).toContain("setAddons((a) => (a.length ? [] : a));");
    expect(src).toContain("Your main booking is confirmed, but we couldn't book:");
    expect(src).toContain("setAddons((prev) => prev.filter((a) => !failedIds.has(a.localId)));");
  });
});

describe("Classes pages: sessions shown", () => {
  const now = new Date("2026-12-04T12:00:00Z");
  const day = (n: number) => new Date(now.getTime() + n * 86_400_000).toISOString();
  it("keeps 6 weeks, plus the next date of a class that only starts later", () => {
    const rows = [
      ...Array.from({ length: 60 }, (_, i) => ({ id: `p${i}`, class_id: "power", start_time: day(i + 1) })),
      { id: "y1", class_id: "yoga-later", start_time: day(70) },
      { id: "y2", class_id: "yoga-later", start_time: day(77) },
    ];
    const out = pickUpcomingSessions(rows, now);
    expect(out.filter((r) => r.class_id === "power")).toHaveLength(42);
    expect(out.filter((r) => r.class_id === "yoga-later").map((r) => r.id)).toEqual(["y1"]);
  });

  it("the calendar reads every scheduled week, not only 5", () => {
    const src = readFileSync("src/hooks/useClasses.ts", "utf8");
    expect(src).not.toContain(".limit(50)");
    expect(src).toContain("addDays(weekStart, 371)");
  });
});

describe("Phone schedule strip", () => {
  it("reaches the last scheduled class (min 4 weeks, max ~1 year)", async () => {
    const { agendaLength, AGENDA_DAYS, AGENDA_MAX_DAYS } = await import("@/components/MobileDayAgenda");
    expect(agendaLength("2026-12-04", [])).toBe(AGENDA_DAYS);
    expect(agendaLength("2026-12-04", ["2026-12-10"])).toBe(AGENDA_DAYS);
    expect(agendaLength("2026-12-04", ["2027-01-21", "2026-12-10"])).toBe(49);
    expect(agendaLength("2026-12-04", ["2028-06-01"])).toBe(AGENDA_MAX_DAYS);
  });
});

import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { readFileSync } from "node:fs";
import { format, startOfWeek, addDays } from "date-fns";
import { WeeklyClassCalendar } from "@/components/WeeklyClassCalendar";

// However far ahead someone goes, "Today" brings them back in one tap —
// on the website's Class Schedule and in both Admin calendars.

const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

describe("Class Schedule (website)", () => {
  it("Today appears once you leave this week and brings you back; Previous stops at this week", () => {
    render(<MemoryRouter><WeeklyClassCalendar events={[]} /></MemoryRouter>);
    const monday = startOfWeek(new Date(), { weekStartsOn: 1 });
    const label = (d: Date) => `${format(d, "MMM d")} – ${format(addDays(d, 6), "MMM d, yyyy")}`;
    expect(screen.getByText(label(monday))).toBeTruthy();
    expect((screen.getByRole("button", { name: /^Previous$/ }) as HTMLButtonElement).disabled).toBe(true);
    const next = screen.getByRole("button", { name: /^Next$/ });
    fireEvent.click(next); fireEvent.click(next); fireEvent.click(next);
    expect(screen.getByText(label(addDays(monday, 21)))).toBeTruthy();
    // The week grid's Today (the phone agenda has its own, hidden here at "today").
    fireEvent.click(screen.getAllByRole("button", { name: "Today" })[0]);
    expect(screen.getByText(label(monday))).toBeTruthy();
  });
});

describe("Admin calendars", () => {
  it("Treatments: Today also in Month view", () => {
    const src = read("src/components/admin/AdminInternalCalendars.tsx");
    expect(src).toContain('(viewMode !== "month" ? !isSameDay(currentDate, new Date()) : !isSameMonth(currentDate, new Date())) && (');
  });
  it("Classes: Today stands out once you move away", () => {
    const src = read("src/components/admin/AdminClassCalendarWithAttendees.tsx");
    expect(src).toContain("onClick={() => setCurrentDate(new Date())}");
    expect(src).toContain('"border-spa-sage/50 bg-spa-sage/10 text-spa-sage hover:bg-spa-sage/20"');
  });
});

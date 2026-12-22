import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRoot, type Root } from "react-dom/client";
import { act } from "react";
import { MemoryRouter } from "react-router-dom";
import "@/i18n";

vi.mock("@/components/ClassEligibilityBadge", () => ({ ClassEligibilityBadge: () => null }));
vi.mock("@/lib/classVideos", () => ({ useClassVideo: () => null }));
const { db, upcoming } = vi.hoisted(() => ({
  db: { rows: [] as any[], filters: {} as Record<string, unknown> },
  upcoming: { data: [] as any[] },
}));
vi.mock("@/integrations/supabase/client", () => {
  const q: any = {
    select: () => q,
    eq: (k: string, v: unknown) => { db.filters[k] = v; return q; },
    limit: async () => ({ data: db.rows, error: null }),
  };
  return { supabase: { from: () => q } };
});
vi.mock("@/hooks/useClasses", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useClasses")>()),
  useUpcomingEvents: () => upcoming,
}));

import { groupByEvent } from "@/hooks/useClasses";
import { EventCard } from "@/components/EventCard";
import { FeaturedWorkshop } from "@/components/FeaturedWorkshop";
import EventPromo from "@/components/EventPromo";
import { EVENT_PROMO, eventPromoIsOn, eventPromoWhatsApp } from "@/lib/eventPromo";
import { nameKey, properName, splitNames, teacherResolver } from "@/lib/teacherPortfolioNames";
import { findAboutMember } from "@/components/TeacherPortfolios";

// 2026-12-22: the Classes page repeated weekly events (one card and one banner
// slide per date) and teachers (one card per spelling of the name); the banner
// changed size with each photo; and the Dec 29 event got its promo window.

const root = resolve(__dirname, "../..");
const session = (id: string, classId: string, iso: string, extra: Record<string, unknown> = {}) => ({
  id, class_id: classId, start_time: iso, end_time: iso, spots_remaining: 8, is_cancelled: false, instructor: null,
  classes: {
    id: classId, title: classId, category: "Special Event", price: 55, duration_minutes: 60, instructor: "Evelina",
    description: null, image_url: null, location: null, is_recurring: false, featured_until: "2099-01-01T00:00:00Z",
  },
  ...extra,
}) as any;

let host: HTMLDivElement; let r: Root;
const show = (node: React.ReactNode) => act(async () => { r.render(<MemoryRouter>{node}</MemoryRouter>); });
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement("div"); document.body.appendChild(host); r = createRoot(host);
  db.rows = []; db.filters = {}; upcoming.data = [];
});
afterEach(async () => { await act(async () => r.unmount()); host.remove(); vi.useRealTimers(); window.sessionStorage.clear(); });

describe("an event with several dates", () => {
  const dates = [
    session("s2", "Wellness Sunday", "2098-01-10T13:00:00Z"),
    session("s1", "Wellness Sunday", "2098-01-03T13:00:00Z"),
    session("x", "Cacao", "2098-01-05T23:00:00Z"),
  ];

  it("is one entry, soonest first, with every date inside", () => {
    const g = groupByEvent(dates);
    expect(g.map((e) => e.cls.id)).toEqual(["Wellness Sunday", "Cacao"]);
    expect(g[0].sessions.map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  it("the card books the date that is picked", async () => {
    await show(<EventCard sessions={groupByEvent(dates)[0].sessions} />);
    const rsvp = () => host.querySelector("a[href*='class-booking']")!.getAttribute("href");
    expect(host.querySelectorAll("h3")).toHaveLength(1);
    expect(rsvp()).toBe("/class-booking?class=s1");
    const chips = [...host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")];
    expect(chips).toHaveLength(2);
    await act(async () => chips[1].click());
    expect(rsvp()).toBe("/class-booking?class=s2");
  });

  it("starts on the first date with a free spot; a full date can't be booked", async () => {
    await show(<EventCard sessions={[session("a", "E", "2098-01-03T13:00:00Z", { spots_remaining: 0 }), session("b", "E", "2098-01-10T13:00:00Z")]} />);
    expect(host.querySelector("a[href*='class-booking']")!.getAttribute("href")).toBe("/class-booking?class=b");
    await act(async () => host.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")[0].click());
    expect(host.querySelector("a[href*='class-booking']")).toBeNull();
    expect(host.textContent).toContain("Sold Out");
  });

  it("with a single date there is nothing to pick", async () => {
    await show(<EventCard sessions={[dates[2]]} />);
    expect(host.querySelectorAll("button[aria-pressed]")).toHaveLength(0);
  });

  it("the banner has one slide per class, all in the same cell, so its size stays", async () => {
    upcoming.data = dates;
    await show(<FeaturedWorkshop />);
    expect([...host.querySelectorAll("h2")].map((h) => h.textContent)).toEqual(["Wellness Sunday", "Cacao"]);
    const slides = [...host.querySelectorAll<HTMLElement>("[aria-hidden]")].filter((e) => e.className.includes("[grid-area:1/1]"));
    expect(slides.map((s) => s.getAttribute("aria-hidden"))).toEqual(["false", "true"]);
    // The photo never decides the height.
    for (const img of host.querySelectorAll("img")) expect(img.className).toContain("absolute inset-0");
    expect(host.querySelectorAll("button[aria-label^='Show featured']")).toHaveLength(2);
  });
});

describe("one portfolio per teacher, however her name is typed", () => {
  const who = teacherResolver(["Evelina", "Ashley", "Melanie", "Kerri", "Evelina", "Kataleia"]);

  it("brings the spellings on the schedule back to the person", () => {
    expect(who("evelina")).toEqual(["Evelina"]);
    expect(who("Kerry")).toEqual(["Kerri"]);
    expect(who("Kerri Michie")).toEqual(["Kerri"]);
    expect(who("Melanie Moss")).toEqual(["Melanie"]);
    expect(who("Kerri & Anja")).toEqual(["Kerri"]);
    expect(who("Kerri and Ashley")).toEqual(["Kerri", "Ashley"]);
  });

  it("does not mix different people", () => {
    expect(who("Victoria")).toEqual(["Victoria"]);
    expect(who("Petra & Anja")).toEqual(["Petra & Anja"]);
    expect(who("Eve")).toEqual(["Eve"]);
    expect(teacherResolver(["Ana Mora"])("Ana Solis")).toEqual(["Ana Solis"]);
    expect(who("  ")).toEqual([]);
  });

  it("writes the names properly and finds her About Us card", () => {
    expect(properName("evelina")).toBe("Evelina");
    expect(properName("ana & maría")).toBe("Ana & María");
    expect(properName("McKenna de Luca")).toBe("McKenna de Luca");
    expect(nameKey("Kerry")).toBe(nameKey("KERRI"));
    expect(splitNames("Andy Brand")).toEqual(["Andy Brand"]);
    expect(findAboutMember([{ name: "Kerri" }], "Kerry")?.name).toBe("Kerri");
  });
});

describe("the promo window of the Dec 29 event", () => {
  it("opens Holis' WhatsApp with the message written", () => {
    for (const es of [false, true]) {
      const u = new URL(eventPromoWhatsApp(es));
      expect(u.origin + u.pathname).toBe("https://wa.me/50688146760");
      expect(u.searchParams.get("text")).toContain("Cacao, Breathwork & Gong Bath");
    }
    // The day written in the message is the event's.
    expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/Costa_Rica", weekday: "long", month: "long", day: "numeric", hour: "numeric" })
      .format(new Date(EVENT_PROMO.startsAt))).toBe("Tuesday, December 29 at 5 PM");
    expect(existsSync(resolve(root, `public${EVENT_PROMO.image}`))).toBe(true);
  });

  it("shows only while the event is on the schedule and has not started", async () => {
    expect(await eventPromoIsOn(new Date("2026-12-22T12:00:00Z"))).toBe(false);
    db.rows = [{ id: "s" }];
    expect(await eventPromoIsOn(new Date("2026-12-22T12:00:00Z"))).toBe(true);
    expect(db.filters).toMatchObject({ class_id: EVENT_PROMO.classId, start_time: EVENT_PROMO.startsAt, is_cancelled: false });
    expect(await eventPromoIsOn(new Date(EVENT_PROMO.startsAt))).toBe(false);
  });

  it("opens once per visit, and not on booking pages", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-22T12:00:00Z") });
    db.rows = [{ id: "s" }];
    const mount = async (path: string) => {
      await act(async () => { r.render(<MemoryRouter key={path + Math.random()} initialEntries={[path]}><EventPromo /></MemoryRouter>); });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      return document.querySelector<HTMLAnchorElement>("[role=dialog] a[href^='https://wa.me/']");
    };
    expect(await mount("/book")).toBeNull();
    const button = await mount("/");
    expect(button?.textContent).toContain("Sign up via WhatsApp");
    expect(button?.target).toBe("_blank");
    expect(await mount("/classes")).toBeNull();
  });

  it("is mounted once for the whole site", () => {
    const app = readFileSync(resolve(root, "src/App.tsx"), "utf8");
    expect(app.match(/<EventPromo \/>/g)).toHaveLength(1);
  });
});

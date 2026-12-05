import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { addCatalogChoices, classKey, type CatalogClass, type PrivateChoice } from "@/lib/privateOfferings";

// "Choose your class" on a private class request: every class and event in
// the system, active or not, each once.

const line = (title: string, classId: string | null, teacherName: string | null = null): PrivateChoice => ({
  key: `x:${classId ?? title}`, title, classId, teacherName, teacherPhoto: null, offering: null,
});
const cat = (id: string, title: string, category: string, is_active = true, title_es: string | null = null): CatalogClass =>
  ({ id, title, title_es, category, is_active });

// The system's classes (2026-12-05), as public_class_catalog returns them.
const CATALOG: CatalogClass[] = [
  cat("aer", "Aerial Yoga", "Yoga"),
  cat("aerg", "Aerial Yoga + Floating Gong Bath", "Yoga"),
  cat("anja", "Breathwork with Anja", "Special Event", false),
  cat("cacao", "Cacao Ceremony, Conscious Breathwork & Gong Bath", "Breathwork"),
  cat("cvb", "Cardio Vascular Breathwork", "Studio Classes"),
  cat("chak", "Chakradance", "Special Event"),
  cat("chakp", "Chakradance with Petra Era", "Workshop", false),
  cat("coc", "Cocoon Sound Bath", "Studio Classes"),
  cat("ef", "Energy Flow", "Studio Classes", false),
  cat("gyro", "Gyrokinesis®", "Studio Classes"),
  cat("hatha", "Hatha Yoga", "Studio Classes"),
  cat("jiv", "Jivamukti", "Yoga", false),
  cat("jivc", "Jivamukti Chakra Balancing", "Studio Classes", false),
  cat("kun", "Kundaluna + Gong", "Yoga"),
  cat("pf", "Power Flow Yoga", "Studio Classes"),
  cat("rm", "Restorative Meditation", "Meditation", false),
  cat("scw", "Self Care & Wellness", "Workshops"),
  cat("sf", "Slow Flow Yoga", "Studio Classes"),
  cat("vf", "Vinyasa Flow", "Studio Classes"),
  cat("vy", "Vinyasa Yoga", "Studio Classes"),
  cat("ws", "Wellness Sunday", "Special Event"),
  cat("yin", "Yin Yoga", "Studio Classes", false),
];

// What the list had before (the schedule's classes + Evelina's own).
const BEFORE = [
  line("Aerial Yoga + Floating Gong Bath", "aerg"),
  line("Cacao Ceremony, Conscious Breathwork & Gong Bath", "cacao"),
  line("Cardio Vascular Breathwork", "cvb", "Evelina"),
  line("Cocoon Sound Bath", "coc"),
  line("Gyrokinesis", "gyro", "Evelina"),
  line("Kundaluna + Gong", "kun"),
  line("Power Flow Yoga", "pf"),
  line("Slow Flow Yoga", "sf"),
  line("Vinyasa Yoga", "vy"),
];

describe("Private class list: every class in the system, once", () => {
  const out = addCatalogChoices(BEFORE, CATALOG);
  const titles = out.map((o) => o.title);

  it("adds the active classes not on the schedule, the events and the inactive ones", () => {
    for (const t of ["Aerial Yoga", "Hatha Yoga", "Vinyasa Flow", "Chakradance", "Wellness Sunday", "Self Care & Wellness",
      "Yin Yoga", "Restorative Meditation", "Energy Flow", "Jivamukti", "Jivamukti Chakra Balancing", "Breathwork with Anja"]) {
      expect(titles).toContain(t);
    }
  });

  it("never twice: same class, same name (® ignored), or one class under two names", () => {
    expect(titles.filter((t) => classKey(t) === "gyrokinesis")).toHaveLength(1);
    expect(titles.filter((t) => classKey(t) === "cardio vascular breathwork")).toHaveLength(1);
    expect(titles).not.toContain("Chakradance with Petra Era");
    expect(new Set(out.map((o) => classKey(o.title))).size).toBe(out.length);
    // Evelina's lines keep her name.
    expect(out.find((o) => o.title === "Cardio Vascular Breathwork")?.teacherName).toBe("Evelina");
  });

  it("an added class goes to Holis (no teacher) under its own class id, sorted A→Z", () => {
    const hatha = out.find((o) => o.title === "Hatha Yoga")!;
    expect(hatha).toMatchObject({ classId: "hatha", teacherName: null, offering: null });
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)));
    expect(out).toHaveLength(BEFORE.length + 12);
  });

  it("Spanish names when there are", () => {
    const es = addCatalogChoices([], [cat("y", "Yin Yoga", "Studio Classes", false, "Yoga Yin")], "es");
    expect(es.map((o) => o.title)).toEqual(["Yoga Yin"]);
  });

  it("the database gives names only, to visitors, read-only", () => {
    const sql = readFileSync("supabase/migrations/20261205120000_public_class_catalog.sql", "utf8");
    expect(sql).toMatch(/returns table \(id uuid, title text, title_es text, category text, is_active boolean\)/);
    expect(sql).toContain("security definer");
    expect(sql).toContain("grant execute on function public.public_class_catalog() to anon, authenticated;");
    expect(sql).not.toMatch(/\b(insert|update|delete)\b/i);
  });
});

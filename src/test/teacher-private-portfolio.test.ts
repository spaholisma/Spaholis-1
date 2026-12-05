import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { privateClassIntake, privateRequestPath } from "@/lib/privateClassRequest";
import {
  buildPrivateChoices, findChoice, fromPrice, kindsOffered, maxGroup, offeringPrice, offeringsOf,
  type PrivateOffering,
} from "@/lib/privateOfferings";
import type { PrivateClassOption } from "@/lib/privateClassRequest";

// Private classes belong to the teacher: she lists hers in her Teacher Panel,
// each with her own prices. Her class pages show all of them in a menu, and the
// request page shows her price once her class is chosen.
const root = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8").replace(/\r\n/g, "\n");

const offering = (over: Partial<PrivateOffering> = {}): PrivateOffering => ({
  id: "o1", teacher_id: "t1", teacher_name: "Ashley", teacher_photo: null, class_id: "c1",
  title: "Private Aerial Yoga", description: null, duration_minutes: 60,
  price_one: 90, price_two: 120, price_group: 180, price_extra: 30, ...over,
});

describe("her prices", () => {
  it("one person, two people, a group of up to four, and each extra person", () => {
    const o = offering();
    expect(offeringPrice(o, "oneOnOne", 1)).toBe(90);
    expect(offeringPrice(o, "couples", 2)).toBe(120);
    expect(offeringPrice(o, "group", 4)).toBe(180);
    expect(offeringPrice(o, "group", 6)).toBe(240);
  });

  it("a price left empty is a kind she does not offer; no extra price means groups of four at most", () => {
    const aerial = offering({ price_group: null, price_extra: null });
    expect(kindsOffered(aerial)).toEqual(["oneOnOne", "couples"]);
    expect(offeringPrice(aerial, "group", 4)).toBeNull();
    const small = offering({ price_extra: null });
    expect(maxGroup(small)).toBe(4);
    expect(offeringPrice(small, "group", 5)).toBeNull();
    expect(maxGroup(offering())).toBe(20);
  });

  it("the lowest one reads as “from”", () => {
    expect(fromPrice(offering())).toBe(90);
    expect(fromPrice(offering({ price_one: null }))).toBe(120);
  });

  it("the class page lists all of hers, the one for that class first", () => {
    const all = [
      offering({ id: "a", class_id: "other" }),
      offering({ id: "b", class_id: "c1" }),
      offering({ id: "x", teacher_name: "Petra" }),
    ];
    expect(offeringsOf(all, " ashley ", "c1").map((o) => o.id)).toEqual(["b", "a"]);
  });
});

describe("the request", () => {
  it("the link carries her private class, the kind and the people", () => {
    const q = new URLSearchParams(privateRequestPath({
      kind: "group", kindTitle: "Private Group Class", people: 6, offeringId: "o1", classId: "c1", teacherName: "Ashley",
    }).split("?")[1]);
    expect(q.get("offering")).toBe("o1");
    expect(q.get("private")).toBe("group");
    expect(q.get("people")).toBe("6");
    expect(q.get("teacher")).toBe("Ashley");
  });

  it("keeps which of her classes was picked — and nothing about money", () => {
    const o = offering();
    const pc = privateClassIntake({
      kind: "oneOnOne", kindTitle: "One-on-One", people: 1, preferred: "",
      choice: { offering: o, classId: o.class_id, title: o.title, teacherName: o.teacher_name },
    }).private_class;
    expect(pc).toMatchObject({ offering_id: "o1", class_id: "c1", class_title: "Private Aerial Yoga", teacher_name: "Ashley" });
    expect(JSON.stringify(pc)).not.toMatch(/price/);
  });

  it("the request page shows Holis' price from the start (2026-10: the same whoever teaches)", () => {
    const form = read("src/components/booking/ConsultationForm.tsx");
    expect(form).toMatch(/const studio = privatePricing\(ps\);/);
    expect(form).toMatch(/offeringPrice\(\{ price_one: studio\.onePerson, price_two: studio\.twoPeople, price_group: studio\.upToFour, price_extra: studio\.extraPerson \}, privateKind, people\)/);
    expect(form).toMatch(/Price confirmed by Holis Wellness Center/);
    expect(form).not.toMatch(/Price depends on the class and teacher/);
    const picker = read("src/components/booking/PrivateClassPicker.tsx");
    expect(picker).toMatch(/return buildPrivateChoices\(offerings \?\? \[\], schedule, kind, people\);/);
    expect(picker).toMatch(/const raw = findChoice\(allOptions, preselect\);/);
    // Holis' list: the kinds of class, without the teacher (Evelina keeps hers), at the fixed price.
    expect(picker).toContain("const base = TEACHER_PANEL_ENABLED ? allOptions : holisPrivateChoices(allOptions);");
    expect(picker).toContain("return addCatalogChoices(base, catalog ?? [], language === \"es\" ? \"es\" : \"en\");");
    expect(picker).toMatch(/studioPrice != null \? formatCRCWithUsd\(studioPrice \* USD_RATE\) : null/);
  });
});

describe("while a teacher has not listed her private classes", () => {
  const schedule = (classId: string, teacherName: string | null): PrivateClassOption => ({
    key: `${classId}::${teacherName ?? ""}`, classId, classTitle: `Class ${classId}`, teacherName, teacherPhoto: null,
  });
  const listed = [offering({ id: "o1", teacher_name: "Ashley", class_id: "c1", price_group: null })];
  const sched = [schedule("c1", "Ashley"), schedule("c2", "Evelina"), schedule("c3", null)];

  it("her classes from the schedule still show, with the price to be confirmed", () => {
    const list = buildPrivateChoices(listed, sched, "oneOnOne", 1);
    // In order of class name, as the list always was.
    expect(list.map((c) => c.key)).toEqual(["c:c2::Evelina", "c:c3::", "o:o1"]);
    expect(list.find((c) => c.teacherName === "Evelina")?.offering).toBeNull();
  });

  it("a teacher who listed hers is shown only through them — not for a kind she does not offer", () => {
    const groups = buildPrivateChoices(listed, sched, "group", 4);
    expect(groups.some((c) => c.teacherName === "Ashley")).toBe(false);
    expect(groups.some((c) => c.teacherName === "Evelina")).toBe(true);
  });

  it("a link picks her private class first, else her class on the schedule, never someone else", () => {
    const list = buildPrivateChoices(listed, sched, "oneOnOne", 1);
    expect(findChoice(list, { offeringId: "o1" })?.key).toBe("o:o1");
    expect(findChoice(list, { classId: "c1", teacherName: "ashley" })?.key).toBe("o:o1");
    expect(findChoice(list, { classId: "c2", teacherName: "Evelina" })?.key).toBe("c:c2::Evelina");
    expect(findChoice(list, { classId: "c2", teacherName: "Petra" })).toBeNull();
  });
});

describe("the pages", () => {
  it("the class page shows her private classes in her card", () => {
    const page = read("src/pages/ClassDetail.tsx");
    expect(page).toMatch(/offeringsOf\(allPrivate, teacherName, cls\?\.id\)/);
    expect(page).toMatch(/<TeacherPrivateSection\s+teacherName=\{teacherName\}\s+offerings=\{privateOfferings\}/);
    const section = read("src/components/TeacherPrivateSection.tsx");
    expect(section).toMatch(/aria-label=\{`Private classes with \$\{first\}`\}/);
  });

  it("the Classes page has one entry per teacher, not a button per class", () => {
    const src = read("src/components/TeacherPortfolios.tsx");
    // The card leads to her portfolio; her private classes are asked for there.
    expect(src).toMatch(/<Link to=\{teacherPath\(p\.teacher, "private"\)\}>Private classes<\/Link>/);
    expect(src).not.toMatch(/canBookPrivately/);
    // On her page: all her private classes in the request, the one tapped first.
    const page = read("src/pages/TeacherProfile.tsx");
    expect(page).toMatch(/onPrivate\(\{ teacherName: p\.teacher, offerings: p\.privates, initialOfferingId: offeringId \?\? p\.privates\[0\]\?\.id \}\)/);
    expect(page).toMatch(/onClick=\{\(\) => askPrivate\(o\.id\)\}/);
  });

  it("the Private Sessions page shows Holis' price on every card (the same whoever teaches)", () => {
    const page = read("src/pages/PrivateClasses.tsx");
    expect(page).not.toMatch(/Pricing Guide/);
    expect(page).not.toMatch(/The price depends on the class and teacher you choose/);
    expect(page).toMatch(/\{formatCRCWithUsd\(price\)\}/);
    expect(page).toMatch(/const getPrice = \(participants: number\) => privatePriceUsd\(participants, pricing\) \* USD_RATE;/);
  });
});

describe("the database and the emails", () => {
  const sql = read("supabase/migrations/20260930150000_teacher_private_offerings.sql");
  const fn = read("supabase/functions/send-private-class-request/index.ts");

  it("she manages only her own; guests read only active ones through a function", () => {
    expect(sql).toMatch(/using \(teacher_id = public\.current_teacher_id\(\)\)\s+with check \(teacher_id = public\.current_teacher_id\(\)\)/);
    expect(sql).toMatch(/where o\.active and t\.active/);
    expect(sql).toMatch(/grant execute on function public\.public_private_offerings\(\) to anon, authenticated;/);
    expect(sql).not.toMatch(/grant [^;]* on public\.teacher_private_offerings to anon/);
  });

  it("the price is worked out on the server, and a class needs at least one", () => {
    expect(sql).toMatch(/else o\.price_group \+ \(_people - 4\) \* o\.price_extra/);
    expect(sql).toMatch(/check \(price_one is not null or price_two is not null or price_group is not null\)/);
    // The email prices it as Holis does now: the Admin's prices, Holis' local discount.
    expect(fn).toMatch(/\(sc as any\)\?\.content\?\.privateSessions\?\.pricing/);
    expect(fn).toMatch(/admin\.rpc\("holis_price"/);
    expect(fn).toMatch(/row\("Price"/);
    expect(fn).toMatch(/: "To be confirmed by the Holis team"\)/);
  });
});

describe("Private Sessions page: the bottom button", () => {
  it("“Book a Private Class” opens the private class request, not the treatments booking", () => {
    const page = read("src/pages/PrivateClasses.tsx");
    expect(page).not.toContain('<Link to="/book">{(ps as any).ctaButton}</Link>');
    expect(page).toMatch(/<Link to=\{privateRequestPath\(\{ kind: "oneOnOne", [^}]*people: 1 \}\)\}>\{\(ps as any\)\.ctaButton\}<\/Link>/);
    const q = new URLSearchParams(privateRequestPath({ kind: "oneOnOne", kindTitle: "One-on-One Private Class", people: 1 }).split("?")[1]);
    expect(q.get("service")).toBe("consultation");
    expect(q.get("private")).toBe("oneOnOne");
  });
});

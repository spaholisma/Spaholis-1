import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { PrivateClassOption, PrivateKind } from "@/lib/privateClassRequest";
import { useSiteContent } from "@/hooks/useSiteContent";
import { privatePricing, type PrivatePricing } from "@/lib/otherOfferings";
import { TEACHER_PANEL_ENABLED } from "@/lib/features";

// A teacher's private classes and her own prices (table teacher_private_offerings,
// edited in her Teacher Panel). The website reads them through
// public_private_offerings(); the price of a request is worked out again on the
// server by private_offering_price(), which this mirrors.
//
// Since 2026-10 Holis Wellness Center runs the private classes: every one of
// them is at the studio's prices (Admin → Services → Private Classes), the
// same whoever teaches it. The teacher's own prices stay in the table, unused,
// for when the Teacher Admin Panel is switched back on (src/lib/features.ts).

export interface PrivateOffering {
  id: string;
  teacher_id: string;
  teacher_name: string;
  teacher_photo: string | null;
  class_id: string | null;
  title: string;
  description: string | null;
  duration_minutes: number | null;
  price_one: number | null;
  price_two: number | null;
  price_group: number | null;
  price_extra: number | null;
}

const num = (v: unknown): number | null => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** Her price for a kind and a number of people — null when she does not offer it. */
export function offeringPrice(o: Pick<PrivateOffering, "price_one" | "price_two" | "price_group" | "price_extra">, kind: PrivateKind, people: number): number | null {
  if (kind === "oneOnOne") return num(o.price_one);
  if (kind === "couples") return num(o.price_two);
  const group = num(o.price_group);
  if (group == null || people < 1) return null;
  if (people <= 4) return group;
  const extra = num(o.price_extra);
  return extra == null ? null : group + (people - 4) * extra;
}

/** The kinds she offers, in the order the website lists them. */
export function kindsOffered(o: PrivateOffering): PrivateKind[] {
  return (["oneOnOne", "couples", "group"] as const).filter((k) => offeringPrice(o, k, k === "group" ? 4 : 1) != null);
}

/** The largest group she takes: four when she set no price for extra people. */
export const maxGroup = (o: PrivateOffering) => (num(o.price_extra) == null ? 4 : 20);

/** Her lowest price, for a "from $X". */
export function fromPrice(o: PrivateOffering): number | null {
  const list = [num(o.price_one), num(o.price_two), num(o.price_group)].filter((n): n is number => n != null);
  return list.length ? Math.min(...list) : null;
}

export const sameName = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").trim().replace(/\s+/g, " ").toLowerCase() === (b ?? "").trim().replace(/\s+/g, " ").toLowerCase();

/** A private class at Holis' prices: one person, two, a group up to four, each extra person. */
export function withStudioPrices(o: PrivateOffering, pricing: PrivatePricing): PrivateOffering {
  return {
    ...o,
    price_one: pricing.onePerson, price_two: pricing.twoPeople,
    price_group: pricing.upToFour, price_extra: pricing.extraPerson,
  };
}

/** Every teacher's active private classes — at Holis' prices while Holis runs them. */
export function usePrivateOfferings() {
  const query = useTeacherPrivateOfferings();
  const { data: siteContent } = useSiteContent();
  const pricing = privatePricing((siteContent as any)?.privateSessions);
  const key = `${pricing.onePerson}|${pricing.twoPeople}|${pricing.upToFour}|${pricing.extraPerson}`;
  const data = useMemo(
    () => (TEACHER_PANEL_ENABLED || !query.data ? query.data : query.data.map((o) => withStudioPrices(o, pricing))),
    [query.data, key], // eslint-disable-line react-hooks/exhaustive-deps
  );
  return { ...query, data };
}

/** The private classes with each teacher's own prices, as she set them. */
function useTeacherPrivateOfferings() {
  return useQuery({
    queryKey: ["public-private-offerings"],
    queryFn: async () => {
      const { data, error } = await (supabase as any).rpc("public_private_offerings");
      if (error) throw error;
      return ((data ?? []) as PrivateOffering[]).map((o) => ({
        ...o,
        price_one: num(o.price_one), price_two: num(o.price_two),
        price_group: num(o.price_group), price_extra: num(o.price_extra),
      }));
    },
    // Always asked again when a page opens or the tab comes back, so a class a
    // teacher just added shows without refreshing the site.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
}

/** One teacher's, with the one for this class first when there is one. */
export function offeringsOf(all: PrivateOffering[], teacherName: string, classId?: string | null): PrivateOffering[] {
  const mine = all.filter((o) => sameName(o.teacher_name, teacherName));
  if (!classId) return mine;
  return [...mine.filter((o) => o.class_id === classId), ...mine.filter((o) => o.class_id !== classId)];
}

/**
 * One line of the request form's list: a teacher's own private class at her
 * price — or, while she has not listed hers yet, one of her classes from the
 * schedule, with the price to be confirmed by her.
 */
export interface PrivateChoice {
  key: string;
  title: string;
  classId: string | null;
  teacherName: string | null;
  teacherPhoto: string | null;
  /** Her private class with her prices; null when she has not listed hers yet. */
  offering: PrivateOffering | null;
}

export function buildPrivateChoices(
  offerings: PrivateOffering[],
  scheduleOptions: PrivateClassOption[],
  kind: PrivateKind,
  people: number,
): PrivateChoice[] {
  const priced: PrivateChoice[] = offerings
    .filter((o) => offeringPrice(o, kind, people) != null)
    .map((o) => ({
      key: `o:${o.id}`, title: o.title, classId: o.class_id,
      teacherName: o.teacher_name, teacherPhoto: o.teacher_photo, offering: o,
    }));
  // A teacher who has listed her private classes is offered only through them.
  const listed = new Set(offerings.map((o) => o.teacher_name.trim().replace(/\s+/g, " ").toLowerCase()));
  const fallback: PrivateChoice[] = scheduleOptions
    .filter((s) => !s.teacherName || !listed.has(s.teacherName.trim().replace(/\s+/g, " ").toLowerCase()))
    .map((s) => ({
      key: `c:${s.key}`, title: s.classTitle, classId: s.classId,
      teacherName: s.teacherName, teacherPhoto: s.teacherPhoto, offering: null,
    }));
  return [...priced, ...fallback].sort(
    (a, b) => a.title.localeCompare(b.title) || (a.teacherName ?? "~").localeCompare(b.teacherName ?? "~"),
  );
}

/**
 * While Holis runs the private classes, the list shows the kinds of class, not
 * who teaches them — except these teachers, whose own private classes keep
 * their name (matched by first name, as BEACH_TEACHERS in privateLocation.ts).
 */
export const NAMED_PRIVATE_TEACHERS = ["evelina"];
export const keepsTeacherName = (name: string | null | undefined) => {
  const first = (name ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return !!first && NAMED_PRIVATE_TEACHERS.includes(first);
};

/**
 * One line of Holis' list: a named teacher's line as it is; anyone else's as
 * the class alone, with no teacher (so the request names nobody) — and, for a
 * class on the schedule, not her private class either. A private class with no
 * schedule class (listed by title) keeps its offering, for its title.
 */
export function toHolisChoice(c: PrivateChoice): PrivateChoice {
  if (c.teacherName && keepsTeacherName(c.teacherName)) return c;
  return {
    ...c,
    key: `h:${c.classId ?? ""}:${c.title.trim().toLowerCase()}`,
    teacherName: null, teacherPhoto: null,
    offering: c.classId ? null : c.offering,
  };
}

/** Holis' list: one line per class, the named teachers' classes as their own lines. */
export function holisPrivateChoices(choices: PrivateChoice[]): PrivateChoice[] {
  const out: PrivateChoice[] = [];
  const seen = new Set<string>();
  for (const c of choices.map(toHolisChoice)) {
    const k = `${c.title.trim().replace(/\s+/g, " ").toLowerCase()}|${(c.teacherName ?? "").toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out.sort(
    (a, b) => a.title.localeCompare(b.title) || (a.teacherName ?? "").localeCompare(b.teacherName ?? ""),
  );
}

/** The choice a link asked for: her private class, else her class on the schedule. */
export function findChoice(
  choices: PrivateChoice[],
  pre: { offeringId?: string | null; classId?: string | null; teacherName?: string | null },
): PrivateChoice | null {
  if (pre.offeringId) return choices.find((c) => c.offering?.id === pre.offeringId) ?? null;
  if (!pre.classId || !pre.teacherName) return null;
  const mine = choices.filter((c) => c.classId === pre.classId && sameName(c.teacherName, pre.teacherName));
  return mine.find((c) => c.offering) ?? mine[0] ?? null;
}

/**
 * GYROTONIC® is taught on the studio's tower, not on the class schedule, so a
 * teacher adds it to her private classes by name. Whoever lists it receives
 * the GYROTONIC requests from the Private Sessions page.
 */
export const GYROTONIC_TITLE = "GYROTONIC®";
export const isGyrotonic = (title: string | null | undefined) => /gyrotonic/i.test(title ?? "");

/** The GYROTONIC private classes teachers offer for one person, cheapest first. */
export function gyrotonicOfferings(all: PrivateOffering[]): PrivateOffering[] {
  return all
    .filter((o) => isGyrotonic(o.title) && o.price_one != null)
    .sort((a, b) => Number(a.price_one) - Number(b.price_one) || a.teacher_name.localeCompare(b.teacher_name));
}

/**
 * The private classes a teacher picks by name in her panel because they are
 * not on the class schedule (GYROTONIC®, Couple's & Connection…). The team
 * sets them per teacher (teachers.private_class_choices, Admin → Teachers →
 * Details); she sees only hers. Saved with no class, under that title.
 */
export const cleanChoices = (choices: readonly (string | null | undefined)[] | null | undefined): string[] => {
  const out: string[] = [];
  for (const c of choices ?? []) {
    const t = (c ?? "").trim().replace(/\s+/g, " ");
    if (t && !out.some((o) => sameName(o, t))) out.push(t);
  }
  return out;
};

/** How a choice reads in her list — GYROTONIC® says where it is taught. */
export const choiceLabel = (title: string) => (isGyrotonic(title) ? `${title} (on the tower)` : title);

/** The choice a saved private class is, when it has no schedule class — matched by its title. */
export const choiceOf = (choices: string[], title: string | null | undefined) =>
  choices.find((c) => sameName(c, title)) ?? null;

// ── Every class in the system (Holis' private class list) ───────────────────
// The list offers every class and event the studio has ever had — active or
// not, on the schedule or not — once each (public_class_catalog).

export interface CatalogClass {
  id: string;
  title: string;
  title_es?: string | null;
  category?: string | null;
  is_active?: boolean | null;
}

/** A title for comparing: no ®/™, no " with <teacher>", punctuation, spaces and case ignored. */
export function classKey(title: string | null | undefined): string {
  return (title ?? "")
    .toLowerCase()
    .replace(/[®™]/g, "")
    .replace(/\s+with\s+.+$/, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/**
 * The list plus every class of the catalog it does not have yet. Never twice:
 * a class already on the list (same class, or same name) is skipped, and
 * classes that are one class under two names ("Chakradance" and "Chakradance
 * with Petra Era") give one line — the plain name, the active one first.
 */
export function addCatalogChoices(
  options: PrivateChoice[],
  catalog: CatalogClass[],
  language: "en" | "es" = "en",
): PrivateChoice[] {
  const haveIds = new Set(options.map((o) => o.classId).filter(Boolean) as string[]);
  const haveKeys = new Set(options.map((o) => classKey(o.title)));
  const rank = (c: CatalogClass, k: string) =>
    [classKey(c.title) === k && !/\swith\s/i.test(c.title) ? 0 : 1, c.is_active === false ? 1 : 0, c.title.length];
  const better = (a: number[], b: number[]) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
  const best = new Map<string, CatalogClass>();
  for (const c of catalog) {
    const k = classKey(c.title);
    if (!k || haveIds.has(c.id) || haveKeys.has(k) || (c.title_es && haveKeys.has(classKey(c.title_es)))) continue;
    const cur = best.get(k);
    if (!cur || better(rank(c, k), rank(cur, k)) < 0) best.set(k, c);
  }
  // A class whose other name is already listed (by its id) is not added again.
  for (const o of options) {
    const c = catalog.find((x) => x.id === o.classId);
    if (c) best.delete(classKey(c.title));
  }
  const added: PrivateChoice[] = [...best.values()].map((c) => ({
    key: `k:${c.id}`,
    title: (language === "es" && c.title_es?.trim()) || c.title.trim().replace(/\s+/g, " "),
    classId: c.id,
    teacherName: null,
    teacherPhoto: null,
    offering: null,
  }));
  return [...options, ...added].sort(
    (a, b) => a.title.localeCompare(b.title) || (a.teacherName ?? "").localeCompare(b.teacherName ?? ""),
  );
}

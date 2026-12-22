/**
 * Teacher names, as they are typed by hand on every session.
 *
 * The same person ends up written in several ways ("Evelina" / "evelina",
 * "Kerri" / "Kerry" / "Kerri Michie", "Kerri & Anja"), and each spelling used
 * to become a teacher of its own on the website. These helpers bring them back
 * to one person. They only decide what the website shows: nothing saved on the
 * sessions (nor in the finances) changes.
 */

/** Same letters whatever the capitals, accents or spaces; "Kerry" = "Kerri" = "Kerrie". */
export const nameKey = (name: string): string =>
  name
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().trim().split(/\s+/)
    .map((w) => (w.length > 3 ? w.replace(/(ie|ey|y)$/, "i") : w))
    .join(" ");

/** "evelina" → "Evelina". A name with any capital in it is left as it was typed. */
export function properName(name: string): string {
  const clean = name.trim().replace(/\s+/g, " ");
  if (clean !== clean.toLowerCase()) return clean;
  return clean.replace(/(^|[\s&\-/])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
}

/** "Kerri & Anja" → ["Kerri", "Anja"]. */
export const splitNames = (name: string): string[] =>
  name.split(/\s*[&,/+]\s*|\s+(?:and|y)\s+/i).map((n) => n.trim()).filter(Boolean);

const samePerson = (a: string, b: string): boolean => {
  const [x, y] = [nameKey(a), nameKey(b)];
  if (!x || !y) return false;
  if (x === y) return true;
  // "Kerri" ↔ "Kerri Michie": the first name alone is enough only when one of
  // the two has no surname — two different surnames are two people.
  const [xs, ys] = [x.split(" "), y.split(" ")];
  return xs[0] === ys[0] && (xs.length === 1 || ys.length === 1);
};

/**
 * Whose portfolio a written name belongs to. `known` are the teachers Holis
 * lists (registered ones first, then About Us): their spelling wins. A class
 * given by two people goes to each one who is a known teacher; when none is,
 * the name stays as written, as one card.
 */
export function teacherResolver(known: string[]): (written: string) => string[] {
  const people: string[] = [];
  for (const n of known) {
    const name = properName(n);
    if (name && !people.some((p) => samePerson(p, name))) people.push(name);
  }
  return (written) => {
    const clean = properName(written);
    if (!clean) return [];
    const found = splitNames(clean)
      .map((n) => people.find((p) => nameKey(p) === nameKey(n)) ?? people.find((p) => samePerson(p, n)))
      .filter((n): n is string => !!n);
    return found.length ? [...new Set(found)] : [clean];
  };
}

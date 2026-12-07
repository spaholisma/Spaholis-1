import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { duplicateOrderWarning, ilikeExact, passAlreadyUsedMessage, passOwnerWarning } from "@/lib/passOwnerCheck";

const carrie = { guest_name: "Carrie Sanders", guest_email: "csaund72@example.com", code: "YD0284", name_snapshot: "Monthly Unlimited" };

describe("Using a pass for the wrong person", () => {
  it("asks when the attendee is not the pass owner", () => {
    const w = passOwnerWarning(carrie, { name: "James Johnson", email: "james@example.com" });
    expect(w).toMatch(/es de Carrie Sanders/);
    expect(w).toMatch(/Monthly Unlimited · YD0284/);
    expect(w).toMatch(/James Johnson/);
    // Another email alone is enough.
    expect(passOwnerWarning(carrie, { name: "Carrie Sanders", email: "other@example.com" })).not.toBeNull();
  });

  it("stays quiet for the owner (accents, case and spaces ignored) or with nothing to compare", () => {
    expect(passOwnerWarning(carrie, { name: "  carrie  SANDERS ", email: "CSAUND72@example.com" })).toBeNull();
    expect(passOwnerWarning(carrie, { name: "Carrie Sanders", email: "" })).toBeNull();
    expect(passOwnerWarning({ ...carrie, guest_name: "José Pérez" }, { name: "Jose Perez", email: "" })).toBeNull();
    expect(passOwnerWarning(null, { name: "Anyone", email: "" })).toBeNull();
  });

  it("New Order asks when the email already has a pass in use", () => {
    expect(duplicateOrderWarning([], "a@b.com")).toBeNull();
    const w = duplicateOrderWarning([{ ...carrie, code: "GC5786", guest_name: "James Johnson" }], "james@example.com");
    expect(w).toMatch(/Monthly Unlimited · GC5786 — James Johnson/);
    expect(w).toMatch(/correo de ESA persona/);
  });

  it("says who already used the pass in the class", () => {
    expect(passAlreadyUsedMessage("James Johnson")).toMatch(/para James Johnson/);
    expect(passAlreadyUsedMessage(null)).toBe("Esta membresía ya se usó en esta clase.");
    expect(ilikeExact(" a_b%c@x.com ")).toBe(String.raw`a\_b\%c@x.com`);
  });

  it("is wired into the Classes calendar", () => {
    const cal = readFileSync(resolve(process.cwd(), "src/components/admin/AdminClassCalendarWithAttendees.tsx"), "utf8");
    expect(cal).toMatch(/passOwnerWarning\(owner as PassOwner \| null/);
    expect(cal).toMatch(/duplicateOrderWarning\(/);
    expect(cal).toMatch(/passAlreadyUsedMessage\(/);
  });
});

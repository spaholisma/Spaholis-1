import { describe, expect, it } from "vitest";
import "@/i18n";
import { readFileSync } from "node:fs";
import { useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { isQueposCedula, localApplies, isIdDocumentValid, type IdDocument } from "@/lib/localDiscount";
import { IdDocumentField } from "@/components/payments/IdDocumentField";

// The local discount is for Quepos locals only: a Costa Rican cédula that
// starts with 6 (Puntarenas). Any other cédula is a valid ID at the normal price.

const ced = (number: string): IdDocument => ({ type: "cr_cedula", number });

describe("Local discount — Quepos locals only (cédula starting with 6)", () => {
  it("a cédula starting with 6 gets it, in any way it is typed", () => {
    for (const n of ["6-0234-0567", "6 0234 0567", "602340567", "6-234-567", "06-0234-0567"]) {
      expect(isQueposCedula(ced(n))).toBe(true);
      expect(localApplies(ced(n), 35)).toBe(true);
    }
  });

  it("a cédula from anywhere else is a valid ID but pays the normal price", () => {
    for (const n of ["1-0234-0567", "2-0234-0567", "5-0234-0567", "7-0234-0567"]) {
      expect(isIdDocumentValid(ced(n))).toBe(true);
      expect(isQueposCedula(ced(n))).toBe(false);
      expect(localApplies(ced(n), 35)).toBe(false);
    }
  });

  it("a passport is never local, not even with 9 digits starting with 6", () => {
    expect(localApplies({ type: "other", number: "612345678" }, 35)).toBe(false);
  });

  it("the database has the same rule, and both price functions use it", () => {
    const sql = readFileSync("supabase/migrations/20261218120000_local_discount_quepos.sql", "utf8").replace(/\r\n/g, "\n");
    expect(sql).toContain("select coalesce(left(public.normalize_cr_cedula(_doc), 1) = '6', false)");
    expect(sql.match(/if pct > 0 and public\.is_quepos_local_cedula\(_id_document\) then/g)).toHaveLength(2);
    expect(sql).not.toContain("normalize_cr_cedula(_id_document) is not null");
  });
});

function Field() {
  const [doc, setDoc] = useState<IdDocument>({ type: "cr_cedula", number: "" });
  return <IdDocumentField value={doc} onChange={setDoc} localPct={35} teacherFirst="Evelina" />;
}

describe("The ID field says it plainly", () => {
  it("explains the rule, says 'only for Quepos locals' for another cédula, applies it for a 6", () => {
    render(<Field />);
    expect(screen.getByText(/35% local discount for Quepos locals — cédula starting with 6\./)).toBeTruthy();

    const input = screen.getByPlaceholderText(/Cédula number/);
    fireEvent.change(input, { target: { value: "1-0234-0567" } });
    expect(screen.getByText(/only for Quepos locals \(cédula starting with 6\) — your price stays the same/)).toBeTruthy();
    expect(screen.queryByText(/Local discount applied/)).toBeNull();

    fireEvent.change(input, { target: { value: "6-0234-0567" } });
    expect(screen.getByText(/Local discount applied — 35% off/)).toBeTruthy();
    expect(screen.getByText(/for being a Quepos local \(cédula starting with 6\)\./)).toBeTruthy();
    expect(screen.queryByText(/your price stays the same/)).toBeNull();
  });
});

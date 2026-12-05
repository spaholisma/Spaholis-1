import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { content } from "@/data/content";

const read = (p: string) => readFileSync(p, "utf8").replace(/\r\n/g, "\n");

describe("GYROTONIC® page: how long and how much", () => {
  it("a private session is 70 min and $85 (editable in Content)", () => {
    expect((content as any).gyrotonic.sessionDuration).toBe("70 min");
    expect((content as any).gyrotonic.sessionPrice).toBe("$85");
  });

  it("the hero shows them right before the button, and hides what is left empty", () => {
    const page = read("src/pages/Gyrotonic.tsx");
    expect(page).toContain("{(c.sessionDuration || c.sessionPrice) && (");
    expect(page.indexOf("{c.sessionPrice}")).toBeLessThan(page.indexOf("<Link to={c.bookLink}>{c.bookCta}</Link>"));
  });
});

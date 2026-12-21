import { describe, it, expect } from "vitest";
import { entryWhereLine, STUDIO_WHERE_LABEL } from "@/components/admin/AdminInternalCalendars";

describe("entryWhereLine for classes", () => {
  const rooms = [{ id: "r1", name: "Room 1" }];
  const f = (location: string, offsite_location = "") => ({ location, offsite_location, blocks_availability: false });
  it("no room on a class = Studio HWC; treatments still say Not specified", () => {
    expect(entryWhereLine(f(""), rooms, "offsite", true)).toBe(STUDIO_WHERE_LABEL);
    expect(entryWhereLine(f(""), rooms, "offsite")).toBe("Not specified");
    expect(entryWhereLine(f("offsite", "Saltwater Haven"), rooms, "offsite", true)).toBe("Off-site — Saltwater Haven");
    expect(entryWhereLine(f("r1"), rooms, "offsite", true)).toBe("Room 1");
  });
});

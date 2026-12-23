import { describe, expect, it } from "vitest";
import { formatCalendarDate, todayIsoDate } from "@/lib/regional/date";

describe("todayIsoDate", () => {
  it.each([
    ["Europe/Berlin", "2026-12-23T23:30:00Z", "2026-12-24"],
    ["Europe/Berlin", "2026-07-01T22:30:00Z", "2026-07-02"],
    ["America/New_York", "2026-12-24T01:30:00Z", "2026-12-23"],
    ["Asia/Tokyo", "2026-12-31T15:00:00Z", "2027-01-01"],
  ])("is the calendar day in %s at %s", (timeZone, now, expected) => {
    expect(todayIsoDate(timeZone, new Date(now))).toBe(expected);
  });

  it("does not crash on an unknown time zone", () => {
    expect(todayIsoDate("Not/AZone", new Date("2026-12-23T12:00:00Z"))).toBe("2026-12-23");
  });
});

describe("formatCalendarDate", () => {
  const stored = "2026-12-01T00:00:00.000Z";

  it("shows the stored day in every server or browser time zone", () => {
    const previous = process.env.TZ;
    try {
      for (const timeZone of ["America/Los_Angeles", "Europe/Berlin", "Asia/Tokyo"]) {
        process.env.TZ = timeZone;
        expect(formatCalendarDate(stored, "de")).toBe("1.12.2026");
        expect(formatCalendarDate(new Date(stored), "en")).toBe("12/1/2026");
      }
    } finally {
      if (previous === undefined) delete process.env.TZ;
      else process.env.TZ = previous;
    }
  });

  it("accepts format options", () => {
    expect(formatCalendarDate(stored, "de", { day: "numeric", month: "long", year: "numeric" })).toBe(
      "1. Dezember 2026",
    );
  });
});

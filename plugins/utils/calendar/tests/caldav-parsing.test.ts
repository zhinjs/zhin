import { describe, expect, it } from "vitest";
import { extractHrefs, extractVeventBlocks, parseCalDavEvents } from "../src/caldav.js";
import { buildRedirectUri } from "../src/chat-auth.js";

describe("CalDAV scanning helpers", () => {
  it("extracts hrefs with and without namespace prefixes", () => {
    const xml = [
      '<?xml version="1.0"?>',
      '<d:multistatus xmlns:d="DAV:">',
      "<d:response><d:href> /cal/a.ics </d:href></d:response>",
      "<response><href>/cal/b.ics</href></response>",
      "<D:HREF>/cal/c.ics</D:HREF>",
      "<d:hrefx>ignored</d:hrefx>",
      "</d:multistatus>",
    ].join("\n");
    expect(extractHrefs(xml)).toEqual([
      "/cal/a.ics",
      "/cal/b.ics",
      "/cal/c.ics",
    ]);
  });

  it("extracts VEVENT bodies and ignores an unterminated block", () => {
    const text =
      "BEGIN:VEVENT\nUID:1\nEND:VEVENT\nBEGIN:VEVENT\nUID:2\nEND:VEVENT\nBEGIN:VEVENT\nUID:3";
    expect(extractVeventBlocks(text)).toEqual(["\nUID:1\n", "\nUID:2\n"]);
  });

  it("handles long adversarial input quickly", () => {
    const hostile = "<a:".repeat(50_000) + "BEGIN:VEVENT".repeat(20_000);
    const startedAt = Date.now();
    extractHrefs(hostile);
    extractVeventBlocks(hostile);
    expect(Date.now() - startedAt).toBeLessThan(1000);
  });

  it("trims slashes when building redirect URIs", () => {
    expect(buildRedirectUri("https://x.dev////", "///cb")).toBe(
      "https://x.dev/cb"
    );
    expect(buildRedirectUri("https://x.dev", "cb")).toBe("https://x.dev/cb");
    expect(buildRedirectUri(`https://x.dev${"/".repeat(100_000)}`, "cb")).toBe(
      "https://x.dev/cb"
    );
  });

  it("formats VALUE=DATE all-day events without UTC shift across timezones", () => {
    const xml = [
      "BEGIN:VEVENT",
      "UID:all-day-1",
      "SUMMARY:Holiday",
      "DTSTART;VALUE=DATE:20260106",
      "DTEND;VALUE=DATE:20260107",
      "END:VEVENT",
    ].join("\r\n");

    for (const tz of ["Asia/Shanghai", "America/Los_Angeles", "UTC"]) {
      const events = parseCalDavEvents(xml, tz);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        id: "all-day-1",
        title: "Holiday",
        start: "2026-01-06 00:00",
        end: "2026-01-07 00:00",
        all_day: true,
      });
    }
  });

  it("honors TZID parameters and floating local times using configured timezone", () => {
    const xml = [
      "BEGIN:VEVENT",
      "UID:tzid-1",
      "SUMMARY:NY Call",
      "DTSTART;TZID=America/New_York:20260106T090000",
      "DTEND;TZID=America/New_York:20260106T100000",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:floating-1",
      "SUMMARY:Local Lunch",
      "DTSTART:20260106T120000",
      "DTEND:20260106T130000",
      "END:VEVENT",
    ].join("\r\n");

    const events = parseCalDavEvents(xml, "Asia/Shanghai");
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      id: "tzid-1",
      start: "2026-01-06 22:00",
      end: "2026-01-06 23:00",
      all_day: false,
    });
    expect(events[1]).toMatchObject({
      id: "floating-1",
      start: "2026-01-06 12:00",
      end: "2026-01-06 13:00",
      all_day: false,
    });
  });

  it("skips VEVENTs with invalid DTSTART or DTEND instead of throwing RangeError", () => {
    const xml = [
      "BEGIN:VEVENT",
      "UID:bad-start",
      "SUMMARY:Corrupt Start",
      "DTSTART:not-a-date",
      "DTEND:20260106T100000Z",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:bad-end",
      "SUMMARY:Corrupt End",
      "DTSTART:20260106T090000Z",
      "DTEND:20269999T999999Z",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:good-1",
      "SUMMARY:Valid",
      "DTSTART:20260106T010000Z",
      "DTEND:20260106T020000Z",
      "END:VEVENT",
    ].join("\r\n");

    const events = parseCalDavEvents(xml, "Asia/Shanghai");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: "good-1",
      start: "2026-01-06 09:00",
      end: "2026-01-06 10:00",
      all_day: false,
    });
  });
});

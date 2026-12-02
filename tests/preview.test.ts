import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { previewWorkbook } from "@/lib/preview";

const bytes = (p: string) => new Uint8Array(readFileSync(p));

describe("review step: validate without saving or sending", () => {
  it("reads the original template unchanged: no venue, no extras", () => {
    const p = previewWorkbook(bytes("public/template.xlsx"));
    expect(p.ok).toBe(true);
    expect(p.venue).toBeNull();
    expect(p.venue_issues).toEqual([]);
    expect(p.formats).toEqual({ venue: false, demo: false });
    expect(p.extras).toMatchObject({ venue_name: null, event_start_local: null });
  });

  it("reads the enhanced workbook: venue, extras, preferences and sandbox replies", () => {
    const p = previewWorkbook(bytes("fixtures/enhanced-sample.xlsx"));
    expect(p.ok).toBe(true);
    expect(p.event?.venue_capacity).toBe(12);
    expect(p.guests).toHaveLength(10);
    expect(p.vip_count).toBe(3);
    expect(p.venue?.tables).toHaveLength(2);
    expect(p.venue?.seats).toHaveLength(12);
    expect(p.extras).toMatchObject({ venue_name: "Orchid Hall", event_type: "Client dinner", event_start_local: "10 Dec 2026, 7 PM", timezone: "Asia/Kolkata" });
    expect(p.guests[0]).toMatchObject({ guest_id: "G001", preferred_table_id: "T01", group_label: "Client team" });
    expect(p.demo_reply_count).toBe(11);
    expect(p.demo_replies).toHaveLength(11);
    expect(p.formats).toEqual({ venue: true, demo: true });
  });

  it("a broken mandatory sheet is reported and nothing is read as valid", () => {
    const p = previewWorkbook(new Uint8Array([1, 2, 3, 4]));
    expect(p.ok).toBe(false);
    expect(p.errors.length).toBeGreaterThan(0);
    expect(p.guests).toEqual([]);
    expect(p.venue).toBeNull();
  });
});

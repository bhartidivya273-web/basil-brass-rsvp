import { describe, it, expect } from "vitest";

// WCAG contrast for the design tokens in app/globals.css. Text needs 4.5:1 (large text 3:1).
const lin = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255);
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

const BG = "#fff8f3", WHITE = "#ffffff", SURFACE2 = "#f7eee8", INK = "#39243f";

describe("design tokens meet contrast (text 4.5:1)", () => {
  const pairs: [string, string, string][] = [
    ["ink on ivory", INK, BG],
    ["ink on white", INK, WHITE],
    ["secondary ink on white", "#5a465f", WHITE],
    ["secondary ink on ivory", "#5a465f", BG],
    ["muted ink on white", "#76627b", WHITE],
    ["muted ink on ivory", "#76627b", BG],
    ["muted ink on surface-2", "#76627b", SURFACE2],
    ["iris text on white", "#5d3f8f", WHITE],
    ["iris text on iris-soft", "#5d3f8f", "#f0e8fa"],
    ["link on ivory", "#5d3f8f", BG],
    ["white on midnight (sidebar, buttons)", "#ffffff", INK],
    ["sidebar text on midnight", "#e6d9ea", INK],
    ["sidebar label on midnight", "#cbbad0", INK],
    ["ink on coral (primary button)", INK, "#f47c6c"],
    ["coral text on white", "#b23f30", WHITE],
    ["coral text on coral-soft", "#b23f30", "#fdeae6"],
    ["ok text on ok-soft", "#176b42", "#e2f4ea"],
    ["warn text on warn-soft", "#8f5600", "#fff0d9"],
    ["bad text on bad-soft", "#b3261e", "#fde7e5"],
    ["info text on info-soft", "#2456b8", "#e3ebfb"],
    ["grey text on grey-soft", "#6a5a6e", "#f0e6e0"],
    ["final-report numerals on midnight", "#ffffff", INK],
    ["final-report caption on midnight", "#d9c9ec", INK],
  ];
  for (const [name, fg, bg] of pairs) {
    it(`${name} is at least 4.5:1`, () => expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5));
  }
  it("raw coral is a fill, never body text on white (documented)", () => {
    expect(ratio("#f47c6c", WHITE)).toBeLessThan(4.5);
  });
});

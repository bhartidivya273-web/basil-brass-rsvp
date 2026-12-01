import { describe, it, expect } from "vitest";
import { extractNewText } from "@/lib/replyText";
import { isOptOut } from "@/lib/optOut";
import { DIETARY_VOCAB, normaliseDietary, normaliseRequirement } from "@/lib/dietary";
import { normaliseInterpretation } from "@/lib/interpretation";

describe("extractNewText", () => {
  it("keeps only the new text above a Gmail quote header", () => {
    const body = [
      "Yes, I'll come and bring my wife.",
      "She is vegetarian.",
      "",
      "On Tue, 1 Dec 2026 at 20:11, Basil & Brass Events <x@example.com>",
      "wrote:",
      "> Dear Neha,",
      "> You're invited to Annual Client Dinner",
    ].join("\r\n");
    expect(extractNewText(body)).toBe("Yes, I'll come and bring my wife.\nShe is vegetarian.");
  });

  it("handles a one-line 'On ... wrote:' header and Outlook original-message blocks", () => {
    expect(extractNewText("No, sorry.\nOn Tue, Dec 1 wrote:\n> hi")).toBe("No, sorry.");
    expect(extractNewText("Count me in\n\n-----Original Message-----\nFrom: x")).toBe("Count me in");
    expect(extractNewText("Maybe\n________________________________\nFrom: Basil\nSent: Tuesday")).toBe("Maybe");
    expect(extractNewText("Yes\n\nFrom: Basil & Brass Events <x@y.com>\nSent: Tuesday\nTo: me")).toBe("Yes");
  });

  it("drops '>' quoted lines and the signature", () => {
    expect(extractNewText("> old text\nYes please\n-- \nNeha Joshi\nCEO")).toBe("Yes please");
  });

  it("caps very long replies", () => {
    expect(extractNewText("a".repeat(5000)).length).toBe(2000);
  });
});

describe("isOptOut", () => {
  it.each([
    "Please stop emailing me",
    "unsubscribe",
    "Don't email me again.",
    "do not contact me",
    "Leave me alone!",
    "remove me from this list",
    "I want to opt out",
    "Opt-out",
    "STOP",
    "stop.",
    "No more emails please",
    "take me off your list",
  ])("opt-out: %s", (t) => expect(isOptOut(t)).toBe(true));

  it.each([
    "I'll stop by after work, count me in!",
    "Yes! Can't stop smiling",
    "Maybe, let me check",
    "No, I can't make it",
    "Yes, and please don't email the caterer about my diet, I'll tell them",
  ])("not an opt-out: %s", (t) => expect(isOptOut(t)).toBe(false));
});

describe("dietary vocabulary", () => {
  it("is the fixed list from the spec, in order", () => {
    expect(DIETARY_VOCAB).toEqual([
      "none", "vegetarian", "vegan", "jain", "gluten-free", "dairy-free",
      "nut-allergy", "halal", "no-beef", "no-pork", "eggless", "other",
    ]);
  });

  it.each([
    ["veg", "vegetarian"],
    ["Pure Veg", "vegetarian"],
    ["vegetarian", "vegetarian"],
    ["Vegan", "vegan"],
    ["plant-based", "vegan"],
    ["Jain", "jain"],
    ["Jain food, no onion garlic", "jain"],
    ["gluten free", "gluten-free"],
    ["coeliac", "gluten-free"],
    ["lactose intolerant", "dairy-free"],
    ["no nuts", "nut-allergy"],
    ["peanut allergy", "nut-allergy"],
    ["nut-allergy", "nut-allergy"],
    ["halal", "halal"],
    ["no beef", "no-beef"],
    ["no-pork", "no-pork"],
    ["eggless", "eggless"],
    ["no eggs", "eggless"],
    ["low sodium", "other"],
  ])("%s -> %s", (raw, want) => expect(normaliseRequirement(raw)).toBe(want));

  it.each(["none", "nothing", "no restrictions", "non-veg", "Non vegetarian", "N/A", "anything", ""])(
    "%s means no requirement",
    (raw) => expect(normaliseRequirement(raw)).toBeNull(),
  );

  it("normalises a list: unique, no 'none', and keeps unmapped text as written", () => {
    expect(normaliseDietary(["Veg", "vegetarian", "low sodium", "none"])).toEqual({
      requirements: ["vegetarian", "other"],
      other: ["low sodium"],
    });
  });
});

describe("normaliseInterpretation (Gemini output is never trusted)", () => {
  it("accepts a clean answer and pads plus-one diets to the party size", () => {
    expect(
      normaliseInterpretation({
        intent: "accept",
        plus_ones: 2,
        guest_dietary: ["veg"],
        plus_one_dietary: [{ requirements: ["vegan", "no nuts"] }],
      }),
    ).toEqual({
      intent: "accept",
      plus_ones: 2,
      guest_dietary: ["vegetarian"],
      plus_one_dietary: [["vegan", "nut-allergy"], []],
      other_dietary: [],
    });
  });

  it("drops unknown intents to unclear", () => {
    expect(normaliseInterpretation({ intent: "probably", plus_ones: 0 }).intent).toBe("unclear");
    expect(normaliseInterpretation(null).intent).toBe("unclear");
    expect(normaliseInterpretation("accept").intent).toBe("unclear");
  });

  it.each([
    [-3, 0],
    [1.7, 1],
    ["2", 2],
    ["two", 0],
    [null, 0],
    [1e9, 10000],
  ])("clamps plus_ones %j to %j", (raw, want) => {
    expect(normaliseInterpretation({ intent: "accept", plus_ones: raw }).plus_ones).toBe(want);
  });

  it("zeroes party and diets for anything but accept", () => {
    const r = normaliseInterpretation({ intent: "decline", plus_ones: 3, guest_dietary: ["vegan"] });
    expect(r).toMatchObject({ intent: "decline", plus_ones: 0, guest_dietary: [], plus_one_dietary: [] });
  });

  it("truncates extra plus-one diet entries and keeps 'other' text", () => {
    const r = normaliseInterpretation({
      intent: "accept",
      plus_ones: 1,
      guest_dietary: ["low sodium"],
      plus_one_dietary: [{ requirements: ["jain"] }, { requirements: ["vegan"] }],
    });
    expect(r.plus_one_dietary).toEqual([["jain"]]);
    expect(r.guest_dietary).toEqual(["other"]);
    expect(r.other_dietary).toEqual(["low sodium"]);
  });
});

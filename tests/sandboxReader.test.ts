import { describe, it, expect } from "vitest";
import { readReply } from "@/lib/sandboxReader";

const r = (t: string) => readReply(t).raw;

describe("sandbox reader (stand-in for the AI)", () => {
  it("simple yes, no plus-ones", () => {
    expect(r("Count me in, thanks!")).toMatchObject({ intent: "accept", plus_ones: 0 });
    expect(r("Yes, count me in.")).toMatchObject({ intent: "accept", plus_ones: 0 });
  });

  it("declines", () => {
    expect(r("Sorry, won't be able to make it.").intent).toBe("decline");
    expect(r("Sorry, won't make it.").intent).toBe("decline");
  });

  it("unclear replies are never guessed", () => {
    expect(r("Maybe, I'll see.").intent).toBe("unclear");
    expect(r("Still not sure, sorry.").intent).toBe("unclear");
    expect(r("Yes, with my family.").intent).toBe("unclear"); // number not stated
    expect(readReply("Yes, with my family.").notes.join(" ")).toMatch(/how many/);
  });

  it("counts people from the words used", () => {
    expect(r("Coming with my wife.").plus_ones).toBe(1);
    expect(r("Bringing two colleagues.").plus_ones).toBe(2);
    expect(r("Yes, with my sister and my mother. Two of us are vegetarian.").plus_ones).toBe(2);
    expect(r("Yes! We'll be four of us. One of us has a peanut allergy.").plus_ones).toBe(3);
    expect(r("Yes, bringing my wife.").plus_ones).toBe(1);
    expect(r("Coming with my husband. He's Jain.").plus_ones).toBe(1);
  });

  it("assigns dietary needs seat by seat, not to the whole party", () => {
    const a = r("Yes, I'll attend with my wife. I am vegetarian and she is vegan.");
    expect(a).toMatchObject({ intent: "accept", plus_ones: 1, guest_dietary: ["vegetarian"], plus_one_dietary: [["vegan"]] });
    const b = r("Coming with my husband. He's Jain.");
    expect(b.guest_dietary).toEqual([]);
    expect(b.plus_one_dietary).toEqual([["jain"]]);
    const c = r("Yes, with my sister and my mother. Two of us are vegetarian.");
    expect(c.guest_dietary).toEqual(["vegetarian"]);
    expect(c.plus_one_dietary).toEqual([["vegetarian"], []]);
  });

  it("says so when it cannot tell whose dietary need it is", () => {
    const x = readReply("Yes! We'll be four of us. One of us has a peanut allergy.");
    expect(x.raw.guest_dietary).toEqual(["nut-allergy"]);
    expect(x.notes.join(" ")).toMatch(/did not say who/);
  });

  it("returns highlights that point at real words in the reply", () => {
    const text = "Yes, I'll attend with my wife. I am vegetarian and she is vegan.";
    const h = readReply(text).highlights;
    expect(h.length).toBeGreaterThanOrEqual(3);
    for (const x of h) expect(text.slice(x.start, x.end).length).toBeGreaterThan(0);
    expect(h.map((x) => x.kind)).toEqual(expect.arrayContaining(["attendance", "party", "dietary"]));
  });
});

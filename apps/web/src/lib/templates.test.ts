import { describe, expect, it } from "vitest";
import { fillTemplate, usedVariables, valuesForLead } from "./templates";

describe("fillTemplate", () => {
  it("fills known variables and leaves unknown tokens", () => {
    const r = fillTemplate("Hi {first_name}, about {website} — {unknown}", { first_name: "Ayesha", website: "smilecraft.example" });
    expect(r.text).toBe("Hi Ayesha, about smilecraft.example — {unknown}");
    expect(r.missing).toEqual([]);
  });

  it("uses fallbacks and reports missing values", () => {
    const r = fillTemplate("Hi {first_name}, I noticed {problem}.", {});
    expect(r.text).toBe("Hi there, I noticed a few quick wins.");
    expect(r.missing).toEqual(["first_name", "problem"]);
  });

  it("tidies spaces left by empty fallbacks", () => {
    expect(fillTemplate("Book here: {booking_link} .", {}).text).toBe("Book here:.");
    expect(fillTemplate("Thanks {my_name}!", {}).text).toBe("Thanks!");
  });

  it("tolerates spaces inside braces", () => {
    expect(fillTemplate("{ first_name }", { first_name: "Bilal" }).text).toBe("Bilal");
  });

  it("lists used variables", () => {
    expect(usedVariables("{a_b} {first_name} {first_name}")).toEqual(["a_b", "first_name"]);
  });
});

describe("valuesForLead", () => {
  it("derives sensible values", () => {
    const v = valuesForLead(
      {
        name: "Ayesha Khan",
        company: null,
        websiteDomain: "smilecraft.example",
        problemFound: "Homepage takes 9s to load on mobile; no meta descriptions.",
      },
      { myName: "Ahmad", bookingLink: "https://cal.com/ahmad" },
    );
    expect(v.first_name).toBe("Ayesha");
    expect(v.company).toBe("Ayesha Khan");
    expect(v.problem).toBe("homepage takes 9s to load on mobile");
    expect(v.booking_link).toBe("https://cal.com/ahmad");
  });

  it("keeps acronyms intact when lowercasing the problem", () => {
    expect(valuesForLead({ name: "X", problemFound: "HTTP version doesn't redirect" }, {}).problem).toBe("HTTP version doesn't redirect");
    expect(valuesForLead({ name: "X", problemFound: "SEO title missing" }, {}).problem).toBe("SEO title missing");
  });
});

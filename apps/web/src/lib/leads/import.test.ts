import { describe, expect, it } from "vitest";
import { guessMapping } from "./fields";
import { findDuplicates, mapRow, mergeLead, toCsv, type RowResult } from "./import";
import { normalizePhone, normalizeUrl } from "./normalize";

describe("guessMapping", () => {
  it("maps common header variants", () => {
    const m = guessMapping(["Full Name", "E-mail Address", "Phone Number", "URL", "IG", "Industry", "Budget"], ["budget"]);
    expect(m).toEqual({
      "Full Name": "name",
      "E-mail Address": "email",
      "Phone Number": "phone",
      URL: "website",
      IG: "instagram",
      Industry: "niche",
      Budget: "custom:budget",
    });
  });

  it("never maps two columns to the same field", () => {
    const m = guessMapping(["Email", "E-mail"]);
    expect(m).toEqual({ Email: "email", "E-mail": "" });
  });
});

describe("normalizers", () => {
  it("normalizes Pakistani numbers with the default country", () => {
    expect(normalizePhone("0300 1234567", "PK").value).toBe("+923001234567");
    expect(normalizePhone("+1 (415) 555-0106", "PK").value).toBe("+14155550106");
    expect(normalizePhone("0044 7700 900107", "PK").value).toBe("+447700900107");
    expect(normalizePhone("12", "PK").error).toBeDefined();
  });

  it("adds https and rejects junk URLs", () => {
    expect(normalizeUrl("example.com").value).toBe("https://example.com");
    expect(normalizeUrl("https://www.example.com/").value).toBe("https://www.example.com");
    expect(normalizeUrl("not a url").error).toBeDefined();
    expect(normalizeUrl("localhost").error).toBeDefined();
  });
});

describe("mapRow", () => {
  const mapping = guessMapping(["Name", "Company", "Email", "Phone", "Website", "Instagram", "Country"]);

  it("builds a normalized draft", () => {
    const r = mapRow(
      {
        Name: "  ayesha khan ",
        Company: "SmileCraft",
        Email: "Ayesha@SmileCraft.example ",
        Phone: "0300-1234567",
        Website: "www.smilecraft.example",
        Instagram: "instagram.com/smilecraft",
        Country: "Pakistan",
      },
      mapping,
      1,
    );
    expect(r.errors).toEqual([]);
    expect(r.draft).toMatchObject({
      name: "ayesha khan",
      firstName: "Ayesha",
      email: "ayesha@smilecraft.example",
      phone: "+923001234567",
      website: "https://www.smilecraft.example",
      websiteDomain: "smilecraft.example",
      country: "PK",
      socials: { INSTAGRAM: "https://instagram.com/smilecraft" },
    });
  });

  it("keeps the row but drops invalid fields with a warning", () => {
    const r = mapRow({ Name: "Bob", Email: "bob@", Phone: "", Website: "" }, mapping, 2);
    expect(r.draft?.email).toBeNull();
    expect(r.warnings[0]).toMatch(/Invalid email/);
  });

  it("falls back to company, then email for the name", () => {
    expect(mapRow({ Company: "Acme" }, mapping, 3).draft?.name).toBe("Acme");
    expect(mapRow({ Email: "hello@acme.example" }, mapping, 4).draft?.name).toBe("hello");
  });

  it("rejects rows with nothing identifying", () => {
    const r = mapRow({ Country: "PK" }, mapping, 5);
    expect(r.draft).toBeNull();
    expect(r.errors).toHaveLength(1);
  });

  it("uses the row's own country for phone parsing", () => {
    const r = mapRow({ Name: "Jim", Phone: "(415) 555-0106", Country: "US" }, mapping, 6);
    expect(r.draft?.phone).toBe("+14155550106");
  });
});

describe("findDuplicates", () => {
  const mapping = guessMapping(["Name", "Email", "Phone", "Website"]);
  const rows: RowResult[] = [
    mapRow({ Name: "A", Email: "a@x.example" }, mapping, 1),
    mapRow({ Name: "B", Phone: "03001234567" }, mapping, 2),
    mapRow({ Name: "C", Website: "https://www.c-site.example/about" }, mapping, 3),
    mapRow({ Name: "D", Email: "d@new.example" }, mapping, 4),
    mapRow({ Name: "D again", Email: "D@new.example" }, mapping, 5),
    mapRow({ Name: "FB page", Website: "facebook.com/somebiz" }, mapping, 6),
    mapRow({ Name: "Other FB page", Website: "facebook.com/otherbiz" }, mapping, 7),
  ];
  const existing = [
    { id: "l1", name: "Existing A", email: "a@x.example", phone: null, websiteDomain: null },
    { id: "l2", name: "Existing B", email: null, phone: "+923001234567", websiteDomain: null },
    { id: "l3", name: "Existing C", email: null, phone: null, websiteDomain: "c-site.example" },
  ];
  const dups = findDuplicates(rows, existing);

  it("matches existing leads by email, phone and domain", () => {
    expect(dups.get(1)).toMatchObject({ kind: "existing", leadId: "l1", reasons: ["email"] });
    expect(dups.get(2)).toMatchObject({ kind: "existing", leadId: "l2", reasons: ["phone"] });
    expect(dups.get(3)).toMatchObject({ kind: "existing", leadId: "l3", reasons: ["domain"] });
  });

  it("flags repeats inside the same file", () => {
    expect(dups.has(4)).toBe(false);
    expect(dups.get(5)).toMatchObject({ kind: "in-file", row: 4, reasons: ["email"] });
  });

  it("ignores shared platform domains like facebook.com", () => {
    expect(dups.has(6)).toBe(false);
    expect(dups.has(7)).toBe(false);
  });
});

describe("mergeLead", () => {
  it("fills blanks, keeps existing values and appends notes", () => {
    const existing = {
      name: "Ayesha",
      firstName: "Ayesha",
      company: "SmileCraft",
      email: "a@x.example",
      phone: null,
      website: null,
      websiteDomain: null,
      country: null,
      city: "Lahore",
      niche: null,
      source: null,
      notes: "Met at event",
      problemFound: null,
      customValues: { budget: "500" },
    };
    const draft = mapRow(
      { Name: "Ayesha K", Email: "other@x.example", Phone: "03001234567", City: "Karachi", Notes: "Prefers WhatsApp", Budget: "900", Tier: "A" },
      { Name: "name", Email: "email", Phone: "phone", City: "city", Notes: "notes", Budget: "custom:budget", Tier: "custom:tier" },
      1,
    ).draft!;
    const update = mergeLead(existing, draft);
    expect(update).toEqual({
      phone: "+923001234567",
      notes: "Met at event\n\nPrefers WhatsApp",
      customValues: { budget: "500", tier: "A" },
    });
  });
});

describe("toCsv", () => {
  it("quotes and neutralizes formulas", () => {
    expect(toCsv([["a,b", 'say "hi"', "=SUM(A1)", null]])).toBe('"a,b","say ""hi""",\'=SUM(A1),');
  });

  it("keeps phone numbers and negative numbers as-is", () => {
    expect(toCsv([["+923001234567", "-12.5", "+cmd|' /C calc'!A0"]])).toBe("+923001234567,-12.5,'+cmd|' /C calc'!A0");
  });
});

import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "@/lib/crypto";
import { AUTOMATIONS, settingsFor, webhookPath } from "./definitions";

let stored: { webhookSecretEnc: string | null; automations: Record<string, unknown> } = { webhookSecretEnc: null, automations: {} };
vi.mock("@leadflow/db", () => ({
  prisma: {
    settings: {
      findUnique: async () => stored,
      update: async ({ data }: { data: { automations: Record<string, unknown> } }) => (stored = { ...stored, ...data }),
    },
  },
}));

const { runAutomation, runRequestBody } = await import("./run");
const KEY = Buffer.alloc(32, 7).toString("base64");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("automation definitions", () => {
  it("every finder's defaults pass its own schema", () => {
    for (const a of AUTOMATIONS) expect(a.schema.safeParse(a.defaults).success, a.id).toBe(true);
  });

  it("merges saved values over defaults and drops ones that no longer validate", () => {
    expect(settingsFor("osm", { city: "Dubai" })).toMatchObject({ city: "Dubai", category: "restaurant", radiusKm: 15 });
    expect(settingsFor("osm", { category: "spaceport" })).toMatchObject({ category: "restaurant" });
  });

  it("rejects patterns that don't compile in n8n", () => {
    const hn = AUTOMATIONS.find((a) => a.id === "hn-hiring")!;
    expect(hn.schema.safeParse({ ...hn.defaults, locationRegex: "remote|uk" }).success).toBe(true);
    expect(hn.schema.safeParse({ ...hn.defaults, locationRegex: "(unclosed" }).success).toBe(false);
  });

  it("names the n8n webhook path", () => {
    expect(webhookPath("yc")).toBe("leadflow-run-yc");
  });
});

describe("runAutomation", () => {
  it("sends a body n8n can verify after parsing and re-serialising it", async () => {
    vi.stubEnv("ENCRYPTION_KEY", KEY);
    vi.stubEnv("N8N_URL", "http://n8n.test:5678/");
    stored = { webhookSecretEnc: encryptSecret("whsec", KEY), automations: {} };
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    await runAutomation("u1", "osm", { city: "Karachi", category: "cafe", radiusKm: 10, limit: 20, onlyWithWebsite: false });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("http://n8n.test:5678/webhook/leadflow-run-osm");
    // What workflow 01's "Check LeadFlow signature" node does: JSON.stringify(parsed body) → HMAC.
    const reserialised = JSON.stringify(JSON.parse(String(init.body)));
    const expected = "sha256=" + createHmac("sha256", "whsec").update(reserialised).digest("hex");
    expect((init.headers as Record<string, string>)["X-LeadFlow-Signature"]).toBe(expected);
    expect(JSON.parse(String(init.body))).toMatchObject({ automation: "osm", settings: { city: "Karachi", category: "cafe" } });
    expect(stored.automations.osm).toMatchObject({ settings: { city: "Karachi" } });
  });

  it("explains a missing signing secret, an inactive workflow and invalid settings", async () => {
    vi.stubEnv("ENCRYPTION_KEY", KEY);
    stored = { webhookSecretEnc: null, automations: {} };
    await expect(runAutomation("u1", "yc", AUTOMATIONS[3].defaults)).rejects.toThrow(/signing secret/);

    stored = { webhookSecretEnc: encryptSecret("whsec", KEY), automations: {} };
    vi.stubGlobal("fetch", vi.fn(async () => new Response("not registered", { status: 404 })));
    await expect(runAutomation("u1", "yc", AUTOMATIONS[3].defaults)).rejects.toThrow(/activate workflow 07/);
    await expect(runAutomation("u1", "osm", { city: "" })).rejects.toThrow();
  });

  it("builds compact JSON", () => {
    expect(runRequestBody("osm", { a: 1 })).not.toMatch(/\n| {2}/);
  });
});

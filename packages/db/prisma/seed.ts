/**
 * Seeds an owner account, default pipeline stages, tags, templates and 20 sample leads.
 * Safe to re-run: existing data is left alone.
 *
 * All sample businesses are fictional and use the reserved `.example` TLD so nothing
 * here can accidentally point at a real company.
 */
import path from "node:path";
import { config as loadEnv } from "dotenv";
import bcrypt from "bcryptjs";

loadEnv({ path: path.resolve(import.meta.dirname, "../../../.env"), quiet: true });

const { prisma, DEFAULT_STAGES, DEFAULT_MODELS } = await import("../src/index");
type SocialPlatform = import("../src/index").SocialPlatform;

const email = (process.env.SEED_OWNER_EMAIL ?? "owner@leadflow.local").toLowerCase();
const password = process.env.SEED_OWNER_PASSWORD ?? "change-me-please";
const name = process.env.SEED_OWNER_NAME ?? "Owner";
// The placeholder password is fine on a dev box, never on a server.
if (process.env.NODE_ENV === "production" && (!process.env.SEED_OWNER_PASSWORD || password.startsWith("change-me") || password.length < 12)) {
  throw new Error("Set SEED_OWNER_PASSWORD (12+ characters, not the example value) before seeding in production.");
}

type SampleLead = {
  name: string;
  company: string;
  email?: string;
  phone?: string;
  website?: string;
  country: string;
  city: string;
  niche: string;
  source: string;
  stage: string;
  problem?: string;
  socials?: Partial<Record<SocialPlatform, string>>;
  tags?: string[];
  dealValue?: number;
};

const LEADS: SampleLead[] = [
  { name: "Ayesha Khan", company: "SmileCraft Dental", email: "ayesha@smilecraft-dental.example", phone: "+923001234501", website: "https://smilecraft-dental.example", country: "PK", city: "Lahore", niche: "Dental clinic", source: "Google Maps", stage: "new", socials: { INSTAGRAM: "https://instagram.com/smilecraft.example", FACEBOOK: "https://facebook.com/smilecraft.example" }, tags: ["hot"] },
  { name: "Bilal Ahmed", company: "Ahmed Realty", email: "bilal@ahmedrealty.example", phone: "+923211234502", website: "https://ahmedrealty.example", country: "PK", city: "Karachi", niche: "Real estate", source: "Instagram", stage: "researched", problem: "Homepage takes 9s to load on mobile; no meta descriptions on listing pages.", socials: { INSTAGRAM: "https://instagram.com/ahmedrealty.example" } },
  { name: "Sara Malik", company: "Glow Studio Salon", email: "hello@glowstudio.example", phone: "+923331234503", website: "https://glowstudio.example", country: "PK", city: "Islamabad", niche: "Salon & spa", source: "Instagram", stage: "contacted", problem: "No Google Business schema; booking page not indexed (noindex tag).", socials: { INSTAGRAM: "https://instagram.com/glowstudio.example", TIKTOK: "https://tiktok.com/@glowstudio.example" }, tags: ["local-seo"] },
  { name: "Usman Tariq", company: "FitZone Gym", email: "usman@fitzone.example", phone: "+923451234504", website: "https://fitzone-gym.example", country: "PK", city: "Lahore", niche: "Gym & fitness", source: "Walk-in referral", stage: "replied", problem: "Site is not mobile friendly; tap targets too small.", socials: { FACEBOOK: "https://facebook.com/fitzone.example" }, tags: ["hot"] },
  { name: "Hina Raza", company: "Raza & Co. Law Associates", email: "hina@razalaw.example", phone: "+923001234505", website: "https://razalaw.example", country: "PK", city: "Karachi", niche: "Law firm", source: "LinkedIn", stage: "call_booked", problem: "Practice-area pages have duplicate titles; missing H1 on homepage.", socials: { LINKEDIN: "https://linkedin.com/company/razalaw-example" }, dealValue: 900 },
  { name: "James Carter", company: "Carter Plumbing", email: "james@carterplumbing.example", phone: "+14155550106", website: "https://carterplumbing.example", country: "US", city: "Austin", niche: "Home services", source: "Yelp", stage: "proposal_sent", problem: "No HTTPS redirect; Lighthouse SEO score 58.", socials: { FACEBOOK: "https://facebook.com/carterplumbing.example" }, dealValue: 1500, tags: ["us"] },
  { name: "Emily Watson", company: "Bloom Florist", email: "emily@bloomflorist.example", phone: "+447700900107", website: "https://bloomflorist.example", country: "GB", city: "Manchester", niche: "E-commerce", source: "Instagram", stage: "won", problem: "Product images 2–4 MB each; no alt text.", socials: { INSTAGRAM: "https://instagram.com/bloomflorist.example" }, dealValue: 1200, tags: ["uk"] },
  { name: "Omar Farooq", company: "Spice Route Restaurant", email: "omar@spiceroute.example", phone: "+971501234508", website: "https://spiceroute.example", country: "AE", city: "Dubai", niche: "Restaurant", source: "Google Maps", stage: "lost", problem: "Menu is a PDF only; no local schema.", socials: { INSTAGRAM: "https://instagram.com/spiceroute.example" } },
  { name: "Fatima Noor", company: "Noor Skin Clinic", email: "fatima@noorskin.example", phone: "+923211234509", website: "https://noorskin.example", country: "PK", city: "Faisalabad", niche: "Dermatology clinic", source: "Facebook", stage: "new", socials: { FACEBOOK: "https://facebook.com/noorskin.example", INSTAGRAM: "https://instagram.com/noorskin.example" } },
  { name: "Daniel Lee", company: "Lee Auto Repair", email: "dan@leeauto.example", phone: "+14155550110", website: "https://leeauto.example", country: "US", city: "Denver", niche: "Auto repair", source: "Google Maps", stage: "new", tags: ["us"] },
  { name: "Zainab Hussain", company: "Little Steps Montessori", email: "admin@littlesteps.example", phone: "+923331234511", website: "https://littlesteps.example", country: "PK", city: "Rawalpindi", niche: "Education", source: "Facebook", stage: "researched", problem: "No sitemap.xml; blog posts orphaned (no internal links).", socials: { FACEBOOK: "https://facebook.com/littlesteps.example" } },
  { name: "Ali Hassan", company: "TechFix Mobile Repair", phone: "+923451234512", website: "https://techfix.example", country: "PK", city: "Lahore", niche: "Electronics repair", source: "Walk-in", stage: "new", socials: { INSTAGRAM: "https://instagram.com/techfix.example" } },
  { name: "Sophie Martin", company: "Martin Interiors", email: "sophie@martininteriors.example", website: "https://martininteriors.example", country: "CA", city: "Toronto", niche: "Interior design", source: "LinkedIn", stage: "contacted", problem: "Portfolio gallery has no alt text; LCP 6.2s.", socials: { LINKEDIN: "https://linkedin.com/in/sophiemartin-example", INSTAGRAM: "https://instagram.com/martininteriors.example" } },
  { name: "Kamran Sheikh", company: "Sheikh Travels", email: "kamran@sheikhtravels.example", phone: "+923001234514", website: "https://sheikhtravels.example", country: "PK", city: "Multan", niche: "Travel agency", source: "Google Maps", stage: "contacted", problem: "Umrah package pages missing meta descriptions and Open Graph tags." },
  { name: "Maria Garcia", company: "Casa Bella Bakery", email: "maria@casabella.example", phone: "+34600123415", website: "https://casabella.example", country: "ES", city: "Valencia", niche: "Bakery", source: "Instagram", stage: "new", socials: { INSTAGRAM: "https://instagram.com/casabella.example" } },
  { name: "Imran Qureshi", company: "Qureshi Builders", email: "imran@qureshibuilders.example", phone: "+923211234516", website: "https://qureshibuilders.example", country: "PK", city: "Islamabad", niche: "Construction", source: "LinkedIn", stage: "replied", problem: "Contact form broken on mobile; 14 broken links.", socials: { LINKEDIN: "https://linkedin.com/company/qureshibuilders-example" }, dealValue: 700, tags: ["hot"] },
  { name: "Olivia Brown", company: "Paws & Claws Vet", email: "olivia@pawsclaws.example", phone: "+61400123417", website: "https://pawsclaws.example", country: "AU", city: "Sydney", niche: "Veterinary clinic", source: "Google Maps", stage: "researched", problem: "No HTTPS on booking subdomain; canonical tags missing." },
  { name: "Hamza Iqbal", company: "Iqbal Photography", email: "hamza@iqbalphoto.example", website: "https://iqbalphoto.example", country: "PK", city: "Lahore", niche: "Photography", source: "Instagram", stage: "new", socials: { INSTAGRAM: "https://instagram.com/iqbalphoto.example", YOUTUBE: "https://youtube.com/@iqbalphoto.example" } },
  { name: "Noah Wilson", company: "Wilson Roofing", email: "noah@wilsonroofing.example", phone: "+14155550119", website: "https://wilsonroofing.example", country: "US", city: "Phoenix", niche: "Home services", source: "Yelp", stage: "new", tags: ["us"] },
  { name: "Mehwish Ali", company: "Threads Boutique", email: "mehwish@threadsboutique.example", phone: "+923331234520", website: "https://threadsboutique.example", country: "PK", city: "Karachi", niche: "E-commerce", source: "Instagram", stage: "contacted", problem: "Shopify theme loads 38 scripts; collection pages thin content.", socials: { INSTAGRAM: "https://instagram.com/threadsboutique.example", FACEBOOK: "https://facebook.com/threadsboutique.example" }, tags: ["local-seo"] },
];

const TEMPLATES = [
  {
    name: "Cold email — specific problem",
    kind: "COLD_EMAIL" as const,
    subject: "Quick note about {website}",
    body: "Hi {first_name},\n\nI was looking at {website} and noticed {problem}. That usually costs local businesses like {company} a good chunk of Google traffic.\n\nI recorded a few quick fixes — happy to send them over, no strings attached. Or grab 15 minutes here: {booking_link}\n\nBest,\n{my_name}",
  },
  {
    name: "Follow-up 1 — gentle bump",
    kind: "FOLLOWUP_EMAIL" as const,
    subject: "Re: Quick note about {website}",
    body: "Hi {first_name},\n\nJust bumping this up — the {problem} issue is a quick win and I'd be glad to walk you through it.\n\n{my_name}",
  },
  {
    name: "Breakup email",
    kind: "FOLLOWUP_EMAIL" as const,
    subject: "Should I close your file?",
    body: "Hi {first_name},\n\nI haven't heard back, so I'll assume now isn't the right time. If improving {company}'s Google visibility becomes a priority, just reply and I'll pick it up from here.\n\nAll the best,\n{my_name}",
  },
  {
    name: "Instagram DM — short",
    kind: "DM_INSTAGRAM" as const,
    subject: null,
    body: "Hey {first_name}! Love what you're doing at {company}. Noticed {problem} on your site — mind if I send a 1-min video with a fix?",
  },
];

async function main() {
  const passwordHash = await bcrypt.hash(password, 12);
  const user = await prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, name, passwordHash, role: "OWNER" },
  });

  await prisma.settings.upsert({
    where: { userId: user.id },
    update: {},
    create: {
      userId: user.id,
      myName: name,
      services: "Technical SEO audits, local SEO, website speed optimization, Next.js/WordPress website builds",
      defaultModels: DEFAULT_MODELS,
      preferredNiches: ["Dental clinic", "Real estate", "Law firm", "Home services"],
    },
  });

  for (const [order, s] of DEFAULT_STAGES.entries()) {
    await prisma.pipelineStage.upsert({
      where: { userId_key: { userId: user.id, key: s.key } },
      update: {},
      create: { userId: user.id, order, ...s },
    });
  }
  const stages = await prisma.pipelineStage.findMany({ where: { userId: user.id } });
  const stageId = (key: string) => stages.find((s) => s.key === key)?.id;

  const tagColors: Record<string, string> = { hot: "#ef4444", "local-seo": "#22c55e", us: "#3b82f6", uk: "#8b5cf6" };
  for (const [tagName, color] of Object.entries(tagColors)) {
    await prisma.tag.upsert({
      where: { userId_name: { userId: user.id, name: tagName } },
      update: {},
      create: { userId: user.id, name: tagName, color },
    });
  }
  const tags = await prisma.tag.findMany({ where: { userId: user.id } });

  if ((await prisma.template.count({ where: { userId: user.id } })) === 0) {
    await prisma.template.createMany({ data: TEMPLATES.map((t) => ({ ...t, userId: user.id })) });
  }

  if ((await prisma.lead.count({ where: { userId: user.id } })) > 0) {
    console.log(`Seed: leads already exist for ${email}, skipping sample leads.`);
    return;
  }

  const now = Date.now();
  const day = 86_400_000;
  for (const [i, l] of LEADS.entries()) {
    const contacted = !["new", "researched"].includes(l.stage);
    const lead = await prisma.lead.create({
      data: {
        userId: user.id,
        name: l.name,
        firstName: l.name.split(" ")[0],
        company: l.company,
        email: l.email,
        phone: l.phone,
        website: l.website,
        websiteDomain: l.website ? new URL(l.website).hostname.replace(/^www\./, "") : null,
        country: l.country,
        city: l.city,
        niche: l.niche,
        source: l.source,
        problemFound: l.problem,
        stageId: stageId(l.stage),
        stageOrder: i,
        dealValue: l.dealValue,
        createdAt: new Date(now - (LEADS.length - i) * 2 * day),
        lastContactedAt: contacted ? new Date(now - (i % 5) * day) : null,
        nextFollowUpAt: contacted && !["won", "lost"].includes(l.stage) ? new Date(now + ((i % 4) - 1) * day) : null,
        socials: { create: Object.entries(l.socials ?? {}).map(([platform, url]) => ({ platform: platform as SocialPlatform, url })) },
        tags: { create: (l.tags ?? []).map((t) => ({ tagId: tags.find((x) => x.name === t)!.id })) },
      },
    });

    if (contacted && l.email) {
      await prisma.interaction.create({
        data: {
          leadId: lead.id,
          type: "EMAIL",
          direction: "OUT",
          platform: "gmail",
          subject: `Quick note about ${l.website?.replace("https://", "")}`,
          body: `Hi ${lead.firstName},\n\nI noticed ${l.problem ?? "a few SEO issues"} on your site...`,
          occurredAt: new Date(now - ((i % 5) + 3) * day),
        },
      });
    }
    if (["replied", "call_booked", "proposal_sent", "won"].includes(l.stage)) {
      await prisma.interaction.create({
        data: {
          leadId: lead.id,
          type: "EMAIL",
          direction: "IN",
          platform: "gmail",
          body: "Thanks for reaching out — yes, we've been meaning to fix the website. What would this cost?",
          classification: "INTERESTED",
          occurredAt: new Date(now - ((i % 5) + 1) * day),
        },
      });
    }
    if (l.stage === "won" && l.dealValue) {
      await prisma.deal.create({
        data: { leadId: lead.id, title: "SEO retainer", value: l.dealValue, status: "WON", closedAt: new Date(now - day) },
      });
    }
  }
  console.log(`Seed: created owner ${email} with ${LEADS.length} sample leads.`);
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}

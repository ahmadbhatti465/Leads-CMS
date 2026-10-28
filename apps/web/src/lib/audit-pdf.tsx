import "server-only";
import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";

type Problem = { title: string; detail: string; impact: "high" | "medium" | "low"; fix: string };
type Scores = Partial<Record<"performance" | "seo" | "accessibility" | "best-practices", number | null>>;

export type AuditPdfData = {
  businessName: string;
  url: string;
  date: string;
  preparedBy: string;
  summary: string | null;
  problems: Problem[];
  mobile: Scores | null;
  desktop: Scores | null;
  bookingLink: string | null;
};

const IMPACT_COLOR = { high: "#dc2626", medium: "#d97706", low: "#64748b" };
const scoreColor = (s: number | null | undefined) => (s == null ? "#94a3b8" : s >= 90 ? "#0c9a52" : s >= 50 ? "#d97706" : "#dc2626");

const styles = StyleSheet.create({
  page: { padding: 40, fontSize: 10, fontFamily: "Helvetica", color: "#0f172a", lineHeight: 1.45 },
  h1: { fontSize: 20, fontFamily: "Helvetica-Bold", lineHeight: 1.2, marginBottom: 6 },
  muted: { color: "#64748b" },
  section: { marginTop: 18 },
  h2: { fontSize: 12, fontFamily: "Helvetica-Bold", marginBottom: 8 },
  scoresRow: { flexDirection: "row", gap: 8 },
  scoreBox: { flex: 1, borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 6, padding: 8, alignItems: "center" },
  scoreValue: { fontSize: 18, fontFamily: "Helvetica-Bold", lineHeight: 1.1, marginBottom: 4 },
  problem: { flexDirection: "row", gap: 8, marginBottom: 10 },
  num: { width: 16, fontFamily: "Helvetica-Bold" },
  impact: { fontSize: 8, fontFamily: "Helvetica-Bold", textTransform: "uppercase" },
  footer: { position: "absolute", bottom: 24, left: 40, right: 40, fontSize: 8, color: "#94a3b8", flexDirection: "row", justifyContent: "space-between" },
});

const LABELS: [keyof Scores, string][] = [
  ["performance", "Speed"],
  ["seo", "SEO"],
  ["accessibility", "Accessibility"],
  ["best-practices", "Best practices"],
];

function ScoreRow({ title, scores }: { title: string; scores: Scores }) {
  return (
    <View style={{ marginBottom: 8 }}>
      <Text style={[styles.muted, { marginBottom: 4 }]}>{title}</Text>
      <View style={styles.scoresRow}>
        {LABELS.map(([key, label]) => (
          <View key={key} style={styles.scoreBox}>
            <Text style={[styles.scoreValue, { color: scoreColor(scores[key]) }]}>{scores[key] ?? "–"}</Text>
            <Text style={styles.muted}>{label}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function AuditDocument(d: AuditPdfData) {
  return (
    <Document title={`Website audit – ${d.businessName}`} author={d.preparedBy}>
      <Page size="A4" style={styles.page}>
        <Text style={styles.h1}>Website audit: {d.businessName}</Text>
        <Text style={styles.muted}>
          {d.url} · {d.date}
          {d.preparedBy ? ` · Prepared by ${d.preparedBy}` : ""}
        </Text>

        {d.summary && (
          <View style={styles.section}>
            <Text style={styles.h2}>Summary</Text>
            <Text>{d.summary}</Text>
          </View>
        )}

        {(d.mobile || d.desktop) && (
          <View style={styles.section}>
            <Text style={styles.h2}>Google Lighthouse scores (out of 100)</Text>
            {d.mobile && <ScoreRow title="Mobile" scores={d.mobile} />}
            {d.desktop && <ScoreRow title="Desktop" scores={d.desktop} />}
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.h2}>What to fix, most important first</Text>
          {d.problems.map((p, i) => (
            <View key={i} style={styles.problem} wrap={false}>
              <Text style={styles.num}>{i + 1}.</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: "Helvetica-Bold" }}>
                  {p.title} <Text style={[styles.impact, { color: IMPACT_COLOR[p.impact] }]}> {p.impact} impact</Text>
                </Text>
                <Text>{p.detail}</Text>
                <Text style={styles.muted}>Fix: {p.fix}</Text>
              </View>
            </View>
          ))}
        </View>

        {d.bookingLink && (
          <View style={styles.section}>
            <Text>Want help fixing these? Book a free 15-minute call: {d.bookingLink}</Text>
          </View>
        )}

        <View style={styles.footer} fixed>
          <Text>{d.preparedBy}</Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

/** The built-in PDF fonts only cover Latin-1 (WinAnsi); swap common symbols that would render as garbage. */
function pdfSafe(text: string): string {
  return text.replace(/[→⇒]/g, "->").replace(/[←]/g, "<-").replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/…/g, "...");
}

export function renderAuditPdf(data: AuditPdfData) {
  const safe: AuditPdfData = {
    ...data,
    summary: data.summary && pdfSafe(data.summary),
    problems: data.problems.map((p) => ({ ...p, title: pdfSafe(p.title), detail: pdfSafe(p.detail), fix: pdfSafe(p.fix) })),
  };
  return renderToBuffer(<AuditDocument {...safe} />);
}

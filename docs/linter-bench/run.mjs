// Mutation benchmark for the claim linter. Usage: node docs/linter-bench/run.mjs [--json]
// Each claim is checked alone against all sources. A claim is "accepted" when status === "supported".
import { readFileSync } from "node:fs";
import { analyzeDraft } from "../engine.mjs";

const data = JSON.parse(readFileSync(new URL("./cases.json", import.meta.url), "utf8"));

export function runBenchmark() {
  const rows = data.cases.map((c) => {
    const r = analyzeDraft(c.claim, data.sources).claims[0];
    return { id: c.id, type: c.type, accepted: r.status === "supported", status: r.status, reason: r.reason };
  });
  const types = [...new Set(rows.map((r) => r.type))];
  const byType = Object.fromEntries(types.map((t) => {
    const g = rows.filter((r) => r.type === t);
    const accepted = g.filter((r) => r.accepted).length;
    return [t, { n: g.length, accepted, rejected: g.length - accepted }];
  }));
  const mutants = rows.filter((r) => !["faithful", "paraphrase"].includes(r.type));
  const faithful = rows.filter((r) => r.type === "faithful");
  const para = rows.filter((r) => r.type === "paraphrase");
  return {
    rows, byType,
    mutantCatchRate: mutants.filter((r) => !r.accepted).length / mutants.length,
    faithfulAcceptRate: faithful.filter((r) => r.accepted).length / faithful.length,
    paraphraseAcceptRate: para.filter((r) => r.accepted).length / para.length,
    nMutants: mutants.length, nFaithful: faithful.length, nParaphrase: para.length,
  };
}

if (process.argv[1]?.endsWith("run.mjs")) {
  const res = runBenchmark();
  if (process.argv.includes("--json")) { console.log(JSON.stringify(res, null, 1)); process.exit(0); }
  const pct = (x) => `${Math.round(x * 100)}%`;
  console.log("| Claim type | n | accepted as supported | held for review/rejected |\n|---|--:|--:|--:|");
  for (const [t, v] of Object.entries(res.byType)) console.log(`| ${t} | ${v.n} | ${v.accepted} | ${v.rejected} |`);
  console.log(`\nMutant catch rate: ${pct(res.mutantCatchRate)} (${res.nMutants} mutants)`);
  console.log(`Faithful accept rate: ${pct(res.faithfulAcceptRate)} (${res.nFaithful}); paraphrase accept rate: ${pct(res.paraphraseAcceptRate)} (${res.nParaphrase})`);
  const missed = res.rows.filter((r) => !["faithful", "paraphrase"].includes(r.type) && r.accepted);
  if (missed.length) console.log("\nMissed mutants: " + missed.map((r) => r.id).join(", "));
  const wrongHold = res.rows.filter((r) => ["faithful", "paraphrase"].includes(r.type) && !r.accepted);
  if (wrongHold.length) console.log("Wrongly held: " + wrongHold.map((r) => `${r.id}(${r.status})`).join(", "));
}

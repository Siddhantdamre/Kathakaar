const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by", "for",
  "from", "had", "has", "have", "he", "her", "his", "in", "is", "it", "its", "of",
  "on", "or", "she", "that", "the", "their", "them", "they", "this", "those", "to",
  "was", "were", "which", "who", "with",
]);

function stem(word) {
  if (word.length > 5 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 5 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ed")) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith("es")) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

export function terms(text) {
  return [...String(text ?? "").toLowerCase().matchAll(/[a-z0-9]+/g)]
    .map((match) => match[0])
    .filter((word) => word.length > 1 && !STOP_WORDS.has(word))
    .map(stem);
}

function unique(values) {
  return [...new Set(values)];
}

function splitSentences(text) {
  return String(text ?? "")
    .trim()
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

export function splitClaims(text) {
  return splitSentences(text)
    .flatMap((sentence) => sentence.split(/\s*;\s*/))
    .map((claim) => claim.trim())
    .filter((claim) => claim.length >= 8);
}

function normalizedNumbers(text) {
  return [...String(text ?? "").matchAll(/\b(?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\b/g)]
    .map((match) => match[0].replaceAll(",", ""));
}

function years(text) {
  return [...String(text ?? "").matchAll(/\b(?:1[0-9]{3}|20[0-9]{2}|2100)\b/g)]
    .map((match) => match[0]);
}

function capitalizedEntities(text) {
  const matches = [...String(text ?? "").matchAll(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3}\b/g)]
    .map((match) => match[0])
    .filter((entity) => !["The", "This", "That", "It", "A", "An"].includes(entity));
  return unique(matches);
}

function bigrams(tokens) {
  const values = [];
  for (let index = 0; index < tokens.length - 1; index += 1) {
    values.push(`${tokens[index]} ${tokens[index + 1]}`);
  }
  return new Set(values);
}

function evidenceScore(claim, evidence) {
  const claimTerms = unique(terms(claim));
  const evidenceTerms = unique(terms(evidence));
  if (claimTerms.length === 0 || evidenceTerms.length === 0) {
    return { score: 0, coverage: 0, phraseScore: 0 };
  }
  const evidenceSet = new Set(evidenceTerms);
  const overlap = claimTerms.filter((term) => evidenceSet.has(term));
  const coverage = overlap.length / claimTerms.length;
  const claimBigrams = bigrams(terms(claim));
  const evidenceBigrams = bigrams(terms(evidence));
  const phraseMatches = [...claimBigrams].filter((value) => evidenceBigrams.has(value)).length;
  const phraseScore = claimBigrams.size ? phraseMatches / claimBigrams.size : 0;
  return {
    score: Math.min(1, (coverage * 0.82) + (phraseScore * 0.18)),
    coverage,
    phraseScore,
  };
}

const WORD_NUMBERS = {
  two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40,
  fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15,
  sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19, twentieth: 20,
  thirtieth: 30, fortieth: 40, fiftieth: 50,
};
const TENS = new Set([20, 30, 40, 50, 60, 70, 80, 90]);
// "one", "first" and "second" are left out of WORD_NUMBERS on purpose (mostly not
// quantities) but are still valid second halves of a compound such as "twenty-first".
const COMPOUND_UNITS = {
  first: 1, second: 2, one: 1,
  ...Object.fromEntries(Object.entries(WORD_NUMBERS).filter(([, value]) => value < 10)),
};

// Numbers spelled as words ("nineteenth", "twenty-first") as digit strings, so they are
// compared with the same rule as digits.
function wordNumbers(text) {
  const words = String(text ?? "").toLowerCase().match(/[a-z]+/g) ?? [];
  const out = [];
  for (let index = 0; index < words.length; index += 1) {
    const value = WORD_NUMBERS[words[index]];
    if (value === undefined) continue;
    const unit = COMPOUND_UNITS[words[index + 1]];
    if (TENS.has(value) && unit !== undefined) {
      out.push(String(value + unit));
      index += 1;
    } else {
      out.push(String(value));
    }
  }
  return out;
}

// An odd number of negations means the sentence is negated.
function isNegated(text) {
  const matches = String(text ?? "").toLowerCase()
    .match(/\b(?:not|never|no|without|neither|nor|cannot|none)\b|n't\b/g);
  return (matches?.length ?? 0) % 2 === 1;
}

const QUANTIFIERS = [
  ["MAX", /\b(?:no more than|at most|up to)\b/g],
  ["MIN", /\b(?:no fewer than|no less than|at least)\b/g],
  ["GT", /\b(?:more than|greater than|over|exceeding|above)\b/g],
  ["LT", /\b(?:fewer than|less than|under|below)\b/g],
  ["EXACT", /\b(?:exactly|precisely)\b/g],
];

// Direction of any quantity phrase. "about/approximately" is ignored: hedging is not a claim.
function quantifierClasses(text) {
  let rest = String(text ?? "").toLowerCase();
  const found = new Set();
  for (const [name, pattern] of QUANTIFIERS) {
    if (pattern.test(rest)) found.add(name);
    pattern.lastIndex = 0;
    rest = rest.replace(pattern, " ");
  }
  return found;
}

function quantifierMismatch(claim, evidence) {
  const claimSet = quantifierClasses(claim);
  const evidenceSet = quantifierClasses(evidence);
  return [...claimSet].some((name) => !evidenceSet.has(name))
    || [...evidenceSet].some((name) => !claimSet.has(name));
}

function mismatchDetails(claim, evidence) {
  const claimNumbers = unique([...normalizedNumbers(claim), ...wordNumbers(claim)]);
  const evidenceNumbers = new Set([...normalizedNumbers(evidence), ...wordNumbers(evidence)]);
  const unsupportedNumbers = claimNumbers.filter((value) => !evidenceNumbers.has(value));

  const claimYears = unique(years(claim));
  const evidenceYears = new Set(years(evidence));
  const unsupportedYears = claimYears.filter((value) => !evidenceYears.has(value));

  const claimEntities = capitalizedEntities(claim);
  const evidenceLower = evidence.toLowerCase();
  const opener = claim.trim().split(/\s+/)[0]?.replace(/[^A-Za-z]/g, "");
  const unsupportedEntities = claimEntities.filter(
    (entity) => !evidenceLower.includes(entity.toLowerCase()) && entity !== opener,
  );

  return {
    unsupportedNumbers: unique([...unsupportedNumbers, ...unsupportedYears]),
    unsupportedEntities,
    negationDiffers: isNegated(claim) !== isNegated(evidence),
    quantifierDiffers: quantifierMismatch(claim, evidence),
  };
}

function candidateSpans(sources) {
  return sources.flatMap((source, sourceIndex) => splitSentences(source.text).map((span) => ({
    sourceIndex,
    sourceTitle: source.title || `Source ${sourceIndex + 1}`,
    sourceUrl: source.url || "",
    span,
  })));
}

function unsupportedTerms(claim, evidence) {
  const evidenceSet = new Set(terms(evidence));
  return unique(terms(claim)).filter((term) => !evidenceSet.has(term));
}

function analyzeClaim(claim, spans, thresholds) {
  const ranked = spans
    .map((candidate) => ({ ...candidate, ...evidenceScore(claim, candidate.span) }))
    .sort((left, right) => right.score - left.score);
  const best = ranked[0] ?? {
    sourceIndex: null,
    sourceTitle: "",
    sourceUrl: "",
    span: "",
    score: 0,
    coverage: 0,
    phraseScore: 0,
  };
  const mismatches = mismatchDetails(claim, best.span);
  const hasHardMismatch = mismatches.unsupportedNumbers.length > 0
    || mismatches.negationDiffers || mismatches.quantifierDiffers;
  const hasEntityMismatch = mismatches.unsupportedEntities.length > 0;

  let status = "unsupported";
  if (!hasHardMismatch && !hasEntityMismatch && best.score >= thresholds.supported) {
    status = "supported";
  } else if (best.score >= thresholds.review) {
    status = "review";
  }

  const reasons = [];
  if (best.score < thresholds.review) reasons.push("Low lexical support");
  if (best.score >= thresholds.review && best.score < thresholds.supported) {
    reasons.push("Partial support; reviewer confirmation needed");
  }
  if (mismatches.unsupportedNumbers.length) {
    reasons.push(`Number/date not found in evidence: ${mismatches.unsupportedNumbers.join(", ")}`);
  }
  if (hasEntityMismatch) {
    reasons.push(`Named entity not found in evidence: ${mismatches.unsupportedEntities.join(", ")}`);
  }
  if (mismatches.negationDiffers) reasons.push("Negation differs from the evidence");
  if (mismatches.quantifierDiffers) {
    reasons.push("Quantity wording (more/fewer/at least/exactly) differs from the evidence");
  }
  if (status === "supported") reasons.push("Best evidence clears the support threshold");

  return {
    claim,
    status,
    score: Number(best.score.toFixed(3)),
    coverage: Number(best.coverage.toFixed(3)),
    evidence: best.span,
    sourceIndex: best.sourceIndex,
    sourceTitle: best.sourceTitle,
    sourceUrl: best.sourceUrl,
    unsupportedTerms: unsupportedTerms(claim, best.span),
    unsupportedNumbers: mismatches.unsupportedNumbers,
    unsupportedEntities: mismatches.unsupportedEntities,
    reason: reasons.join(". "),
  };
}

export function analyzeDraft(draft, sources, options = {}) {
  const cleanSources = sources
    .map((source) => ({
      title: String(source.title ?? "").trim(),
      url: String(source.url ?? "").trim(),
      text: String(source.text ?? "").trim(),
    }))
    .filter((source) => source.text.length >= 20);
  const claims = splitClaims(draft);
  if (claims.length === 0) throw new Error("Add at least one complete claim to the draft.");
  if (cleanSources.length === 0) throw new Error("Add at least one source with enough text to verify.");

  const thresholds = {
    supported: Number(options.supportedThreshold ?? 0.68),
    review: Number(options.reviewThreshold ?? 0.42),
  };
  const spans = candidateSpans(cleanSources);
  const results = claims.map((claim) => analyzeClaim(claim, spans, thresholds));
  const supportedCount = results.filter((result) => result.status === "supported").length;
  const reviewCount = results.filter((result) => result.status === "review").length;
  const unsupportedCount = results.filter((result) => result.status === "unsupported").length;
  const groundingScore = supportedCount / results.length;
  const averageSupport = results.reduce((sum, result) => sum + result.score, 0) / results.length;

  return {
    generatedAt: new Date().toISOString(),
    sourceCount: cleanSources.length,
    claimCount: results.length,
    supportedCount,
    reviewCount,
    unsupportedCount,
    groundingScore: Number(groundingScore.toFixed(3)),
    averageSupport: Number(averageSupport.toFixed(3)),
    publishGate: unsupportedCount === 0 && reviewCount === 0 ? "pass" : "hold",
    thresholds,
    claims: results,
  };
}

export function summarizeAnalysis(analysis) {
  return [
    `Claims: ${analysis.claimCount}`,
    `Supported: ${analysis.supportedCount}`,
    `Review: ${analysis.reviewCount}`,
    `Unsupported: ${analysis.unsupportedCount}`,
    `Grounding score: ${Math.round(analysis.groundingScore * 100)}%`,
    `Publish gate: ${analysis.publishGate.toUpperCase()}`,
  ].join("\n");
}

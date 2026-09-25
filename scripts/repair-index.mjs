#!/usr/bin/env node
/**
 * Re-run quality heuristics on data/standards.json (no PDF re-extract).
 * Full multi-source repair (wiki/PDF) is maintained as Python one-shot in PLAN;
 * this script re-flags truncated_suspect + strips 탐구/해설 noise.
 *
 * Usage: node scripts/repair-index.mjs
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomicSync } from "./lib/write-file-atomic.mjs";

const DATA = join(process.cwd(), "data", "standards.json");
const SOURCE_AUDIT = join(process.cwd(), "data", "high-professional-source-audit.json");

function isComplete(text) {
  const t = (text || "").trim();
  if (t.length < 8) return false;
  if (/(다|요|음|함|임|됨)\s*\.?\s*$/.test(t)) return true;
  if (/(수 있다|할 수 있다|한다|된다|보인다)\s*\.?\s*$/.test(t)) return true;
  if (/(의|을|를|이|가|은|는|와|과|로|으로|한|할|하는|하며|하고|하여|설|여)\s*$/.test(t))
    return false;
  if (/(그|이|저|및|등|또|또한|또는)\s*$/.test(t)) return false;
  return t.length >= 40 && /[다요]\s*\.?\s*$/.test(t);
}

function stripNoise(t) {
  let s = t || "";
  s = s.split(
    /(?:<탐구\s*활동>|탐구\s*활동|\(가\)\s*성취기준\s*해설|성취기준\s*해설|성취기준\s*적용\s*시)/,
  )[0];
  s = s.replace(/\s+/g, " ").replace(/(다|요)\s+\./g, "$1.").trim();

  return s.trim();
}

const raw = JSON.parse(readFileSync(DATA, "utf8"));
const standards = raw.standards;
const sourceAudit = existsSync(SOURCE_AUDIT)
  ? JSON.parse(readFileSync(SOURCE_AUDIT, "utf8"))
  : null;
const sourceKey = (sourceFile, code) => JSON.stringify([sourceFile, code]);
const sourceOverrides = new Map(
  (sourceAudit?.verifiedEntries ?? []).map((entry) => [
    sourceKey(entry.indexSourceFile, entry.code),
    entry,
  ]),
);
if (
  sourceAudit &&
  sourceOverrides.size !== sourceAudit.verifiedEntries.length
) {
  throw new Error("Duplicate high-school professional source-audit keys");
}

const sourceVerifiedKeys = new Set();
for (const s of standards) {
  const key = sourceKey(s.sourceFile, s.code);
  const verified = sourceOverrides.get(key);
  if (!verified) continue;
  if (s.schoolLevel !== "high" || s.subject !== "전문교과") {
    throw new Error(`Source audit target is not a high-school professional standard: ${s.code}`);
  }
  if (s.text !== verified.expectedText && s.text !== verified.officialText) {
    throw new Error(`Source audit text changed unexpectedly: ${s.code}`);
  }
  s.text = verified.officialText;
  s.quality = "repaired";
  s.repair = sourceAudit.repairTag;
  sourceVerifiedKeys.add(key);
}
if (sourceVerifiedKeys.size !== sourceOverrides.size) {
  throw new Error("Some source-audit entries did not match the bundled index");
}

let stripped = 0;
let flagged = 0;
for (const s of standards) {
  const key = sourceKey(s.sourceFile, s.code);
  if (!sourceVerifiedKeys.has(key)) {
    const before = s.text;
    const after = stripNoise(before);
    if (after !== before && after.length >= 10) {
      s.text = after;
      stripped++;
    }
  }
  if (!sourceVerifiedKeys.has(key) && !isComplete(s.text)) s.quality = "truncated_suspect";
  if (s.quality === "truncated_suspect") flagged++;
}

const high = standards.filter((s) => s.schoolLevel === "high");
const highTrunc = high.filter((s) => s.quality === "truncated_suspect");
const highGen = high.filter((s) => s.subject !== "전문교과");
const highGenTrunc = highGen.filter((s) => s.quality === "truncated_suspect");
const highProfessional = high.filter((s) => s.subject === "전문교과");
const highProfessionalTrunc = highProfessional.filter(
  (s) => s.quality === "truncated_suspect",
);
const sourceVerified = sourceOverrides.size;
const sourcePending = sourceAudit?.pendingEntries?.length ?? 0;
const previousRepair = raw.meta?.repair ?? {};
const previousKordocRepairs = Number(previousRepair.kordocOfficialHwp) || 0;
const totalRepaired =
  Math.max(0, (Number(previousRepair.totalRepaired) || 0) - previousKordocRepairs) +
  sourceVerified;
const previousQualityNote = String(raw.meta?.quality?.note ?? "").replace(
  / 고등 전문교과 공식 별책 HWP 대조 .*$/,
  "",
);
const sourceNote = sourceAudit
  ? ` 고등 전문교과 공식 별책 HWP 대조 ${sourceVerified}건 복구, ${sourcePending}건 검토 보류 (Kordoc ${sourceAudit.source.kordocVersion}).`
  : "";

raw.meta = {
  ...raw.meta,
  version: raw.meta?.version || "1.1.0",
  repairedAt: new Date().toISOString(),
  repair: {
    ...previousRepair,
    totalRepaired,
    stillTruncated: flagged,
    stillTruncatedHigh: highTrunc.length,
    stillTruncatedHighGeneral: highGenTrunc.length,
    stillTruncatedHighProfessional: highProfessionalTrunc.length,
    kordocOfficialHwp: sourceVerified,
    kordocPendingOfficialHwp: sourcePending,
  },
  quality: {
    ...(raw.meta?.quality || {}),
    highTruncated: highTrunc.length,
    highCompletePct: Number(
      (((high.length - highTrunc.length) / Math.max(1, high.length)) * 100).toFixed(2),
    ),
    highGeneralCompletePct: Number(
      (
        ((highGen.length - highGenTrunc.length) / Math.max(1, highGen.length)) *
        100
      ).toFixed(2),
    ),
    highProfessionalSourceVerified: sourceVerified,
    highProfessionalPendingSourceReview: sourcePending,
    note: previousQualityNote + sourceNote,
  },
};

writeFileAtomicSync(DATA, JSON.stringify({ meta: raw.meta, standards }));
writeFileAtomicSync(
  join(process.cwd(), "data", "meta.json"),
  JSON.stringify(raw.meta, null, 2),
);
writeFileAtomicSync(
  join(process.cwd(), "data", "quality-report.json"),
  JSON.stringify(
    {
      stripped,
      flagged,
      highCompletePct: raw.meta.quality.highCompletePct,
      highGeneralCompletePct: raw.meta.quality.highGeneralCompletePct,
      highProfessionalSourceVerified: sourceVerified,
      highProfessionalPendingSourceReview: sourcePending,
    },
    null,
    2,
  ),
);

console.log({
  stripped,
  flagged,
  highCompletePct: raw.meta.quality.highCompletePct,
  highGeneralCompletePct: raw.meta.quality.highGeneralCompletePct,
});

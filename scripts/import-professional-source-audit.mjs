#!/usr/bin/env node
/**
 * Reconcile flagged high-school professional standards against official
 * 2022-33 HWP annexes already exported by Kordoc.
 *
 * Usage:
 *   node scripts/import-professional-source-audit.mjs <kordoc-json-dir> [source.zip] [kordoc-version]
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { writeFileAtomicSync } from "./lib/write-file-atomic.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const dataPath = join(root, "data", "standards.json");
const auditPath = join(root, "data", "high-professional-source-audit.json");
const inputDir = process.argv[2];
const archivePath = process.argv[3];
const kordocVersion = process.argv[4] || "unreported";
const repairTag = "official_hwp_2022-33_kordoc_" + kordocVersion;
const archiveUrl = "https://www.moe.go.kr/boardCnts/fileDown.do?fileSeq=94bf7976b8dc554a4fe4fd29ee5fc64e&m=&s=moe";
if (!inputDir) {
  console.error("Usage: node scripts/import-professional-source-audit.mjs <kordoc-json-dir> [source.zip] [kordoc-version]");
  process.exit(2);
}

const titleKey = (s) =>
  String(s || "").normalize("NFC").replace(/\s+/g, "").replace(/[·ㆍ∙⋅]/g, "·");
const codeKey = (s) => String(s || "").normalize("NFC").replace(/\s+/g, "");
const textKey = (s) =>
  String(s || "").normalize("NFC").replace(/[\u200b\u200c\u200d\ufeff]/g, "").replace(/\s+/g, "");
const isComplete = (value) => {
  const normalized = textKey(value)
    .replace(/[’'”"]+$/g, "")
    .replace(/[.。!?]+$/g, (marks) => marks[0]);
  return /(?:할수있다|할수있도록한다|하도록한다|한다|된다|있다|수있다|설명한다|표현한다|비교한다|참여한다|실천한다|구한다|작성한다)[.。]?$/.test(normalized);
};

const data = JSON.parse(readFileSync(dataPath, "utf8"));
const oldAudit = existsSync(auditPath) ? JSON.parse(readFileSync(auditPath, "utf8")) : null;
const prior = new Map((oldAudit?.verifiedEntries || []).map((e) => [e.indexSourceFile + "::" + e.code, e]));
const priorPending = new Map((oldAudit?.pendingEntries || []).map((e) => [e.indexSourceFile + "::" + e.code, e]));
const docs = new Map();
let pages = 0;
let tables = 0;

for (const file of readdirSync(inputDir).filter((f) => f.endsWith(".json"))) {
  const doc = JSON.parse(readFileSync(join(inputDir, file), "utf8"));
  if (doc.success !== true || doc.fileType !== "hwp") throw new Error("Kordoc parse failed: " + file);
  const title = file.replace(/^\[별책\d+\]\s*/, "").replace(/\.json$/i, "");
  const key = titleKey(title);
  if (docs.has(key)) throw new Error("Duplicate annex: " + title);
  docs.set(key, doc);
  pages += Number(doc.pageCount) || 0;
  tables += (doc.blocks || []).filter((b) => b.type === "table").length;
}
if (!docs.size) throw new Error("No Kordoc JSON documents found.");

const targets = data.standards.filter(
  (s) => s.schoolLevel === "high" && s.subject === "전문교과" &&
    (s.quality === "truncated_suspect" || s.repair === repairTag),
);
const verifiedEntries = [];
const pendingEntries = [];
const seen = new Set();

for (const s of targets) {
  const key = s.sourceFile + "::" + s.code;
  if (seen.has(key)) throw new Error("Duplicate indexed code/source: " + key);
  seen.add(key);
  const title = String(s.sourceFile || "")
    .replace(/^공식-고등-성취기준-전문_/, "").replace(/\.md$/i, "");
  const doc = docs.get(titleKey(title));
  const old = prior.get(key);

  if (!doc) {
    pendingEntries.push({ code: s.code, indexSourceFile: s.sourceFile, currentText: s.text, reason: "official_annex_missing", candidates: [] });
    continue;
  }

  const candidates = [];
  for (const block of doc.blocks || []) {
    if (block.type !== "table") continue;
    for (const row of block.table?.cells || []) for (const cell of row) {
      if (typeof cell?.text !== "string") continue;
      const tokens = [...cell.text.matchAll(/\[([^\]\n]{1,80}\d{2}-\d{2}-\d{2}[^\]]*)\]/g)];
      for (let i = 0; i < tokens.length; i++) {
        if (codeKey(tokens[i][1]) !== codeKey(s.code)) continue;
        const start = tokens[i].index + tokens[i][0].length;
        const body = cell.text.slice(start, tokens[i + 1]?.index ?? cell.text.length).replace(/\s+/g, " ").trim();
        if (body) candidates.push({ text: body, key: textKey(body), page: block.pageNumber ?? null, tableId: block.table?.sourceId ?? null });
      }
    }
  }

  const distinct = [...new Map(candidates.map((c) => [c.key, c])).values()];
  const complete = distinct.filter((c) => isComplete(c.text));
  const currentTextKey = textKey(s.text);
  const textPrefixMatches = complete.filter(
    (candidate) =>
      currentTextKey.length >= 8 && candidate.key.startsWith(currentTextKey),
  );
  const uniqueCodeCandidate =
    distinct.length === 1 && complete.length === 1 ? complete[0] : null;
  const exactSourceCandidate =
    distinct.length === 1 && distinct[0].key === currentTextKey ? distinct[0] : null;
  const selected =
    uniqueCodeCandidate ??
    (textPrefixMatches.length === 1 ? textPrefixMatches[0] : exactSourceCandidate);
  const matchMethod = uniqueCodeCandidate
    ? "unique_code_complete_text"
    : textPrefixMatches.length === 1
      ? "unique_text_prefix_resolves_duplicate_code"
      : exactSourceCandidate
        ? "unique_code_exact_source_text"
        : null;

  if (selected) {
    if (old && s.text !== old.expectedText && s.text !== old.officialText) {
      throw new Error("Indexed row changed outside audit: " + key);
    }
    verifiedEntries.push({
      code: s.code,
      indexSourceFile: s.sourceFile,
      expectedText: old?.expectedText ?? s.text,
      officialText: selected.text,
      officialSourceFile: basename(title) + ".hwp",
      page: selected.page,
      tableId: selected.tableId,
      matchMethod,
    });
  } else {
    const reason = distinct.length === 0 ? "code_not_found_in_table"
      : distinct.length > 1 ? "multiple_distinct_table_candidates"
      : "no_unique_complete_source_text";
    pendingEntries.push({
      code: s.code,
      indexSourceFile: s.sourceFile,
      currentText: priorPending.get(key)?.currentText ?? s.text,
      reason,
      candidates: distinct.map((c) => ({ text: c.text, page: c.page, tableId: c.tableId, completeSentence: isComplete(c.text) })),
    });
  }
}

const pendingByReason = {};
for (const e of pendingEntries) pendingByReason[e.reason] = (pendingByReason[e.reason] || 0) + 1;
const archiveSha256 = archivePath && existsSync(archivePath)
  ? createHash("sha256").update(readFileSync(archivePath)).digest("hex")
  : oldAudit?.source?.archiveSha256 ?? null;
const audit = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  repairTag,
  source: {
    publisher: "대한민국 교육부",
    notice: "교육부 고시 제2022-33호 전문교과 별책 23-39",
    archiveUrl,
    archiveSha256,
    kordocVersion,
    documentCount: docs.size,
    totalPages: pages,
    tableBlocks: tables,
  },
  summary: {
    reviewedRows: targets.length,
    sourceVerifiedRows: verifiedEntries.length,
    pendingReviewRows: pendingEntries.length,
    pendingByReason,
  },
  verifiedEntries,
  pendingEntries,
};
writeFileAtomicSync(auditPath, JSON.stringify(audit, null, 2));
console.log(JSON.stringify(audit.summary, null, 2));

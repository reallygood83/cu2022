#!/usr/bin/env node
/**
 * MCP stdio smoke: list tools + critical tool calls.
 * Usage: npm run qa:smoke
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const transport = new StdioClientTransport({
  command: "node",
  args: [join(root, "dist/index.js")],
  cwd: root,
});
const client = new Client({ name: "mcp-qa-smoke", version: "1.0.0" });
await client.connect(transport);

async function call(name, args = {}) {
  const t0 = Date.now();
  const res = await client.callTool({ name, arguments: args });
  const text = res.content?.map((c) => c.text || "").join("\n") || "";
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text.slice(0, 200) };
  }
  if (res.isError) throw new Error(`${name} error: ${text.slice(0, 300)}`);
  return { ms: Date.now() - t0, data };
}

const checks = [];
const pass = (name, cond, detail = "") => {
  checks.push({ name, pass: !!cond, detail });
  if (!cond) console.error("FAIL", name, detail);
  else console.log("PASS", name, detail);
};

const tools = await client.listTools();
const names = tools.tools.map((t) => t.name);
pass("tool_count_11", names.length === 11, names.join(","));

// 고교 선택과목 매칭 (v1.3): 과목명 검색·course 필드·목록 도구
const courses = await call("curriculum_list_courses", { subject: "수학" });
pass(
  "list_courses_math",
  (courses.data.courses ?? []).some((c) => c.course === "미적분Ⅰ"),
  `${(courses.data.courses ?? []).length} courses`,
);
const electiveSearch = await call("curriculum_search", {
  query: "확률과 통계 조건부확률",
});
pass(
  "elective_search",
  (electiveSearch.data.results ?? []).some(
    (r) => r.course === "확률과 통계" && r.code.startsWith("12확통"),
  ),
  electiveSearch.data.results?.[0]?.code ?? "no hit",
);

const stats = await call("curriculum_stats");
pass("stats_total", (stats.data.total ?? 0) >= 40000, String(stats.data.total));

const search = await call("curriculum_search", {
  query: "5학년 분수",
  schoolLevel: "elementary",
  limit: 5,
});
pass("search_hits", (search.data.results?.length ?? 0) >= 1);
pass("citationRule", !!search.data.citationRule);

const code = search.data.results?.[0]?.code || "6수01-06";
const got = await call("curriculum_get", { code });
pass("get_found", got.data.found === true, code);
const englishLookup = await call("curriculum_get", { code: "4영01-01" });
pass("elementary_english_exact_code_lookup", englishLookup.data.found === true && englishLookup.data.standard?.code === "4영01-01", JSON.stringify({ found: englishLookup.data.found, code: englishLookup.data.standard?.code ?? null }));
const officialKoreanText = "상황에 적절한 준언어⋅비언어적 표현을 활용하여 듣고 말한다.";
const buildFixture = mkdtempSync(join(tmpdir(), "cu2022-build-index-"));
const sourceRoot = join(buildFixture, "source");
const buildRoot = join(buildFixture, "output");
const elementaryDir = join(sourceRoot, "초등교육과정");
mkdirSync(elementaryDir, { recursive: true });
mkdirSync(buildRoot, { recursive: true });
const codeEscape = String.fromCharCode(92);
writeFileSync(
  join(elementaryDir, "2022 개정 교육과정 초등학교 성취기준 .md"),
  [
    "초등학교 성취기준 (영어)",
    "### **초등학교 3~4학년**",
    "* **" + codeEscape + "[4영01-01" + codeEscape + codeEscape + "]** 알파벳과 쉽고 간단한 단어의 소리를 듣고 식별한다.",
    "초등학교 성취기준 (국어)",
    "* **" + codeEscape + "[4국01-03" + codeEscape + codeEscape + "]** 상황에 적절한 준언어",
  ].join("\n"),
);
const builderRun = spawnSync(process.execPath, [join(root, "scripts/build-index.mjs")], {
  cwd: buildRoot,
  env: { ...process.env, CU2022_SOURCE_ROOT: sourceRoot, CU2022_INCLUDE_PRO: "0" },
  encoding: "utf8",
});
const builderData = JSON.parse(readFileSync(join(buildRoot, "data", "standards.json"), "utf8"));
const builderCode = builderData.standards?.[0]?.code ?? null;
pass("elementary_builder_normalizes_code_escape", builderRun.status === 0 && builderCode === "4영01-01", JSON.stringify({ status: builderRun.status, code: builderCode }));
const builderKorean = builderData.standards.find((standard) => standard.code === "4국01-03");
pass("elementary_builder_restores_official_text", builderKorean?.text === officialKoreanText, JSON.stringify({ code: "4국01-03", text: builderKorean?.text ?? null }));
rmSync(buildFixture, { recursive: true, force: true });
const repairFixture = mkdtempSync(join(tmpdir(), "cu2022-repair-index-"));
const repairDataDir = join(repairFixture, "data");
mkdirSync(repairDataDir, { recursive: true });
const completeClause = "고객 응대 과정에서 확보된 다양한 정보를 마케팅과 판매 관리 관련 부서에 제공할 수 있게 문서화하도록 한다.";
const unmarkedSourceText = completeClause + " 이 과정을 통해 커뮤니케이션을 위한 문서화 기술과 클레임 유형";
const unpunctuatedFragment = "이 성취기준은 학습자가 다양한 미디어를 활용하여 미디어에서 다루는 다";
const repairStandards = [
  { code: "전실 04-04-05", text: unmarkedSourceText, schoolLevel: "high", subject: "전문교과", sourceFile: "fixture.md" },
  { code: "12미영01-04", text: unpunctuatedFragment, schoolLevel: "high", subject: "영어", sourceFile: "fixture.md", quality: "truncated_suspect" },
];
writeFileSync(join(repairDataDir, "standards.json"), JSON.stringify({ meta: { version: "1.1.1" }, standards: repairStandards }));
const repairRun = spawnSync(process.execPath, [join(root, "scripts/repair-index.mjs")], { cwd: repairFixture, encoding: "utf8" });
const repairedStandards = JSON.parse(readFileSync(join(repairDataDir, "standards.json"), "utf8")).standards;
const repairedText = repairedStandards[0]?.text ?? null;
const repairedFragment = repairedStandards[1]?.text ?? null;
pass("repair_index_preserves_unmarked_source", repairRun.status === 0 && repairedText === unmarkedSourceText, JSON.stringify({ status: repairRun.status, text: repairedText }));
pass("repair_index_keeps_suspect_fragment", repairRun.status === 0 && repairedFragment === unpunctuatedFragment && repairedStandards[1]?.quality === "truncated_suspect", JSON.stringify({ status: repairRun.status, text: repairedFragment, quality: repairedStandards[1]?.quality ?? null }));
rmSync(repairFixture, { recursive: true, force: true });
const officialElementaryStandards = [
  { code: "4국01-03", text: officialKoreanText, source: "2022-33 Annex 5 PDF p.26" },
  { code: "4국04-04", text: "글과 담화에 쓰인 높임 표현과 지시⋅접속 표현을 이해하고 상황에 맞게 표현한다.", source: "2022-33 Annex 5 PDF p.32" },
  { code: "4사07-02", text: "생산과 소비 활동을 파악하고, 인적⋅물적 교류의 사례를 통해 각 지역 및 사람들이 상호의존 관계를 맺고 있음을 탐색한다.", source: "2022-33 Annex 7 PDF p.31" },
  { code: "6사04-02", text: "역사 기록이나 유적과 유물에 나타난 고대 사람들의 생각과 생활을 추론한다.", source: "2022-33 Annex 7 PDF p.37" },
  { code: "4과06-03", text: "밀물과 썰물의 차이를 알고, 갯벌의 가치와 보전의 필요성을 설득⋅홍보할 수 있다.", source: "2022-33 Annex 9 PDF p.23" },
  { code: "6도04-02", text: "지속가능한 삶의 의미를 탐구하고 미래 세대에 대한 책임을 강화하여 자연의 다양성을 존중하고 생산성을 유지할 수 있는 미래를 위한 실천 방안을 찾는다.", source: "2022-33 Annex 6 PDF p.20" },
  { code: "4음02-05", text: "우리 지역의 음악 국가유산을 찾아 듣고 국악을 즐기는 태도를 갖는다.", source: "2024-3 Annex 12 PDF p.16" },
  { code: "6음02-05", text: "우리나라 음악 국가유산을 찾아 듣고 국악의 가치를 인식한다.", source: "2024-3 Annex 12 PDF p.20" },
  { code: "6실04-06", text: "로봇의 융합 기술을 이해하고, 간단한 로봇을 만들어 코딩과 프로그램을 적용하여 동작시키는 체험을 통해 융합 기술의 가치를 인식하다.", source: "2022-33 Annex 10 current re-post 10004244 PDF p.22; ending review" },
];
const officialResults = [];
for (const expected of officialElementaryStandards) {
  const actual = await call("curriculum_get", { code: expected.code });
  officialResults.push({
    code: expected.code,
    source: expected.source,
    found: actual.data.found === true,
    actualCode: actual.data.standard?.code ?? null,
    textMatches: actual.data.standard?.text === expected.text,
    flaggedTruncated: actual.data.standard?.quality === "truncated_suspect",
    actualText: actual.data.standard?.text ?? null,
  });
}
const officialMismatches = officialResults.filter(
  (r) => !r.found || r.actualCode !== r.code || !r.textMatches || r.flaggedTruncated,
);
pass(
  "verified_current_elementary_source_rows",
  officialMismatches.length === 0,
  JSON.stringify(officialMismatches),
);

const pack = await call("lesson_pack", {
  query: "5학년 분수, 부진 포함 45분",
  schoolLevel: "elementary",
  durationMin: 45,
});
pass("pack_standards", (pack.data.standards?.length ?? 0) >= 1);
pass("pack_brief", !!pack.data.agentGenerationBrief?.citationCodes?.length);

const real = pack.data.standards?.[0]?.code || code;
const bad = await call("lesson_pack_validate", {
  draft: `성취기준 6수01-99 와 ${real}`,
  query: "분수",
  schoolLevel: "elementary",
});
pass("validate_rejects_fake", bad.data.ok === false && (bad.data.unknownCodes || []).includes("6수01-99"), JSON.stringify(bad.data.unknownCodes));

const good = await call("lesson_pack_validate", {
  draft: `성취기준 ${real}`,
  allowedCodes: [real],
});
pass("validate_ok", good.data.ok === true);

const quality = await call("curriculum_quality", { sampleLimit: 3 });
const genPct =
  quality.data.meta?.highGeneralCompletePct ??
  quality.data.counts?.highGeneralCompletePct;
pass("high_general_complete", Number(genPct) >= 99, String(genPct));

await call("assessment_scaffold", { query: "중2 일차함수", schoolLevel: "middle", itemCount: 3 });
pass("assessment", true, "called");
await call("parent_notice_draft", { query: "현장체험학습", schoolLevel: "elementary" });
pass("parent_notice", true, "called");
await call("unit_map", { query: "분수", schoolLevel: "elementary", limit: 6 });
pass("unit_map", true, "called");

await client.close();

const passed = checks.filter((c) => c.pass).length;
const report = {
  generatedAt: new Date().toISOString(),
  version: "1.1.1",
  score: passed / checks.length,
  pass: passed === checks.length,
  passed,
  total: checks.length,
  checks,
  tools: names,
};
mkdirSync(join(root, "qa"), { recursive: true });
writeFileSync(join(root, "qa/mcp-tool-matrix.json"), JSON.stringify(report, null, 2));
writeFileSync(
  join(root, "qa/mcp-qa-artifact.md"),
  `# cu2022-mcp QA (성취기준 커넥터)\n\npass: **${report.pass}** (${passed}/${checks.length})\n\n` +
    checks.map((c) => `- [${c.pass ? "PASS" : "FAIL"}] ${c.name} ${c.detail || ""}`).join("\n") +
    "\n",
);

if (!report.pass) {
  console.error("QA FAILED", report);
  process.exit(1);
}
console.log("QA OK", report.score);

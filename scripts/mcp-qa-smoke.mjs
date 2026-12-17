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
const packageVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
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
pass("server_version_matches_package", client.getServerVersion()?.version === packageVersion, String(client.getServerVersion()?.version));
const coreTools = [
  "curriculum_stats",
  "curriculum_list_subjects",
  "curriculum_list_courses",
  "curriculum_search",
  "curriculum_get",
  "lesson_pack",
  "lesson_pack_validate",
  "curriculum_quality",
  "assessment_scaffold",
  "parent_notice_draft",
  "unit_map",
];
pass("core_tools_kept", coreTools.every((name) => names.includes(name)) && names.filter((name) => coreTools.includes(name)).length === 11, coreTools.join(","));
pass(
  "deep_lesson_tools",
  ["deep_lesson_lookup", "deep_lesson_validate", "deep_lesson_render_hwpx"].every((name) => names.includes(name)),
  names.filter((name) => name.startsWith("deep_lesson_")).join(","),
);
pass("tool_count_14", names.length === 14, names.join(","));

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
const highTechnologySearch = await call("curriculum_search", {
  query: "고등 기술가정",
  schoolLevel: "high",
  limit: 5,
});
pass(
  "high_technology_home_economics_subject_not_filtered_as_practical",
  (highTechnologySearch.data.results ?? []).some((result) => result.subject === "기술가정"),
  JSON.stringify({ count: highTechnologySearch.data.count, subjects: highTechnologySearch.data.results?.map((result) => result.subject) }),
);
const highInformationSearch = await call("curriculum_search", {
  query: "고등 정보교과",
  schoolLevel: "high",
  limit: 5,
});
pass(
  "high_information_query_not_filtered_as_practical",
  (highInformationSearch.data.results ?? []).some((result) => result.schoolLevel === "high"),
  JSON.stringify({ count: highInformationSearch.data.count, subjects: highInformationSearch.data.results?.map((result) => result.subject) }),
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

const sourceRepairTag = "official_hwp_2022-33_kordoc_4.15.0";
const sourceOfficialText = "시방서에 따라 철근의 시험 성적서를 확인하여 품질을 보장할 수 있다,";
const sourceFixtureRow = {
  code: "철콘 03-02-01",
  text: "시방서에 따라 철근의 시험 성적서",
  schoolLevel: "high",
  subject: "전문교과",
  sourceFile: "fixture.md",
  quality: "truncated_suspect",
};
const sourceAuditPath = join(repairDataDir, "high-professional-source-audit.json");
writeFileSync(sourceAuditPath, JSON.stringify({
  repairTag: sourceRepairTag,
  source: { kordocVersion: "4.15.0" },
  summary: { sourceVerifiedRows: 1, pendingReviewRows: 0 },
  verifiedEntries: [{
    code: sourceFixtureRow.code,
    indexSourceFile: sourceFixtureRow.sourceFile,
    expectedText: sourceFixtureRow.text,
    officialText: sourceOfficialText,
  }],
  pendingEntries: [],
}));
const repairStandardsPath = join(repairDataDir, "standards.json");
writeFileSync(repairStandardsPath, JSON.stringify({ meta: { version: "1.1.1" }, standards: [sourceFixtureRow] }));
const sourceRepairRun = spawnSync(process.execPath, [join(root, "scripts/repair-index.mjs")], {
  cwd: repairFixture,
  encoding: "utf8",
});
const sourceRepaired = JSON.parse(readFileSync(repairStandardsPath, "utf8")).standards[0];
pass(
  "repair_index_applies_official_source_audit",
  sourceRepairRun.status === 0 &&
    sourceRepaired?.text === sourceOfficialText &&
    sourceRepaired?.quality === "repaired" &&
    sourceRepaired?.repair === sourceRepairTag,
  JSON.stringify({ status: sourceRepairRun.status, code: sourceRepaired?.code, quality: sourceRepaired?.quality }),
);
const driftedFixtureRow = { ...sourceFixtureRow, text: "unexpected text drift" };
writeFileSync(repairStandardsPath, JSON.stringify({ meta: { version: "1.1.1" }, standards: [driftedFixtureRow] }));
const sourceDriftRun = spawnSync(process.execPath, [join(root, "scripts/repair-index.mjs")], {
  cwd: repairFixture,
  encoding: "utf8",
});
const driftedAfter = JSON.parse(readFileSync(repairStandardsPath, "utf8")).standards[0];
pass(
  "repair_index_fails_closed_on_source_drift",
  sourceDriftRun.status !== 0 && driftedAfter?.text === driftedFixtureRow.text,
  JSON.stringify({ status: sourceDriftRun.status, text: driftedAfter?.text }),
);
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
const professionalGet = await call("curriculum_get", { code: "철콘 03-02-01" });
const professionalText =
  "시방서에 따라 철근의 제조업체·시험 성적서를 파악하여 철근 품질을 확인할 수 있다.";
pass(
  "professional_hwp_source_override",
  professionalGet.data.found === true &&
    professionalGet.data.standard?.text === professionalText &&
    professionalGet.data.standard?.quality === "repaired",
  JSON.stringify({ found: professionalGet.data.found, quality: professionalGet.data.standard?.quality ?? null }),
);
const duplicatePrefixGet = await call("curriculum_get", { code: "제선 19-02-04" });
const duplicatePrefixText =
  "정전 시 안정적인 냉각 설비 운영을 위해 비상 디젤 발전기를 최적인 상태로 유지·관리할 수 있다.";
pass(
  "professional_duplicate_code_prefix_disambiguated",
  duplicatePrefixGet.data.found === true &&
    duplicatePrefixGet.data.standard?.text === duplicatePrefixText &&
    duplicatePrefixGet.data.standard?.quality === "repaired",
  JSON.stringify({ found: duplicatePrefixGet.data.found, quality: duplicatePrefixGet.data.standard?.quality ?? null }),
);
const exactSourceGet = await call("curriculum_get", { code: "산조 13-01-03" });
pass(
  "professional_exact_source_text_not_reflagged",
  exactSourceGet.data.found === true &&
    exactSourceGet.data.standard?.text === "미래목 본수를 결정하고 육림 목표를 설정할 수 있다," &&
    exactSourceGet.data.standard?.quality === "repaired",
  JSON.stringify({ found: exactSourceGet.data.found, quality: exactSourceGet.data.standard?.quality ?? null }),
);
const fullTableRowGet = await call("curriculum_get", { code: "유가 09-06-01" });
pass(
  "professional_full_table_row_recovered",
  fullTableRowGet.data.found === true &&
    fullTableRowGet.data.standard?.text === "아이스크림류 작업 표준에 따라 제품별 충전·포장기를 작동할 수 있다.." &&
    fullTableRowGet.data.standard?.quality === "repaired",
  JSON.stringify({ found: fullTableRowGet.data.found, quality: fullTableRowGet.data.standard?.quality ?? null }),
);
pass(
  "professional_source_audit_counts",
  quality.data.meta?.highTruncated === 7 &&
    quality.data.meta?.highProfessionalSourceVerified === 1292 &&
    quality.data.meta?.highProfessionalPendingSourceReview === 7,
  JSON.stringify({
    highTruncated: quality.data.meta?.highTruncated,
    verified: quality.data.meta?.highProfessionalSourceVerified,
    pending: quality.data.meta?.highProfessionalPendingSourceReview,
  }),
);

await call("assessment_scaffold", { query: "중2 일차함수", schoolLevel: "middle", itemCount: 3 });
pass("assessment", true, "called");
await call("parent_notice_draft", { query: "현장체험학습", schoolLevel: "elementary" });
pass("parent_notice", true, "called");
await call("unit_map", { query: "분수", schoolLevel: "elementary", limit: 6 });
pass("unit_map", true, "called");

const prompts = await client.listPrompts();
const promptNames = prompts.prompts.map((prompt) => prompt.name);
pass(
  "prompts_keep_existing",
  ["teacher_lesson_design", "teacher_parent_notice"].every((name) => promptNames.includes(name)),
  promptNames.join(","),
);
pass("prompt_deep_lesson_design", promptNames.includes("deep_lesson_design"), promptNames.join(","));

const deepLookup = await call("deep_lesson_lookup", { code: "6수01-08" });
pass(
  "deep_lookup_known_code",
  deepLookup.data.ok === true && deepLookup.data.subject === "수학" && deepLookup.data.standard?.code === "6수01-08",
  deepLookup.data.standard?.code ?? deepLookup.data.error ?? "no standard",
);
const deepBlocked = await call("deep_lesson_validate", {
  plan: {
    mode: "lesson",
    standards: [{ code: "6수99-01", text: "없는 성취기준이다." }],
    intent: ["교사: 오늘은 무엇을 배울까요?", "학생: 분수입니다."],
  },
  allowedCodes: ["6수01-08"],
});
const deepErrors = deepBlocked.data.errors ?? [];
pass(
  "deep_validate_blocks_unknown_code_and_dialog",
  deepBlocked.data.ok === false &&
    deepErrors.some((error) => String(error).includes("6수99-01")) &&
    deepErrors.some((error) => String(error).includes("교사-학생 문답")),
  JSON.stringify(deepErrors),
);
const deepPlan = JSON.parse(readFileSync(join(root, "examples/deep-lesson/samples/work9_plan.json"), "utf8"));
const deepRender = await call("deep_lesson_render_hwpx", { plan: deepPlan, checkOnly: true });
pass(
  "deep_render_check_only",
  deepRender.data.ok === true && deepRender.data.estimatedPages === 2 && deepRender.data.output == null,
  JSON.stringify({ pages: deepRender.data.estimatedPages, lineSpacing: deepRender.data.lineSpacing, errors: deepRender.data.errors }),
);

await client.close();

const cacheReloadRun = spawnSync(process.execPath, [join(root, "scripts/qa-cache-reload.mjs")], {
  cwd: root,
  encoding: "utf8",
});
pass(
  "mcp_reloads_dataset_after_json_replacement",
  cacheReloadRun.status === 0,
  `${cacheReloadRun.stdout}${cacheReloadRun.stderr}`.trim(),
);

const passed = checks.filter((c) => c.pass).length;
const report = {
  generatedAt: new Date().toISOString(),
  version: packageVersion,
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

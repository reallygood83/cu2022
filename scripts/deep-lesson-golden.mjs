#!/usr/bin/env node
/**
 * render.py / lookup.py 원본과 TypeScript 이식 결과를 비교한다.
 * 표 구조·색·글꼴·쪽 나눔은 header.xml + section0.xml 이 같아야 한다.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildLessonPlan, METRICS } from "../dist/deep-lesson/render.js";
import { lookupCurriculum, searchCurriculum, toRenderFragment } from "../dist/deep-lesson/lookup.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pyRender = join(root, "vendor/deep-lessonplan-hwpx/render.py");
const curriculum = join(root, "data/deep-curriculum");
const failures = [];

function fail(name, detail) {
  failures.push({ name, detail });
  console.error("FAIL", name);
  console.error(detail.slice(0, 1200));
}

function pass(name) {
  console.log("PASS", name);
}

function python(args, input) {
  return spawnSync("python3", args, {
    cwd: root,
    encoding: "utf8",
    input,
    maxBuffer: 64 * 1024 * 1024,
  });
}

function unzip(file, name) {
  const run = python([
    "-c",
    "import sys,zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]))",
    file,
    name,
  ]);
  if (run.status !== 0) throw new Error(run.stderr || `unzip failed ${name}`);
  return run.stdout;
}

function normalize(name, text) {
  if (name === "Contents/content.hpf") {
    return text
      .replace(/<opf:meta name="CreatedDate" content="text">[^<]*<\/opf:meta>/g, '<opf:meta name="CreatedDate" content="text">TIME</opf:meta>')
      .replace(/<opf:meta name="ModifiedDate" content="text">[^<]*<\/opf:meta>/g, '<opf:meta name="ModifiedDate" content="text">TIME</opf:meta>');
  }
  return text;
}

function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i += 1;
  const slice = (text) => text.slice(Math.max(0, i - 90), i + 90);
  return `at ${i} len ${a.length}/${b.length}\nA: ${slice(a)}\nB: ${slice(b)}`;
}

function pyWarnings(stderr) {
  return stderr
    .split("\n")
    .filter((line) => line.startsWith("WARN: "))
    .map((line) => line.slice(6));
}

function pyErrors(stderr) {
  return stderr
    .split("\n")
    .filter((line) => line.startsWith("ERROR: "))
    .map((line) => line.slice(7));
}

const packageFiles = [
  "version.xml",
  "Contents/header.xml",
  "Contents/section0.xml",
  "Preview/PrvText.txt",
  "settings.xml",
  "META-INF/container.rdf",
  "Contents/content.hpf",
  "META-INF/container.xml",
  "META-INF/manifest.xml",
];

function compareRender(label, data) {
  const dir = mkdtempSync(join(tmpdir(), "deep-lesson-"));
  const input = join(dir, "plan.json");
  const pyOut = join(dir, "py.hwpx");
  const tsOut = join(dir, "ts.hwpx");
  writeFileSync(input, JSON.stringify(data));
  const py = python([pyRender, input, "-o", pyOut]);
  const ts = buildLessonPlan(data, tsOut);
  const warnings = pyWarnings(py.stderr || "");
  const errors = pyErrors(py.stderr || "");
  if (py.status !== 0 || errors.length || ts.errors.length) {
    fail(label, `status ${py.status}\npy ${errors.join(" | ")}\nts ${ts.errors.join(" | ")}`);
    rmSync(dir, { recursive: true, force: true });
    return;
  }
  if (JSON.stringify(warnings) !== JSON.stringify(ts.warnings)) {
    fail(label + " warnings", `py ${JSON.stringify(warnings)}\nts ${JSON.stringify(ts.warnings)}`);
  }
  const info = JSON.parse(py.stdout);
  const sameInfo =
    info.estimated_pages === ts.info?.estimated_pages &&
    info.last_page_fill === ts.info?.last_page_fill &&
    info.bodyPt === ts.info?.bodyPt &&
    info.lineSpacing === ts.info?.lineSpacing;
  if (!sameInfo) {
    fail(label + " info", `py ${py.stdout.trim()}\nts ${JSON.stringify(ts.info)}`);
  }
  for (const name of packageFiles) {
    const a = normalize(name, unzip(pyOut, name));
    const b = normalize(name, unzip(tsOut, name));
    if (a !== b) {
      fail(`${label} ${name}`, firstDiff(a, b));
      break;
    }
  }
  if (!failures.some((item) => item.name.startsWith(label))) pass(label);
  rmSync(dir, { recursive: true, force: true });
}

function compareErrors(label, data, args) {
  const dir = mkdtempSync(join(tmpdir(), "deep-lesson-"));
  const input = join(dir, "plan.json");
  writeFileSync(input, JSON.stringify(data));
  const py = python([pyRender, input, "--check-only", ...args]);
  const allowed = args.includes("--allowed-codes") ? new Set(args[args.indexOf("--allowed-codes") + 1].split(",")) : null;
  const strict = args.includes("--strict");
  const ts = buildLessonPlan(data, null, { allowed, strict, checkOnly: true });
  const errors = pyErrors(py.stderr || "");
  const warnings = pyWarnings(py.stderr || "");
  if (JSON.stringify(errors) !== JSON.stringify(ts.errors) || JSON.stringify(warnings) !== JSON.stringify(ts.warnings)) {
    fail(label, `pyE ${JSON.stringify(errors)}\ntsE ${JSON.stringify(ts.errors)}\npyW ${JSON.stringify(warnings)}\ntsW ${JSON.stringify(ts.warnings)}`);
  } else pass(label);
  rmSync(dir, { recursive: true, force: true });
}

function sameJson(a, b) {
  return JSON.stringify(sortJson(a)) === JSON.stringify(sortJson(b));
}

function sortJson(value) {
  if (Array.isArray(value)) return value.map(sortJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortJson(value[key])]));
  }
  return value;
}

const metricRun = python([
  "-c",
  `import importlib.util
spec = importlib.util.spec_from_file_location("render", r"""${pyRender}""")
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
print(mod.PAGE_W, mod.PAGE_H, mod.BODY_W, mod.BODY_H, mod.TABLE_W, mod.MARGIN["left"], mod.MARGIN["top"], mod.MARGIN["header"])
`,
]);
const metricText = (metricRun.stdout || "").trim();
const expected = [METRICS.PAGE_W, METRICS.PAGE_H, METRICS.BODY_W, METRICS.BODY_H, METRICS.TABLE_W, METRICS.MARGIN.left, METRICS.MARGIN.top, METRICS.MARGIN.header].join(" ");
if (metricRun.status !== 0 || metricText !== expected) fail("metrics", `py ${metricText}\nts ${expected}\n${metricRun.stderr || ""}`);
else pass("metrics");

const fixtures = [
  "examples/deep-lesson/samples/work_plan.json",
  "examples/deep-lesson/samples/work6_plan.json",
  "examples/deep-lesson/samples/work7_plan.json",
  "examples/deep-lesson/samples/work8_plan.json",
  "examples/deep-lesson/samples/work9_plan.json",
  "examples/deep-lesson/초5_영어_길묻고답하기.json",
  "examples/deep-lesson/예시_단원설계_초5영어_길안내.json",
];
for (const rel of fixtures) compareRender(rel, JSON.parse(readFileSync(join(root, rel), "utf8")));

const work6 = JSON.parse(readFileSync(join(root, "examples/deep-lesson/samples/work6_plan.json"), "utf8"));
compareRender("theme purple", { ...work6, style: { ...work6.style, theme: "purple" } });
compareRender("theme mono", { ...work6, style: { ...work6.style, theme: "mono" } });
const unit = JSON.parse(readFileSync(join(root, "examples/deep-lesson/예시_단원설계_초5영어_길안내.json"), "utf8"));
const lesson = JSON.parse(readFileSync(join(root, "examples/deep-lesson/초5_영어_길묻고답하기.json"), "utf8"));
compareRender("unit plus lesson", { ...unit, lessons: [lesson] });

compareErrors(
  "reject unknown code and dialog",
  {
    mode: "lesson",
    standards: [{ code: "6수99-01", text: "없는 성취기준이다." }],
    intent: ["교사: 오늘은 무엇을 배울까요?", "학생: 분수입니다."],
  },
  ["--allowed-codes", "6수01-08"],
);

const strictPlan = JSON.parse(JSON.stringify(work6));
strictPlan.intent = ["[확인 필요] 수업 의도를 아직 쓰지 않았다."];
compareErrors("strict confirm", strictPlan, ["--strict"]);

function pythonLookup(expr) {
  const run = python([
    "-c",
    `import json, sys
sys.path.insert(0, r"""${join(root, "vendor/deep-lessonplan-hwpx")}""")
import lookup
lookup.DATA = r"""${curriculum}"""
print(json.dumps(${expr}, ensure_ascii=False))
`,
  ]);
  if (run.status !== 0) throw new Error(run.stderr);
  return JSON.parse(run.stdout);
}

for (const code of ["6영02-05", "6수01-08"]) {
  const py = pythonLookup(`lookup.lookup(code=${JSON.stringify(code)})`);
  const ts = lookupCurriculum({ code });
  if (!sameJson(py, ts)) fail(`lookup ${code}`, firstDiff(JSON.stringify(sortJson(py)), JSON.stringify(sortJson(ts))));
  else pass(`lookup ${code}`);
  const pyFrag = pythonLookup(`lookup.to_render(lookup.lookup(code=${JSON.stringify(code)}))`);
  const tsFrag = toRenderFragment(ts);
  if (!sameJson(pyFrag, tsFrag)) fail(`render fragment ${code}`, firstDiff(JSON.stringify(sortJson(pyFrag)), JSON.stringify(sortJson(tsFrag))));
  else pass(`render fragment ${code}`);
}

const pySearch = pythonLookup(`lookup.search("수학", "일차함수", "중2")`);
const tsSearch = searchCurriculum("수학", "일차함수", "중2");
if (!sameJson(pySearch, tsSearch)) fail("search 일차함수", `py ${pySearch.length} ts ${tsSearch.length}\n${firstDiff(JSON.stringify(sortJson(pySearch)), JSON.stringify(sortJson(tsSearch)))}`);
else pass(`search 일차함수 ${tsSearch.length}`);

if (failures.length) {
  console.error(`DEEP LESSON GOLDEN FAILED ${failures.length}`);
  process.exit(1);
}
console.log("DEEP LESSON GOLDEN OK");

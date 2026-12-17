#!/usr/bin/env node
/**
 * cu2022-deep — 깊이있는 수업 조회·검증·HWPX
 * 기존 cu2022-doc(lesson/notice) 동작은 바꾸지 않는다.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function usage(code = 0) {
  console.log(`
cu2022-deep — 깊이있는 수업 지도안

  cu2022-deep lookup --code 6수01-08
  cu2022-deep lookup --subject 수학 --grade 초6 --domain 수와연산
  cu2022-deep validate plan.json --allowed-codes 6수01-08
  cu2022-deep render plan.json -o out.hwpx [--check-only] [--strict]

옵션: --subject --grade --domain --search --list --annex --allowed-codes --allow-dialog --strict --check-only -o
`);
  process.exit(code);
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") args.help = true;
    else if (token === "--list") args.list = true;
    else if (token === "--strict") args.strict = true;
    else if (token === "--check-only") args.checkOnly = true;
    else if (token === "--allow-dialog") args.allowDialog = true;
    else if (token === "--code") args.code = argv[++i];
    else if (token === "--subject") args.subject = argv[++i];
    else if (token === "--grade") args.grade = argv[++i];
    else if (token === "--domain") args.domain = argv[++i];
    else if (token === "--search") args.search = argv[++i];
    else if (token === "--annex") args.annex = argv[++i] ?? "";
    else if (token === "--allowed-codes") args.allowedCodes = argv[++i];
    else if (token === "-o" || token === "--output") args.output = argv[++i];
    else if (token.startsWith("-")) {
      console.error("Unknown option:", token);
      usage(1);
    } else args._.push(token);
  }
  return args;
}

const apiUrl = pathToFileURL(join(root, "dist/deep-lesson/api.js")).href;
const { deepLessonLookup, deepLessonRender, deepLessonValidate } = await import(apiUrl);
const args = parseArgs(process.argv.slice(2));
if (args.help || args._.length < 1) usage(args.help ? 0 : 1);
const command = args._[0];
const allowedCodes = args.allowedCodes?.split(",").map((code) => code.trim()).filter(Boolean);

if (command === "lookup") {
  const result = deepLessonLookup({
    code: args.code,
    subject: args.subject,
    grade: args.grade,
    domain: args.domain,
    search: args.search,
    annex: args.annex,
    list: args.list,
    renderFragment: true,
  });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.ok ? 0 : 1);
}

if (command === "validate" || command === "render") {
  const input = args._[1];
  if (!input) usage(1);
  const plan = JSON.parse(readFileSync(resolve(input), "utf8"));
  if (command === "validate") {
    const result = deepLessonValidate({ plan, allowedCodes, allowDialog: args.allowDialog, strict: args.strict });
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.ok ? 0 : 2);
  }
  const outputPath = resolve(args.output || input.replace(/\.json$/i, "") + ".hwpx");
  const result = deepLessonRender({
    plan,
    outputPath,
    allowedCodes,
    allowDialog: args.allowDialog,
    strict: args.strict,
    checkOnly: args.checkOnly,
  });
  console.log(JSON.stringify({ ...result, dumpText: undefined }, null, 2));
  process.exit(result.ok ? 0 : 2);
}

usage(1);

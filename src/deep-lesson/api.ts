/**
 * MCP/CLI facade for the deep-lesson tools.
 * 렌더 경고·오류 문구는 render.py와 같게 두고, cite-only·원문 대조는 별도 필드로 붙인다.
 */
import { validateLessonDraft } from "../lesson.js";
import { LookupExit, lookupCurriculum, searchCurriculum, listCurriculum, annexFunctions, toRenderFragment, verifyPlanPhrases } from "./lookup.js";
import { buildLessonPlan, dumpLessonText, type BuildInfo } from "./render.js";

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

function planCodes(data: Json): string[] {
  const docs = [data, ...(Array.isArray(data.lessons) ? (data.lessons as Json[]) : [])];
  const codes: string[] = [];
  for (const doc of docs) {
    for (const standard of Array.isArray(doc.standards) ? (doc.standards as Json[]) : []) {
      if (standard.code) codes.push(String(standard.code));
    }
  }
  return codes;
}

export interface DeepLookupArgs {
  code?: string;
  subject?: string;
  grade?: string;
  domain?: string;
  search?: string;
  annex?: string;
  list?: boolean;
  renderFragment?: boolean;
  limit?: number;
}

export function deepLessonLookup(args: DeepLookupArgs): Json {
  try {
    if (args.list) {
      return {
        ok: true,
        subjects: listCurriculum(args.subject),
        citationRule: "핵심 아이디어·내용 요소·성취기준 문장은 이 결과의 text만 인용하세요. 없으면 [확인 필요]로 남기고 창작하지 마세요.",
      };
    }
    if (args.annex !== undefined) {
      return {
        ok: true,
        annex: annexFunctions(args.annex),
        citationRule: "영어 의사소통 기능·예시문은 이 결과만 인용하세요.",
      };
    }
    if (args.search) {
      const hits = searchCurriculum(args.subject, args.search, args.grade);
      const limit = args.limit && args.limit > 0 ? args.limit : hits.length;
      return {
        ok: true,
        total: hits.length,
        hits: hits.slice(0, limit),
        truncated: hits.length > limit,
        citationRule: "검색된 text만 인용하세요. 없는 핵심 아이디어·내용 요소·성취기준은 만들지 마세요.",
      };
    }
    if (!args.code && !args.subject) {
      return { ok: false, error: "--subject 또는 --code 필요" };
    }
    const result = lookupCurriculum({
      code: args.code ?? null,
      subject: args.subject ?? null,
      grade: args.grade ?? null,
      domain: args.domain ?? null,
    });
    return {
      ok: !result.error,
      ...result,
      ...(args.renderFragment && !result.error ? { renderFragment: toRenderFragment(result) } : {}),
      citationRule: "핵심 아이디어·내용 요소·성취기준 문장은 이 결과의 text만 인용하세요. 데이터에 없으면 [확인 필요]로 남기고 창작하지 마세요.",
    };
  } catch (error) {
    if (error instanceof LookupExit) return { ok: false, error: error.message };
    throw error;
  }
}

export interface DeepValidateArgs {
  plan: Json;
  allowedCodes?: string[];
  allowDialog?: boolean;
  strict?: boolean;
}

export function deepLessonValidate(args: DeepValidateArgs): Json {
  const plan = asRecord(args.plan);
  const allowed = args.allowedCodes ? new Set(args.allowedCodes.map((code) => code.trim()).filter(Boolean)) : null;
  const built = buildLessonPlan(plan, null, {
    allowed,
    allowDialog: args.allowDialog ?? false,
    strict: args.strict ?? false,
    checkOnly: true,
  });
  const draft = dumpLessonText(plan);
  const citeOnly = validateLessonDraft({
    draft,
    allowedCodes: args.allowedCodes?.length ? args.allowedCodes : planCodes(plan),
  });
  let phraseCheck: Json;
  try {
    const verified = verifyPlanPhrases(plan);
    const mismatches = verified.items.filter((item) => item.ok !== true);
    phraseCheck = { subject: verified.subject, ok: mismatches.length === 0, items: verified.items, mismatchCount: mismatches.length };
  } catch (error) {
    phraseCheck = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
  return {
    ok: built.errors.length === 0,
    errors: built.errors,
    warnings: built.warnings,
    info: built.info,
    dumpText: draft,
    citeOnly,
    phraseCheck,
    citationRule: "성취기준 코드는 allowedCodes 또는 cu2022 검색 결과만 허용합니다. 교사/학생 문답 대본은 활동 개조식으로 고치세요.",
  };
}

export interface DeepRenderArgs extends DeepValidateArgs {
  outputPath?: string;
  checkOnly?: boolean;
}

export function deepLessonRender(args: DeepRenderArgs): Json & { info: BuildInfo | null } {
  const plan = asRecord(args.plan);
  if (!args.checkOnly && !args.outputPath) {
    return { ok: false, errors: ["outputPath가 필요합니다."], warnings: [], info: null, dumpText: dumpLessonText(plan) };
  }
  const allowed = args.allowedCodes ? new Set(args.allowedCodes.map((code) => code.trim()).filter(Boolean)) : null;
  const built = buildLessonPlan(plan, args.outputPath ?? null, {
    allowed,
    allowDialog: args.allowDialog ?? false,
    strict: args.strict ?? false,
    checkOnly: args.checkOnly ?? false,
  });
  return {
    ok: built.errors.length === 0,
    errors: built.errors,
    warnings: built.warnings,
    info: built.info,
    output: built.errors.length || args.checkOnly ? null : args.outputPath ?? null,
    dumpText: dumpLessonText(plan),
    estimatedPages: built.info?.estimated_pages ?? null,
    lastPageFill: built.info?.last_page_fill ?? null,
    bodyPt: built.info?.bodyPt ?? null,
    lineSpacing: built.info?.lineSpacing ?? null,
  };
}

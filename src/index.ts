#!/usr/bin/env node
/**
 * cu2022-mcp · 성취기준 커넥터
 * 2022 개정 교육과정 성취기준 MCP Server (stdio)
 * Claude / Codex / Gemini / Cursor / Hermes 등 범용
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  getByCode,
  listCourses,
  listSubjects,
  loadDataset,
  qualityReport,
  schoolLevelLabel,
  stats,
} from "./data.js";
import { searchStandards } from "./search.js";
import { buildLessonPack, validateLessonDraft } from "./lesson.js";
import { isTruncatedSuspect } from "./quality.js";
import { deepLessonLookup, deepLessonRender, deepLessonValidate } from "./deep-lesson/api.js";

const server = new McpServer({
  name: "cu2022-mcp",
  version: "1.4.0",
});

const schoolLevelSchema = z
  .enum(["elementary", "middle", "high", "all"])
  .optional()
  .describe("학교급: elementary|middle|high|all");

function jsonResult(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

// Eager load to fail fast
try {
  loadDataset();
} catch (e) {
  console.error("[cu2022-mcp] dataset load failed:", e);
}

// --- Tools ---

server.tool(
  "curriculum_stats",
  "2022 개정 성취기준 데이터셋 통계(초·중·고 건수, 빌드 시각)를 반환합니다.",
  {},
  async () => jsonResult(stats()),
);

server.tool(
  "curriculum_list_subjects",
  "학교급별 과목 목록과 성취기준 건수를 반환합니다.",
  {
    schoolLevel: schoolLevelSchema,
  },
  async ({ schoolLevel }) =>
    jsonResult({
      subjects: listSubjects(schoolLevel ?? "all"),
    }),
);

server.tool(
  "curriculum_list_courses",
  "고등학교 과목(공통·일반선택·진로선택·융합선택·전문계열) 목록과 성취기준 건수를 반환합니다. 예: 미적분Ⅰ, 확률과 통계, 화법과 언어, 현대사회와 윤리.",
  {
    subject: z
      .string()
      .optional()
      .describe("교과 필터 예: 수학, 국어, 사회, 과학"),
  },
  async ({ subject }) =>
    jsonResult({
      courses: listCourses(subject),
      note: "course 값을 curriculum_search의 course 파라미터로 사용할 수 있습니다.",
    }),
);

server.tool(
  "curriculum_search",
  "자연어·키워드·코드로 2022 개정 성취기준을 검색합니다. 고교 선택과목명(미적분Ⅰ, 확률과 통계, 화법과 언어 등)도 인식합니다. 생성 시 반드시 이 결과의 code/text만 인용하세요.",
  {
    query: z
      .string()
      .describe(
        "검색어 예: '5학년 분수', '9수02-15', '중2 일차함수', '미적분 수열의 극한', '확률과 통계 조건부확률'",
      ),
    schoolLevel: schoolLevelSchema,
    subject: z.string().optional().describe("교과 필터 예: 수학, 국어"),
    course: z
      .string()
      .optional()
      .describe(
        "고교 과목 필터 예: 미적분Ⅰ, 확률과 통계, 화법과 언어, 현대사회와 윤리 (curriculum_list_courses로 목록 확인)",
      ),
    limit: z.number().int().min(1).max(50).optional().describe("결과 개수 기본 10"),
  },
  async ({ query, schoolLevel, subject, course, limit }) => {
    const results = searchStandards({
      query,
      schoolLevel: schoolLevel ?? "all",
      subject,
      course,
      limit,
    });
    return jsonResult({
      query,
      count: results.length,
      results: results.map((r) => ({
        code: r.code,
        text: r.text,
        schoolLevel: r.schoolLevel,
        schoolLevelKo: schoolLevelLabel(r.schoolLevel),
        subject: r.subject,
        course: r.course,
        courseType: r.courseType,
        domain: r.domain,
        gradeBand: r.gradeBand,
        score: r.score,
        sourceFile: r.sourceFile,
        quality: isTruncatedSuspect(r) ? "truncated_suspect" : r.repair ? "repaired" : "ok",
        qualityWarning: isTruncatedSuspect(r)
          ? "본문 잘림 가능 — 원문 대조 권장"
          : undefined,
        repair: r.repair,
      })),
      citationRule:
        "이후 생성물에는 위 results의 code와 text만 성취기준으로 인용하세요. 없는 코드를 만들지 마세요. truncated_suspect는 단정 인용하지 마세요.",
    });
  },
);

server.tool(
  "curriculum_get",
  "성취기준 코드로 단건 조회합니다.",
  {
    code: z.string().describe("예: 6수01-06, 9수02-15, 10공수1-01-01"),
  },
  async ({ code }) => {
    const hit = getByCode(code);
    if (!hit) {
      return jsonResult({
        found: false,
        code,
        message: "해당 코드가 인덱스에 없습니다. curriculum_search로 유사 항목을 찾으세요.",
      });
    }
    return jsonResult({
      found: true,
      standard: {
        ...hit,
        schoolLevelKo: schoolLevelLabel(hit.schoolLevel),
      },
    });
  },
);

server.tool(
  "lesson_pack",
  "Claude for Teachers 스타일 Lesson Pack. 성취기준 검색→인용→학습초점→오개념 뱅크→활동→형성평가→agentGenerationBrief(호스트 모델 구체화 지시). cite-only. 교사 검토 필수.",
  {
    query: z
      .string()
      .describe("예: '5학년 분수, 이번 주 부진 학생 포함 45분'"),
    schoolLevel: schoolLevelSchema,
    subject: z.string().optional(),
    durationMin: z.number().int().min(10).max(120).optional(),
    includeParentNotice: z
      .boolean()
      .optional()
      .describe("학부모 안내 초안 포함 (기본 true)"),
  },
  async (args) => {
    const pack = buildLessonPack({
      query: args.query,
      schoolLevel: args.schoolLevel,
      subject: args.subject,
      durationMin: args.durationMin,
      includeParentNotice: args.includeParentNotice,
    });
    return jsonResult(pack);
  },
);

server.tool(
  "lesson_pack_validate",
  "수업 초안 텍스트에 등장하는 성취기준 코드가 인덱스(또는 허용 목록)에 있는지 검사합니다. 창작 코드 차단용 cite-only 가드.",
  {
    draft: z.string().describe("검증할 수업안·안내문 전체 텍스트"),
    allowedCodes: z
      .array(z.string())
      .optional()
      .describe("허용 코드 목록(없으면 query로 검색한 후보 사용)"),
    query: z
      .string()
      .optional()
      .describe("allowedCodes 없을 때 검색 쿼리"),
    schoolLevel: schoolLevelSchema,
    subject: z.string().optional(),
  },
  async (args) =>
    jsonResult(
      validateLessonDraft({
        draft: args.draft,
        allowedCodes: args.allowedCodes,
        query: args.query,
        schoolLevel: args.schoolLevel,
        subject: args.subject,
      }),
    ),
);

server.tool(
  "curriculum_quality",
  "성취기준 인덱스 품질 리포트(잘림·복구·과목별 노이즈). PDF 추출 한계를 투명하게 보고하고 완화 정책을 안내합니다.",
  {
    sampleLimit: z.number().int().min(1).max(30).optional(),
  },
  async ({ sampleLimit }) => jsonResult(qualityReport(sampleLimit ?? 10)),
);

server.tool(
  "assessment_scaffold",
  "성취기준 기반 형성·총괄 평가 골격(평가 요소·문항 초안·채점 포인트)을 만듭니다.",
  {
    query: z.string().describe("평가 주제 또는 성취기준 코드"),
    schoolLevel: schoolLevelSchema,
    subject: z.string().optional(),
    itemCount: z.number().int().min(1).max(10).optional(),
  },
  async ({ query, schoolLevel, subject, itemCount }) => {
    const n = itemCount ?? 3;
    const hits = searchStandards({
      query,
      schoolLevel: schoolLevel ?? "all",
      subject,
      limit: 3,
    });
    const primary = hits[0];
    const items = Array.from({ length: n }, (_, i) => ({
      no: i + 1,
      type: i === 0 ? "개념 확인" : i === 1 ? "적용" : "설명·전이",
      prompt: primary
        ? `(${primary.code}) 관련 ${i + 1}번: ${primary.text.replace(/다\.\s*$/, "")}를 바탕으로 한 문항을 설계하세요.`
        : `${query} 관련 ${i + 1}번 문항`,
      lookFor: ["핵심 용어 사용", "절차 정확성", "오개념 여부"][i % 3],
      levelHint: ["기본", "보통", "도전"][i % 3],
    }));
    return jsonResult({
      standards: hits.map((h) => ({
        code: h.code,
        text: h.text,
        subject: h.subject,
        schoolLevel: schoolLevelLabel(h.schoolLevel),
      })),
      evaluationElements: hits.map((h) => h.text),
      items,
      rubricSketch: {
        A: "성취기준 도달·설명 가능",
        B: "대체로 도달·일부 지원 필요",
        C: "부분 도달·보충 필요",
      },
      minimumAchievementNote:
        "고등·학점제 맥락에서는 미도달 예방 지도(과제·방과후·피드백) 계획을 별도로 세우세요.",
      disclaimer:
        "문항 문구는 골격입니다. 교육과정·평가 기준에 맞게 교사가 최종 작성하세요.",
    });
  },
);

server.tool(
  "parent_notice_draft",
  "성취기준을 인용한 학부모 안내문 초안(안심 문체)을 만듭니다. 발송 전 교사 검수 필수.",
  {
    query: z.string().describe("안내할 학습 주제"),
    schoolLevel: schoolLevelSchema,
    subject: z.string().optional(),
    extraContext: z
      .string()
      .optional()
      .describe("체험학습 일정, 준비물 등 추가 사실"),
  },
  async ({ query, schoolLevel, subject, extraContext }) => {
    const hits = searchStandards({
      query,
      schoolLevel: schoolLevel ?? "all",
      subject,
      limit: 2,
    });
    const primary = hits[0];
    return jsonResult({
      standardsCited: hits.map((h) => ({ code: h.code, text: h.text })),
      toneRules: [
        "사실 우선",
        "비난·과장 금지",
        "짧은 문장",
        "요청은 정중하게",
      ],
      draft: {
        title: `${query} 관련 가정 안내`,
        body: [
          "안녕하세요. 담임(교과) 교사입니다.",
          primary
            ? `이번 학습에서 학생들은 「${primary.text}」(${primary.code})와 관련하여 배움을 이어갑니다.`
            : `이번 학습에서 학생들은 「${query}」와 관련하여 배움을 이어갑니다.`,
          extraContext ? `안내 사항: ${extraContext}` : "",
          "가정에서도 오늘 배운 내용을 짧게 물어봐 주시면 도움이 됩니다.",
          "궁금한 점이 있으시면 연락 부탁드립니다. 감사합니다.",
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
      checklistBeforeSend: [
        "날짜·대상·사실관계 확인",
        "학생 개인정보·성적 언급 없음",
        "학교 공식 톤 검토",
      ],
      disclaimer: "발송 전 반드시 교사가 검토·수정하세요.",
    });
  },
);

server.tool(
  "unit_map",
  "검색된 성취기준을 단원/영역 단위로 묶어 지도 개요를 만듭니다 (Marble light).",
  {
    query: z.string(),
    schoolLevel: schoolLevelSchema,
    subject: z.string().optional(),
    limit: z.number().int().min(3).max(30).optional(),
  },
  async ({ query, schoolLevel, subject, limit }) => {
    const hits = searchStandards({
      query,
      schoolLevel: schoolLevel ?? "all",
      subject,
      limit: limit ?? 12,
    });
    const byDomain = new Map<string, typeof hits>();
    for (const h of hits) {
      const d = h.domain || h.subject || "기타";
      if (!byDomain.has(d)) byDomain.set(d, []);
      byDomain.get(d)!.push(h);
    }
    return jsonResult({
      query,
      clusters: [...byDomain.entries()].map(([domain, items]) => ({
        domain,
        count: items.length,
        standards: items.map((i) => ({
          code: i.code,
          text: i.text,
          schoolLevel: schoolLevelLabel(i.schoolLevel),
        })),
      })),
      teachingTips: [
        "영역 클러스터 순서를 학교 배정표와 맞추세요.",
        "부진 학생이 있으면 앞 영역 선수 성취기준을 먼저 검색하세요.",
      ],
    });
  },
);

const planSchema = z
  .record(z.string(), z.any())
  .describe("깊이있는 수업 JSON. mode=lesson|unit. 스키마는 docs/MANUAL.md");

server.tool(
  "deep_lesson_lookup",
  "2022 개정 교육과정 별책 추출 데이터에서 핵심 아이디어·내용 요소·성취기준·해설·고려 사항을 조회합니다. 코드 또는 교과·학년·영역으로 찾으며, 데이터에 없는 문구는 만들지 않습니다.",
  {
    code: z.string().optional().describe("성취기준 코드 예: 6수01-08, 6영02-05"),
    subject: z.string().optional().describe("교과 예: 수학, 영어, 실과, 기술·가정"),
    grade: z.string().optional().describe("학년 예: 초6, 5학년, 초5~6, 중2"),
    domain: z.string().optional().describe("영역 예: 수와 연산, 표현. 과학·사회·역사는 추정 후보를 확인한 뒤 지정"),
    search: z.string().optional().describe("핵심 아이디어·내용 요소·성취기준·해설·고려 사항 키워드"),
    annex: z.string().optional().describe("영어 [별표 2] 의사소통 기능 검색어. 빈 문자열이면 전체"),
    list: z.boolean().optional().describe("true면 교과·학년군·영역 목록"),
    renderFragment: z.boolean().optional().describe("true면 lesson JSON에 붙일 coreIdeas/contentElements/standards 조각"),
    limit: z.number().int().min(1).max(200).optional().describe("search 결과 상한. 생략하면 전체"),
  },
  async (args) => jsonResult(deepLessonLookup(args)),
);

server.tool(
  "deep_lesson_validate",
  "깊이있는 수업 JSON을 검증합니다. 필수 성취기준, allowedCodes 밖 코드, 교사/학생 문답(교사:, 학생:, T:, S:)을 차단하고 [확인 필요]를 경고합니다. cite-only(lesson_pack_validate)와 원문 문구 대조 결과를 함께 반환합니다.",
  {
    plan: planSchema,
    allowedCodes: z.array(z.string()).optional().describe("교사가 cu2022 검색 결과에서 고른 성취기준 코드. 있으면 목록 밖 코드를 오류로 막습니다."),
    allowDialog: z.boolean().optional().describe("true면 문답 검사를 끕니다. 기본 false"),
    strict: z.boolean().optional().describe("true면 [확인 필요]가 남아 있으면 실패"),
  },
  async (args) => jsonResult(deepLessonValidate({ plan: args.plan, allowedCodes: args.allowedCodes, allowDialog: args.allowDialog, strict: args.strict })),
);

server.tool(
  "deep_lesson_render_hwpx",
  "깊이있는 수업 JSON을 도움자료 양식의 HWPX로 저장합니다. mode=lesson|unit, theme=teal|purple|mono. A4, 여백 좌우 15mm·상하 10mm, 맑은 고딕 10pt. checkOnly는 파일 없이 검증·쪽 추정만 합니다.",
  {
    plan: planSchema,
    outputPath: z.string().optional().describe("저장할 .hwpx 절대 경로. checkOnly가 아니면 필수"),
    allowedCodes: z.array(z.string()).optional().describe("허용 성취기준 코드. 목록 밖 코드가 있으면 파일을 만들지 않습니다."),
    allowDialog: z.boolean().optional(),
    strict: z.boolean().optional(),
    checkOnly: z.boolean().optional().describe("true면 저장하지 않고 검증과 예상 쪽 수만 반환"),
  },
  async (args) =>
    jsonResult(
      deepLessonRender({
        plan: args.plan,
        outputPath: args.outputPath,
        allowedCodes: args.allowedCodes,
        allowDialog: args.allowDialog,
        strict: args.strict,
        checkOnly: args.checkOnly,
      }),
    ),
);

// --- Resources ---
server.resource(
  "dataset-meta",
  "curriculum://meta",
  {
    description: "성취기준 데이터셋 메타데이터",
    mimeType: "application/json",
  },
  async (uri) => ({
    contents: [
      {
        uri: uri.href,
        mimeType: "application/json",
        text: JSON.stringify(stats(), null, 2),
      },
    ],
  }),
);

// --- Prompts ---
server.prompt(
  "teacher_lesson_design",
  "성취기준 인용 수업 설계 프롬프트",
  {
    topic: z.string().describe("수업 주제"),
    minutes: z.string().optional().describe("시수(분)"),
  },
  async ({ topic, minutes }) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: [
            "당신은 한국 초·중·고 교사 수업 설계 도우미입니다.",
            "반드시 cu2022-mcp(성취기준 커넥터)의 curriculum_search 또는 lesson_pack 도구를 먼저 호출하세요.",
            "성취기준 코드·문장은 도구 결과만 인용하고 절대 창작하지 마세요.",
            `주제: ${topic}`,
            minutes ? `시수: ${minutes}분` : "",
            "출력: 성취기준 인용 → 오개념 → 활동 순서 → 형성평가 → (선택) 가정 안내",
            "마지막에 학교 교육과정 대조 면책 문구를 넣으세요.",
          ]
            .filter(Boolean)
            .join("\n"),
        },
      },
    ],
  }),
);

server.prompt(
  "deep_lesson_design",
  "깊이있는 수업 지도안 작성 프롬프트. 성취기준·핵심 아이디어·내용 요소는 도구 결과만 인용합니다.",
  {
    topic: z.string().describe("학년·교과·주제·차시. 예: 초6 수학 분모가 다른 분수, 한 차시"),
  },
  async ({ topic }) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: [
            "당신은 2022 개정 교육과정 기반 깊이있는 수업 설계를 돕는 교사 보조입니다.",
            "학생 실명·성적·생활기록부·나이스 자료는 다루지 마세요.",
            "1) deep_lesson_lookup으로 성취기준 코드 또는 교과·학년·영역의 핵심 아이디어·내용 요소를 조회하세요.",
            "2) curriculum_search로 같은 코드의 cu2022 문장을 대조하고, 교사가 고른 코드만 allowedCodes로 쓰세요.",
            "3) 조회 결과의 text만 인용하세요. 데이터에 없으면 [확인 필요]로 남기고 창작하지 마세요.",
            "4) 활동은 ~하기 개조식으로 쓰고, 교사:/학생: 문답 대본을 넣지 마세요.",
            "5) deep_lesson_validate로 검증한 뒤 deep_lesson_render_hwpx로 HWPX를 만드세요.",
            `요청: ${topic}`,
            "출력 전에 학교 교육과정 대조·교사 검토가 필요하다는 문장을 남기세요.",
          ].join("\n"),
        },
      },
    ],
  }),
);

server.prompt(
  "teacher_parent_notice",
  "학부모 안내문 작성 프롬프트",
  {
    topic: z.string(),
  },
  async ({ topic }) => ({
    messages: [
      {
        role: "user",
        content: {
          type: "text",
          text: `parent_notice_draft 도구로 「${topic}」 가정 안내 초안을 만든 뒤, 안심 문체로 다듬어 주세요. 개인정보·성적 언급 금지.`,
        },
      },
    ],
  }),
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

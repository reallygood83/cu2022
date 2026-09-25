import type { SchoolLevel, Standard } from "./types.js";
import { loadDataset, matchLevel } from "./data.js";
import { isTruncatedSuspect } from "./quality.js";
import { highCoursePrefix, inferHighCourseFromQuery } from "./highCourses.js";

/** 질의에서 교과 힌트 추론 (UI가 수학으로 고정하면 짬뽕 발생 → 호출측에서도 추론 사용) */
export function inferSubjectFromQuery(query: string): string | undefined {
  const q = query.trim();
  if (!q) return undefined;
  // 더 구체적인 패턴을 먼저
  const rules: Array<{ test: RegExp; subject: string }> = [
    { test: /체육|스포츠|운동\s*기능|건강\s*체력|야구|축구|농구|배구|피구|발야구|티볼|네트형|영역형|경쟁\s*게임|게임\s*활동/, subject: "체육" },
    { test: /수학|분수|소수|연산|도형|확률|통계|방정식|함수|측정/, subject: "수학" },
    { test: /국어|독해|작문|문학|매체\s*언어|읽기|쓰기|말하기|듣기/, subject: "국어" },
    { test: /영어|English|어휘|listening|reading/i, subject: "영어" },
    { test: /과학|실험|광합성|물질|에너지|지구|생명|혼합물/, subject: "과학" },
    { test: /사회|역사|지리|시민|경제|정치|일반사회/, subject: "사회" },
    { test: /음악|가창|기악|창작\s*국악/, subject: "음악" },
    { test: /미술|그리기|조소|디자인\s*표현/, subject: "미술" },
    { test: /실과/, subject: "실과" },
    { test: /도덕|인성|배려|정의/, subject: "도덕" },
  ];
  for (const rule of rules) {
    if (rule.test.test(q)) return rule.subject;
  }
  // "OO교과" 패턴
  const match = q.match(/([가-힣]{2,8})\s*교과/);
  if (match) {
    const subject = match[1].replace(/(과|교육)$/, "") || match[1];
    if (subject === "정보" || subject === "기술" || subject === "가정") return undefined;
    return subject;
  }
  return undefined;
}

/** Simple Korean-friendly scoring */
export function searchStandards(opts: {
  query: string;
  schoolLevel?: SchoolLevel;
  subject?: string;
  /** 고교 과목 필터 (예: 미적분Ⅰ, 확률과 통계, 화법과 언어) */
  course?: string;
  limit?: number;
}): Array<Standard & { score: number }> {
  const dataset = loadDataset();
  const query = opts.query.trim();
  const limit = Math.min(opts.limit ?? 10, 50);
  if (!query) return [];

  // 명시 과목 필터 (공백 무시 부분 일치)
  const courseFilter = opts.course?.replace(/\s+/g, "") || undefined;
  // 질의에서 고교 선택과목 추론 (예: "미적분 수열의 극한" → 미적분Ⅰ·Ⅱ)
  const inferredCourse = courseFilter ? undefined : inferHighCourseFromQuery(query);
  const inferredPrefixes = inferredCourse
    ? new Set(inferredCourse.prefixes)
    : undefined;

  // 과목명 추론(예: 현대사회와 윤리 → 도덕)이 광역 교과 추론보다 구체적이므로 우선
  const subject =
    opts.subject?.trim() ||
    inferredCourse?.subject ||
    inferSubjectFromQuery(query) ||
    undefined;

  const matchCourse = (standard: Standard): boolean => {
    if (!courseFilter) return true;
    if (!standard.course) return false;
    const course = standard.course.replace(/\s+/g, "");
    return course.includes(courseFilter) || courseFilter.includes(course);
  };

  // exact code
  const exact = dataset.standards.filter(
    (standard) =>
      matchLevel(standard, opts.schoolLevel) &&
      (!subject || standard.subject.includes(subject)) &&
      (standard.code === query ||
        standard.code.replace(/\s+/g, "") === query.replace(/\s+/g, "")),
  );
  if (exact.length) {
    return exact.slice(0, limit).map((standard) => ({ ...standard, score: 100 }));
  }

  const tokens = tokenize(query);
  const scored: Array<Standard & { score: number }> = [];

  for (const standard of dataset.standards) {
    if (!matchLevel(standard, opts.schoolLevel)) continue;
    if (subject && !standard.subject.includes(subject)) continue;
    if (!matchCourse(standard)) continue;

    let score = 0;
    const hay = `${standard.code} ${standard.text} ${standard.subject} ${standard.course ?? ""} ${standard.domain ?? ""} ${standard.gradeBand ?? ""}`;
    const hayNorm = hay.toLowerCase();

    if (standard.code.includes(query) || query.includes(standard.code)) score += 40;
    for (const token of tokens) {
      if (!token) continue;
      // 검색 노이즈 토큰 (문서 유형 단어)은 약한 가중치
      const weak = /^(지도안|수업안|과정안|작성|위한|짜리|관련|대해|대한|있는|하는|하기)$/.test(token);
      if (standard.text.includes(token)) score += weak ? 2 : 8;
      if (standard.subject.includes(token) || token.includes(standard.subject)) score += 10;
      // 과목명 토큰 매치: 1음절 토큰·교과명과 동일한 과목명은 제외 (초·중 검색 오염 방지)
      if (
        standard.course &&
        !weak &&
        token.length >= 2 &&
        standard.course !== standard.subject &&
        (standard.course.includes(token) ||
          token.includes(standard.course.replace(/\s+/g, "")))
      ) {
        score += 6;
      }
      if (standard.domain?.includes(token)) score += 4;
      if (standard.code.includes(token)) score += 10;
      if (hayNorm.includes(token.toLowerCase())) score += weak ? 0 : 2;
    }
    // 교과 명시 시 해당 교과 가산
    if (subject && standard.subject.includes(subject)) score += 14;
    // 고교 선택과목 매칭 가산 (질의에서 과목명 추론 성공 시)
    if (inferredPrefixes) {
      const prefix = highCoursePrefix(standard.code);
      if (prefix && inferredPrefixes.has(prefix)) score += 35;
      // 같은 과목명이지만 다른 접두(예: 미적분Ⅰ vs Ⅱ)는 courses 목록으로 커버됨
    }
    // 명시 과목 필터 통과 시 가산
    if (courseFilter && standard.course) score += 20;
    // grade hints
    if (/초|elem/i.test(query) && standard.schoolLevel === "elementary") score += 3;
    if (/중|middle/i.test(query) && standard.schoolLevel === "middle") score += 3;
    if (/고|high/i.test(query) && standard.schoolLevel === "high") score += 3;
    if (/6학년|초6/.test(query) && (standard.gradeBand?.includes("6") || standard.code.startsWith("6")))
      score += 6;
    if (/5학년|초5/.test(query) && (standard.gradeBand?.includes("5") || standard.code.startsWith("6")))
      score += 5;
    if (/4학년|초4/.test(query) && (standard.gradeBand?.includes("4") || standard.code.startsWith("4")))
      score += 5;
    // 주제 특화 가산
    if (/분수/.test(query) && standard.text.includes("분수")) score += 12;
    if (/소수/.test(query) && standard.text.includes("소수")) score += 12;
    if (/나눗셈/.test(query) && standard.text.includes("나눗셈")) score += 12;
    if (
      /야구|발야구|티볼|축구|농구|배구|피구|스포츠|게임/.test(query) &&
      /스포츠|게임|경쟁|기술형|전략형|영역형|네트형/.test(standard.text + (standard.domain ?? ""))
    ) {
      score += 18;
    }
    if (/체육/.test(query) && standard.subject.includes("체육")) score += 10;

    // PDF 잘림·전문교과 노이즈: 완전 문장 우선
    if (isTruncatedSuspect(standard)) score -= 15;
    if (standard.subject === "전문교과" && !/전문|특성화|마이스터/.test(query)) score -= 8;
    if (standard.repair) score += 2;

    // 교과 불일치 페널티 (추론/명시 교과가 있는데 다른 교과 히트)
    if (subject && !standard.subject.includes(subject)) score -= 30;

    if (score > 0) scored.push({ ...standard, score });
  }

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      Number(isTruncatedSuspect(a)) - Number(isTruncatedSuspect(b)) ||
      a.code.localeCompare(b.code, "ko"),
  );
  return scored.slice(0, limit);
}

function tokenize(query: string): string[] {
  const parts = query
    .split(/[\s,./|·]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 1);
  // hangul words 2+
  const hangul = query.match(/[가-힣]{2,}/g) ?? [];
  // 복합어 분해: 체육교과 → 체육, 교과 / 야구형 → 야구
  const expanded: string[] = [];
  for (const word of hangul) {
    expanded.push(word);
    if (word.endsWith("교과") && word.length > 2) expanded.push(word.slice(0, -2));
    if (word.endsWith("형") && word.length > 2) expanded.push(word.slice(0, -1));
    if (word.endsWith("짜리") && word.length > 2) expanded.push(word.slice(0, -2));
  }
  // 주요 교과·주제 키워드가 부분 문자열로 있으면 토큰 추가
  for (const key of [
    "체육", "수학", "국어", "영어", "과학", "사회", "음악", "미술", "실과", "기술", "가정", "정보", "도덕",
    "야구", "축구", "농구", "배구", "피구", "스포츠", "게임", "분수", "소수", "나눗셈",
  ]) {
    if (query.includes(key)) expanded.push(key);
  }
  return [...new Set([...parts, ...hangul, ...expanded])];
}

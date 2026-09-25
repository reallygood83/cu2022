import { closeSync, existsSync, fstatSync, openSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Dataset, SchoolLevel, Standard } from "./types.js";
import { isTruncatedSuspect } from "./quality.js";
import {
  highCourseFor,
  highCoursePrefix,
} from "./highCourses.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

function resolveDataPath(): string {
  if (process.env.CU2022_DATA_PATH && existsSync(process.env.CU2022_DATA_PATH)) {
    return process.env.CU2022_DATA_PATH;
  }
  // package root /data/standards.json (dist/../data)
  const candidates = [
    join(__dirname, "..", "data", "standards.json"),
    join(process.cwd(), "data", "standards.json"),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(
    "standards.json not found. Set CU2022_DATA_PATH or run npm run build:data",
  );
}

type DatasetCache = Readonly<{
  path: string;
  dev: bigint;
  ino: bigint;
  size: bigint;
  mtimeNs: bigint;
  ctimeNs: bigint;
  data: Dataset;
}>;

let cache: DatasetCache | null = null;

export function loadDataset(): Dataset {
  const path = resolveDataPath();
  const descriptor = openSync(path, "r");
  try {
    const file = fstatSync(descriptor, { bigint: true });
    if (
      cache &&
      cache.path === path &&
      cache.dev === file.dev &&
      cache.ino === file.ino &&
      cache.size === file.size &&
      cache.mtimeNs === file.mtimeNs &&
      cache.ctimeNs === file.ctimeNs
    ) {
      return cache.data;
    }

    const ds = JSON.parse(readFileSync(descriptor, "utf8")) as Dataset;
    enrichHighCourses(ds);
    cache = {
      path,
      dev: file.dev,
      ino: file.ino,
      size: file.size,
      mtimeNs: file.mtimeNs,
      ctimeNs: file.ctimeNs,
      data: ds,
    };
    return ds;
  } finally {
    closeSync(descriptor);
  }
}

/**
 * 고교 성취기준에 선택과목 정보(course/courseType)를 부여하고
 * 접두 기반으로 오분류된 교과를 교정한다.
 * (예: 12현윤 '기타'→'도덕', 12독작 '제2외국어'→'국어')
 * 번들 데이터 재빌드 없이 로드 시점에 결정론적으로 수행.
 */
function enrichHighCourses(ds: Dataset): void {
  for (const s of ds.standards) {
    if (s.schoolLevel !== "high" || s.subject === "전문교과") continue;
    const info = highCourseFor(s.code, s.sourceFile, s.text);
    if (!info) continue;
    if (info.course) s.course = info.course;
    s.courseType = info.track;
    if (info.subject) s.subject = info.subject;
  }
}

export function schoolLevelLabel(level: string): string {
  if (level === "elementary") return "초등";
  if (level === "middle") return "중등";
  if (level === "high") return "고등";
  return level;
}

export function matchLevel(
  s: Standard,
  level: SchoolLevel | undefined,
): boolean {
  if (!level || level === "all") return true;
  return s.schoolLevel === level;
}

export function getByCode(code: string): Standard | undefined {
  const ds = loadDataset();
  const norm = code.replace(/\s+/g, " ").trim();
  return (
    ds.standards.find((s) => s.code === norm) ||
    ds.standards.find((s) => s.code.replace(/\s+/g, "") === norm.replace(/\s+/g, ""))
  );
}

export function listSubjects(schoolLevel?: SchoolLevel): Array<{
  schoolLevel: string;
  subject: string;
  count: number;
}> {
  const ds = loadDataset();
  const map = new Map<string, number>();
  for (const s of ds.standards) {
    if (!matchLevel(s, schoolLevel)) continue;
    const k = `${s.schoolLevel}::${s.subject}`;
    map.set(k, (map.get(k) ?? 0) + 1);
  }
  return [...map.entries()]
    .map(([k, count]) => {
      const [schoolLevel, subject] = k.split("::");
      return { schoolLevel, subject, count };
    })
    .sort((a, b) => a.schoolLevel.localeCompare(b.schoolLevel) || b.count - a.count);
}

/** 고교 과목(공통·선택·계열) 목록과 건수 */
export function listCourses(subject?: string): Array<{
  course: string;
  subject: string;
  courseType: string;
  count: number;
  codePrefix: string;
}> {
  const ds = loadDataset();
  const map = new Map<
    string,
    { course: string; subject: string; courseType: string; count: number; codePrefix: string }
  >();
  for (const s of ds.standards) {
    if (s.schoolLevel !== "high" || !s.course) continue;
    if (subject && !s.subject.includes(subject)) continue;
    const prefix = highCoursePrefix(s.code) ?? "";
    const k = `${s.course}::${s.courseType ?? ""}`;
    const e = map.get(k);
    if (e) e.count += 1;
    else
      map.set(k, {
        course: s.course,
        subject: s.subject,
        courseType: s.courseType ?? "",
        count: 1,
        codePrefix: prefix,
      });
  }
  const trackOrder: Record<string, number> = {
    공통: 0,
    일반선택: 1,
    진로선택: 2,
    융합선택: 3,
    "전문(계열)": 4,
  };
  return [...map.values()].sort(
    (a, b) =>
      a.subject.localeCompare(b.subject, "ko") ||
      (trackOrder[a.courseType] ?? 9) - (trackOrder[b.courseType] ?? 9) ||
      a.course.localeCompare(b.course, "ko"),
  );
}

export function stats() {
  return loadDataset().meta;
}

/** 데이터 품질 요약 + 샘플 (한계 투명 공개) */
export function qualityReport(limitSamples = 10) {
  const ds = loadDataset();
  const byLevel = { elementary: 0, middle: 0, high: 0 };
  const truncByLevel = { elementary: 0, middle: 0, high: 0 };
  const truncBySubject = new Map<string, number>();
  const samples: Array<{
    code: string;
    schoolLevel: string;
    subject: string;
    text: string;
  }> = [];

  for (const s of ds.standards) {
    byLevel[s.schoolLevel] += 1;
    if (isTruncatedSuspect(s)) {
      truncByLevel[s.schoolLevel] += 1;
      truncBySubject.set(
        s.subject,
        (truncBySubject.get(s.subject) ?? 0) + 1,
      );
      if (
        samples.length < limitSamples &&
        s.schoolLevel === "high" &&
        s.subject !== "전문교과"
      ) {
        samples.push({
          code: s.code,
          schoolLevel: s.schoolLevel,
          subject: s.subject,
          text: s.text,
        });
      }
    }
  }

  const high = byLevel.high || 1;
  return {
    meta: ds.meta.quality ?? null,
    repair: ds.meta.repair ?? null,
    version: ds.meta.version,
    counts: {
      byLevel,
      truncatedByLevel: truncByLevel,
      highCompletePct: Number(
        (((high - truncByLevel.high) / high) * 100).toFixed(2),
      ),
      truncatedBySubjectTop: [...truncBySubject.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 12)
        .map(([subject, count]) => ({ subject, count })),
    },
    samplesTruncatedGeneral: samples,
    mitigation: [
      "검색 시 truncated_suspect 감점, 전문교과 기본 감점",
      "lesson_pack은 완전 문장 우선 선정 + qualityWarning",
      "lesson_pack_validate로 창작 코드 차단",
      "멀티소스 복구(wiki/official_md/pdf) 결과는 repair 필드로 표시",
    ],
  };
}

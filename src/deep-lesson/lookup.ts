/**
 * TypeScript port of Lily-Yu-Kor/deep-lessonplan-hwpx lookup.py (MIT).
 * 핵심 아이디어·내용 요소·성취기준은 data/deep-curriculum JSON에 있는 문구만 반환한다.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const CATS = [
  ["지식·이해", "knowledge"],
  ["과정·기능", "skills"],
  ["가치·태도", "values"],
] as const;

const ALIASES: Record<string, string> = {
  국어: "국어",
  도덕: "도덕",
  사회: "사회",
  역사: "역사",
  수학: "수학",
  과학: "과학",
  실과: "실과(기술·가정)",
  기술가정: "실과(기술·가정)",
  "기술·가정": "실과(기술·가정)",
  기가: "실과(기술·가정)",
  "실과(기술·가정)": "실과(기술·가정)",
  실과_기술가정: "실과(기술·가정)",
  정보: "정보",
  체육: "체육",
  음악: "음악",
  미술: "미술",
  영어: "영어",
  바른생활: "바른 생활",
  "바른 생활": "바른 생활",
  슬기로운생활: "슬기로운 생활",
  "슬기로운 생활": "슬기로운 생활",
  즐거운생활: "즐거운 생활",
  "즐거운 생활": "즐거운 생활",
};

const BANDS = ["초1~2", "초3~4", "초5~6", "중1~3"];

export class LookupExit extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LookupExit";
  }
}

type Json = Record<string, unknown>;

let cache: Map<string, Json> | null = null;

export function deepCurriculumDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.CU2022_DEEP_CURRICULUM_PATH,
    join(here, "..", "..", "data", "deep-curriculum"),
    join(process.cwd(), "data", "deep-curriculum"),
  ].filter((p): p is string => Boolean(p));
  return candidates[0]!;
}

function sq(t: string | null | undefined): string {
  return String(t ?? "").replace(/\s+/g, "");
}

export function loadAll(): Map<string, Json> {
  if (cache) return cache;
  const dir = deepCurriculumDir();
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  const map = new Map<string, Json>();
  for (const name of files) {
    const data = JSON.parse(readFileSync(join(dir, name), "utf8")) as Json;
    map.set(String(data.subject), data);
  }
  cache = map;
  return map;
}

export function resetCurriculumCache(): void {
  cache = null;
}

function normSubject(s: string | null | undefined): string {
  if (!s) throw new LookupExit("--subject 또는 --code 필요");
  const key = sq(s);
  for (const [alias, value] of Object.entries(ALIASES)) {
    if (sq(alias) === key) return value;
  }
  for (const name of loadAll().keys()) {
    if (sq(name).includes(key)) return name;
  }
  throw new LookupExit(`알 수 없는 교과: ${s} (가능: ${[...loadAll().keys()].join(", ")})`);
}

function normGrade(g: string | null | undefined): string | null {
  if (!g) return null;
  const t = sq(g);
  if (BANDS.includes(t)) return t;
  const mid = t.startsWith("중") || t.includes("중학");
  if (t.startsWith("고") || t.includes("고등")) {
    throw new LookupExit("고등학교 선택 과목은 로컬 데이터에 없음 → [확인 필요] 처리 또는 원문 확인");
  }
  if (mid) return "중1~3";
  const m = /(\d)/.exec(t);
  if (!m) throw new LookupExit(`학년을 해석할 수 없음: ${g}`);
  const n = Number(m[1]);
  const band = ({ 1: "초1~2", 2: "초1~2", 3: "초3~4", 4: "초3~4", 5: "초5~6", 6: "초5~6" } as Record<number, string>)[n];
  if (!band) throw new LookupExit(`학년 범위 밖: ${g}`);
  return band;
}

function bandOfCode(code: string): string | null {
  const m = /^(\d{1,2})/.exec(code);
  if (!m) return null;
  return ({ "2": "초1~2", "4": "초3~4", "6": "초5~6", "9": "중1~3" } as Record<string, string>)[m[1]!] ?? null;
}

export function normCode(c: string | null | undefined): string {
  const stripped = String(c ?? "").replace(/[[\]\s]/g, "");
  return stripped.replace(/[–−‐]/g, "-");
}

function pyRound(n: number): number {
  const sign = n < 0 ? -1 : 1;
  const a = Math.abs(n);
  const floor = Math.floor(a);
  const frac = a - floor;
  if (Math.abs(frac - 0.5) < 1e-9) return sign * (floor % 2 === 0 ? floor : floor + 1);
  return sign * Math.floor(a + 0.5);
}

function round2(n: number): number {
  return pyRound(n * 100) / 100;
}

function bigrams(t: string): Set<string> {
  const cleaned = t.replace(/[^\p{L}\p{N}_]/gu, "");
  const set = new Set<string>();
  for (let i = 0; i < cleaned.length - 1; i++) set.add(cleaned.slice(i, i + 2));
  return set;
}

function asRecord(v: unknown): Json {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {};
}

function asArray(v: unknown): Json[] {
  return Array.isArray(v) ? (v as Json[]) : [];
}

function domainByName(data: Json, name: string | null | undefined): Json | null {
  if (!name) return null;
  const domains = asArray(data.domains);
  for (const dm of domains) {
    if (sq(String(dm.name)) === sq(name) || sq(name) === String(dm.no)) return dm;
  }
  for (const dm of domains) {
    if (sq(name).includes(sq(String(dm.name))) || sq(String(dm.name)).includes(sq(name))) return dm;
  }
  return null;
}

function inferDomain(data: Json, band: string | null, block: Json): Array<[number, Json]> {
  const standards = asArray(block.standards);
  const stds = standards.map((s) => bigrams(`${String(block.domain ?? "")} ${String(s.text ?? "")}`));
  const ranked: Array<[number, Json]> = [];
  for (const dm of asArray(data.domains)) {
    const cats = asRecord(asRecord(dm.content_elements)[band ?? ""]);
    const items: Array<Set<string>> = [];
    for (const cat of ["지식·이해", "과정·기능"]) {
      for (const it of asArray(cats[cat])) {
        const grams = bigrams(String(it.text ?? ""));
        if (grams.size >= 2) items.push(grams);
      }
    }
    if (!items.length || !stds.length) continue;
    let sc = 0;
    for (const q of stds) {
      let best = 0;
      for (const b of items) {
        let inter = 0;
        for (const g of q) if (b.has(g)) inter++;
        best = Math.max(best, inter / b.size);
      }
      sc += best;
    }
    ranked.push([round2(sc / stds.length), dm]);
  }
  ranked.sort((a, b) => b[0] - a[0]);
  return ranked;
}

function itemOut(it: Json): Json {
  const o: Json = { text: it.text, source: it.source };
  for (const k of ["sub", "span", "needs_review", "review_reason"]) {
    if (it[k]) o[k] = it[k];
  }
  return o;
}

function findCode(code: string): { subject: string | null; block: Json | null; standard: Json | null } {
  const normalized = normCode(code);
  for (const [subject, data] of loadAll()) {
    for (const block of asArray(data.standard_blocks)) {
      for (const standard of asArray(block.standards)) {
        if (standard.code === normalized) return { subject, block, standard };
      }
    }
  }
  return { subject: null, block: null, standard: null };
}

function truthyPick(source: Json, keys: string[]): Json {
  const out: Json = {};
  for (const key of keys) {
    if (source[key]) out[key] = source[key];
  }
  return out;
}

export interface LookupArgs {
  subject?: string | null;
  grade?: string | null;
  domain?: string | null;
  code?: string | null;
}

export function lookupCurriculum(args: LookupArgs): Json {
  let subject = args.subject ?? null;
  const grade = args.grade ?? null;
  const domain = args.domain ?? null;
  const code = args.code ?? null;
  const res: Json = {
    query: { subject, grade, domain, code },
    notes: [] as string[],
  };
  const notes = res.notes as string[];
  let block: Json | null = null;
  let standard: Json | null = null;
  let band: string | null = null;
  if (code) {
    const found = findCode(code);
    block = found.block;
    standard = found.standard;
    if (!standard || !found.subject) {
      res.error = `로컬 데이터에 성취기준 ${normCode(code)} 없음 → cu2022로 확인하거나 [확인 필요]`;
      return res;
    }
    if (subject && normSubject(subject) !== found.subject) {
      notes.push(`코드 ${String(standard.code)}는 ${found.subject} 성취기준이다(요청 교과 ${subject}).`);
    }
    subject = found.subject;
    band = (standard.grade_band as string | undefined) || bandOfCode(String(standard.code));
    if (grade && normGrade(grade) !== band) notes.push(`코드 학년군 ${band}를 우선함(요청 ${grade}).`);
  } else {
    subject = normSubject(subject);
    band = normGrade(grade);
  }
  if (!subject) throw new LookupExit("--subject 또는 --code 필요");
  const data = loadAll().get(subject);
  if (!data) throw new LookupExit(`알 수 없는 교과: ${subject}`);
  res.subject = subject;
  res.grade_band = band;
  res.curriculum = data.curriculum;
  res.book = data.book;
  res.source_file = data.source_file;
  if (band == null && asArray(data.domains).length) {
    const bands = [
      ...new Set(asArray(data.domains).flatMap((dm) => Object.keys(asRecord(dm.content_elements)))),
    ].sort((a, b) => (BANDS.includes(a) ? BANDS.indexOf(a) : 9) - (BANDS.includes(b) ? BANDS.indexOf(b) : 9));
    if (bands.length === 1) {
      band = bands[0]!;
      res.grade_band = band;
    }
  }
  let dm = domainByName(data, domain);
  if (domain && !dm) {
    notes.push(`영역 '${domain}'을 찾지 못함. 가능한 영역: ${asArray(data.domains).map((x) => x.name).join(", ")}`);
  }
  if (block && !dm) {
    if (block.heading_kind === "영역") dm = domainByName(data, String(block.domain ?? ""));
    else {
      const ranked = inferDomain(data, band, block);
      res.unit = block.domain;
      if (ranked.length) {
        dm = ranked[0]![1];
        res.domain_inferred = {
          domain: dm.name,
          score: ranked[0]![0],
          candidates: ranked.slice(0, 3).map(([score, item]) => ({ domain: item.name, score })),
          note:
            "이 교과는 성취기준이 영역이 아닌 학년군별 단원으로 묶여 있어, 내용 요소와 글자 겹침으로 영역을 추정함. 후보를 보고 맞는 영역을 --domain 으로 지정할 것",
        };
      }
    }
  }
  if (!dm && asArray(data.domains).length === 1) dm = asArray(data.domains)[0]!;
  const doms = dm ? [dm] : asArray(data.domains);
  const domains: Json[] = [];
  for (const x of doms) {
    const o: Json = {
      no: x.no,
      name: x.name,
      source: x.source ?? null,
      core_ideas: asArray(x.core_ideas).map(itemOut),
    };
    if (band) {
      const rawCe = asRecord(x.content_elements)[band];
      const ceEmpty =
        rawCe == null ||
        (typeof rawCe === "object" && !Array.isArray(rawCe) && Object.keys(rawCe as object).length === 0);
      const content: Json = {};
      for (const [cat] of CATS) content[cat] = asArray(asRecord(rawCe)[cat]).map(itemOut);
      o.content_elements = content;
      if (ceEmpty) o.notes = [`${band} 내용 요소 없음(이 영역은 해당 학년군 칸이 비어 있거나 '-')`];
    } else {
      const byBand: Json = {};
      for (const [b, value] of Object.entries(asRecord(x.content_elements))) {
        const row: Json = {};
        for (const [cat] of CATS) row[cat] = asArray(asRecord(value)[cat]).map(itemOut);
        byBand[b] = row;
      }
      o.content_elements_by_band = byBand;
    }
    domains.push(o);
  }
  res.domains = domains;
  const blocks: Json[] = [];
  for (const bl of asArray(data.standard_blocks)) {
    if (block && bl !== block) continue;
    const stds = asArray(bl.standards).filter((s) => !band || (s.grade_band || bandOfCode(String(s.code))) === band);
    if (!stds.length) continue;
    if (!block && dm && bl.heading_kind === "영역" && sq(String(bl.domain)) !== sq(String(dm.name))) continue;
    blocks.push({
      grade_heading: bl.grade_heading ?? null,
      section: bl.section ?? null,
      heading: bl.domain,
      heading_kind: bl.heading_kind ?? null,
      standards: stds.map((s) =>
        truthyPick(s, ["code", "text", "grade_band", "subtopic", "source", "explanation", "needs_review", "review_reason"]),
      ),
      explanations: bl.explanations,
      considerations: bl.considerations,
      extras: bl.extras || {},
      source: bl.source ?? null,
    });
  }
  res.standard_blocks = blocks;
  if (standard) {
    res.standard = truthyPick(standard, ["code", "text", "grade_band", "source", "explanation", "needs_review", "review_reason"]);
  }
  return res;
}

export function searchCurriculum(subject: string | null | undefined, keyword: string, grade?: string | null): Json[] {
  const band = grade ? normGrade(grade) : null;
  const subjects = subject ? [normSubject(subject)] : [...loadAll().keys()];
  const key = sq(keyword);
  const hits: Json[] = [];
  for (const sj of subjects) {
    const data = loadAll().get(sj)!;
    for (const dm of asArray(data.domains)) {
      for (const ci of asArray(dm.core_ideas)) {
        if (sq(String(ci.text)).includes(key)) {
          hits.push({ subject: sj, kind: "핵심 아이디어", domain: dm.name, ...itemOut(ci) });
        }
      }
      for (const [b, cats] of Object.entries(asRecord(dm.content_elements))) {
        if (band && b !== band) continue;
        for (const [cat, items] of Object.entries(asRecord(cats))) {
          for (const it of asArray(items)) {
            if (sq(String(it.text)).includes(key)) {
              hits.push({ subject: sj, kind: `내용 요소/${cat}`, domain: dm.name, band: b, ...itemOut(it) });
            }
          }
        }
      }
    }
    for (const bl of asArray(data.standard_blocks)) {
      for (const s of asArray(bl.standards)) {
        if (band && (s.grade_band || bandOfCode(String(s.code))) !== band) continue;
        if (sq(String(s.text)).includes(key) || key === sq(String(s.code))) {
          hits.push({
            subject: sj,
            kind: "성취기준",
            code: s.code,
            text: s.text,
            heading: bl.domain,
            source: s.source,
          });
        }
      }
      const pairs: Array<[string, unknown]> = [
        ["성취기준 해설", bl.explanations],
        ["적용 시 고려 사항", bl.considerations],
      ];
      for (const [kind, arr] of pairs) {
        for (const e of asArray(arr)) {
          const codes = Array.isArray(e.codes) ? (e.codes as string[]) : [];
          const bandOk = !band || codes.some((c) => bandOfCode(c) === band) || codes.length === 0;
          if (sq(String(e.text)).includes(key) && bandOk) {
            hits.push({ subject: sj, kind, heading: bl.domain, text: e.text, source: e.source });
          }
        }
      }
    }
  }
  return hits;
}

export function listCurriculum(subject?: string | null): Json[] {
  const rows: Json[] = [];
  for (const [sj, data] of loadAll()) {
    if (subject && sj !== normSubject(subject)) continue;
    const bands = [
      ...new Set(asArray(data.domains).flatMap((dm) => Object.keys(asRecord(dm.content_elements)))),
    ].sort((a, b) => (BANDS.includes(a) ? BANDS.indexOf(a) : 9) - (BANDS.includes(b) ? BANDS.indexOf(b) : 9));
    rows.push({
      subject: sj,
      gradeBands: bands,
      domains: asArray(data.domains).map((dm) => ({ no: dm.no, name: dm.name })),
    });
  }
  return rows;
}

export function annexFunctions(keyword?: string | null): Json {
  const annex = asRecord(loadAll().get("영어")?.annex2_communicative_functions);
  let functions = asArray(annex.functions);
  if (keyword) {
    const key = sq(keyword).toLowerCase();
    functions = functions.filter((f) => {
      if (sq(String(f.name)).toLowerCase().includes(key)) return true;
      const examples = Array.isArray(f.examples) ? f.examples : [];
      return examples.some((e) => sq(String(e)).toLowerCase().includes(key));
    });
  }
  return { title: annex.title, note: annex.note, functions };
}

export function toRenderFragment(res: Json): Json {
  const out: Json = {
    meta: { subject: res.subject ?? null, domain: null },
    coreIdeas: [] as string[],
    standards: [] as Json[],
    contentElements: { knowledge: [] as string[], skills: [] as string[], values: [] as string[] },
    sources: {} as Json,
  };
  const pages = new Set<number>();
  const domains = Array.isArray(res.domains) ? (res.domains as Json[]) : [];
  const first = domains[0];
  if (first) {
    (out.meta as Json).domain = first.name;
    out.coreIdeas = asArray(first.core_ideas).map((c) => String(c.text));
    for (const c of asArray(first.core_ideas)) {
      const page = asRecord(c.source).pdf_page;
      if (typeof page === "number") pages.add(page);
    }
    for (const [cat, eng] of CATS) {
      for (const it of asArray(asRecord(first.content_elements)[cat])) {
        (out.contentElements as Json)[eng] = [
          ...((out.contentElements as Json)[eng] as string[]),
          String(it.text),
        ];
        const page = asRecord(it.source).pdf_page;
        if (typeof page === "number") pages.add(page);
      }
    }
  }
  const standard = asRecord(res.standard);
  if (standard.code) out.standards = [{ code: standard.code, text: standard.text }];
  const stdPages = [
    ...new Set(
      (Array.isArray(res.standard_blocks) ? (res.standard_blocks as Json[]) : []).flatMap((b) =>
        asArray(b.standards).map((s) => asRecord(s.source).pdf_page),
      ),
    ),
  ]
    .filter((p): p is number => typeof p === "number")
    .sort((a, b) => a - b);
  const src = String(res.source_file ?? "");
  const meta = out.meta as Json;
  const sources = out.sources as Json;
  const sortedPages = [...pages].sort((a, b) => a - b);
  sources.coreIdeas_contentElements =
    `교육부 고시 제2022-33호 ${String(res.book ?? "")} 내용 체계(${String(meta.domain)} 영역, ${String(res.grade_band)}) — ` +
    `원문 파일 '${src}' PDF ${sortedPages.join(", ")}쪽 (lookup.py 로컬 데이터)`;
  if (standard.code) {
    sources.standards =
      `${String(res.book ?? "")} 성취기준 [${String(standard.code)}] 원문 PDF ` +
      `${String(asRecord(standard.source).pdf_page)}쪽(로컬 데이터), cu2022와 대조 권장`;
  } else if (stdPages.length) {
    sources.standards = `${String(res.book ?? "")} 성취기준 원문 PDF ${stdPages.join(", ")}쪽`;
  }
  if (res.domain_inferred) sources.domain_note = asRecord(res.domain_inferred).note;
  return out;
}

function bestHit(
  hits: Array<[string, string | null, Json]>,
  wantDom: string[],
  wantBand: string | null,
): [string, string | null, Json] {
  let best = hits[0]!;
  let bestRank = -1;
  for (const hit of hits) {
    const rank = (wantDom.length === 0 || wantDom.includes(sq(hit[0])) ? 2 : 0) + (hit[1] == null || !wantBand || hit[1] === wantBand ? 1 : 0);
    if (rank > bestRank) {
      bestRank = rank;
      best = hit;
    }
  }
  return best;
}

export function verifyPlanPhrases(data: Json): { subject: string; items: Json[] } {
  const docs = [data, ...(Array.isArray(data.lessons) ? (data.lessons as Json[]) : [])];
  const meta = asRecord(data.meta);
  const subject = normSubject(typeof meta.subject === "string" ? meta.subject : null);
  const curriculum = loadAll().get(subject);
  if (!curriculum) throw new LookupExit(`알 수 없는 교과: ${subject}`);
  const wantDom = String(meta.domain ?? "")
    .split(/[,·/]/)
    .map((x) => sq(x))
    .filter(Boolean);
  let wantBand: string | null = null;
  try {
    wantBand = normGrade((meta.grade as string | undefined) || (meta.target as string | undefined) || null);
  } catch (err) {
    if (!(err instanceof LookupExit)) throw err;
    wantBand = null;
  }
  const pool: Record<string, Map<string, Array<[string, string | null, Json]>>> = {
    coreIdeas: new Map(),
    knowledge: new Map(),
    skills: new Map(),
    values: new Map(),
  };
  const push = (bucket: string, text: string, hit: [string, string | null, Json]) => {
    const map = pool[bucket]!;
    const key = sq(text);
    const list = map.get(key) ?? [];
    list.push(hit);
    map.set(key, list);
  };
  for (const dm of asArray(curriculum.domains)) {
    for (const c of asArray(dm.core_ideas)) push("coreIdeas", String(c.text), [String(dm.name), null, c]);
    for (const [band, cats] of Object.entries(asRecord(dm.content_elements))) {
      for (const [cat, eng] of CATS) {
        for (const it of asArray(asRecord(cats)[cat])) push(eng, String(it.text), [String(dm.name), band, it]);
      }
    }
  }
  const rep: Json[] = [];
  for (const doc of docs) {
    const fields: Array<[string, unknown]> = [];
    for (const x of Array.isArray(doc.coreIdeas) ? doc.coreIdeas : []) fields.push(["coreIdeas", x]);
    const ce = asRecord(doc.contentElements);
    for (const [, eng] of CATS) for (const x of Array.isArray(ce[eng]) ? (ce[eng] as unknown[]) : []) fields.push([eng, x]);
    for (const [key, raw] of fields) {
      const text = raw && typeof raw === "object" && !Array.isArray(raw) ? String((raw as Json).text ?? "") : String(raw);
      const hits = pool[key]?.get(sq(text));
      if (hits?.length) {
        const [dmn, band, it] = bestHit(hits, wantDom, wantBand);
        const warn: string[] = [];
        if (wantDom.length && !wantDom.includes(sq(dmn))) warn.push(`지정 영역(${String(meta.domain)})이 아닌 '${dmn}' 영역 문구`);
        if (band && wantBand && band !== wantBand) warn.push(`${wantBand}가 아닌 ${band} 칸 문구`);
        rep.push({
          field: key,
          text,
          ok: true,
          domain: dmn,
          band,
          warn,
          pdf_page: asRecord(it.source).pdf_page,
          needs_review: Boolean(it.needs_review),
        });
      } else {
        rep.push({
          field: key,
          text,
          ok: text.includes("[확인 필요]"),
          note: text.includes("[확인 필요]") ? "확인 필요 표시" : "로컬 데이터에 없는 문구",
        });
      }
    }
  }
  return { subject, items: rep };
}

/**
 * TypeScript port of Lily-Yu-Kor/deep-lessonplan-hwpx render.py (MIT).
 * 표 구조·색·글꼴·쪽 나눔을 원본과 같게 유지한다.
 * 골든 비교: scripts/deep-lesson-golden.mjs
 */
import { packageHwpx } from "./hwpx-zip.js";

const HWPUNIT_PER_MM = 7200 / 25.4;

function pyRound(n: number): number {
  const sign = n < 0 ? -1 : 1;
  const abs = Math.abs(n);
  const floor = Math.floor(abs);
  const frac = abs - floor;
  if (Math.abs(frac - 0.5) < 1e-9) return sign * (floor % 2 === 0 ? floor : floor + 1);
  return sign * Math.floor(abs + 0.5);
}

function mm(v: number): number {
  return pyRound(v * HWPUNIT_PER_MM);
}

export const PAGE_W = 59528;
export const PAGE_H = 84188;
export const MARGIN = {
  left: mm(15),
  right: mm(15),
  top: mm(10),
  bottom: mm(10),
  header: mm(8),
  footer: mm(8),
};
export const BODY_W = PAGE_W - MARGIN.left - MARGIN.right;
export const BODY_H = PAGE_H - MARGIN.top - MARGIN.bottom - MARGIN.header - MARGIN.footer;
export const TABLE_W = BODY_W - 40;
export const CELL_MX = 400;
export const CELL_MY = 220;
export const CONFIRM = "[확인 필요]";

export const METRICS = { PAGE_W, PAGE_H, MARGIN, BODY_W, BODY_H, TABLE_W, CELL_MX, CELL_MY };

const NS =
  'xmlns:ha="http://www.hancom.co.kr/hwpml/2011/app" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" ' +
  'xmlns:hp10="http://www.hancom.co.kr/hwpml/2016/paragraph" xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" ' +
  'xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" ' +
  'xmlns:hhs="http://www.hancom.co.kr/hwpml/2011/history" xmlns:hm="http://www.hancom.co.kr/hwpml/2011/master-page" ' +
  'xmlns:hpf="http://www.hancom.co.kr/schema/2011/hpf" xmlns:dc="http://purl.org/dc/elements/1.1/" ' +
  'xmlns:opf="http://www.idpf.org/2007/opf/" xmlns:ooxmlchart="http://www.hancom.co.kr/hwpml/2016/ooxmlchart" ' +
  'xmlns:hwpunitchar="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar" xmlns:epub="http://www.idpf.org/2007/ops" ' +
  'xmlns:config="urn:oasis:names:tc:opendocument:xmlns:config:1.0"';

interface Theme {
  title: string;
  head: string;
  label: string;
  accent: string;
  tag: string;
  line: string;
  strong: string;
}

const THEMES: Record<string, Theme> = {
  teal: { title: "#3DBDB0", head: "#7FD3CA", label: "#E4F5F2", accent: "#16998B", tag: "#4EC3B7", line: "#8A8A8A", strong: "#3DBDB0" },
  purple: { title: "#7E84D6", head: "#A2A6E3", label: "#E8E9F8", accent: "#5B61C4", tag: "#7E84D6", line: "#8A8A8A", strong: "#7E84D6" },
  mono: { title: "#595959", head: "#A6A6A6", label: "#EDEDED", accent: "#262626", tag: "#595959", line: "#7F7F7F", strong: "#404040" },
};

const LIFE_CONTEXTS = ["개인과 사회 공동의 행복", "정체성과 자기주도성", "보편적 사회복지", "포용력과 이해력", "공감과 상호 협력", "생태전환과 기후변화", "디지털 전환과 AI", "책임 있는 민주시민"];
const METHODS = ["협동학습", "탐구학습", "문제중심학습", "토의·토론학습", "프로젝트 학습", "거꾸로 학습", "블렌디드 러닝"];
const DIALOG_RE = /(^|[\s•·\-–(])(교사|학생|선생님|학생들|T|S|S\d|T\d)\s*[:：]/u;

type Json = Record<string, unknown>;

export function xmlEscape(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/>/g, "&gt;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

function isPyWord(ch: string): boolean {
  return ch === "_" || /[\p{L}\p{Nd}]/u.test(ch);
}

export function findCodes(text: string): string[] {
  const out: string[] = [];
  const re = /\d{1,2}[가-힣]{1,6}\d?\d{2}-\d{2}(?:-\d{2})?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    const start = match.index;
    const end = start + match[0].length;
    const before = start > 0 ? text[start - 1]! : "";
    const after = end < text.length ? text[end]! : "";
    if ((start === 0 || !isPyWord(before)) && (end === text.length || !isPyWord(after))) out.push(match[0]);
  }
  return out;
}

export function walkStrings(value: unknown, path = ""): Array<[string, string]> {
  if (typeof value === "string") return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((item, index) => walkStrings(item, `${path}[${index}]`));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => walkStrings(item, path ? `${path}.${key}` : key));
  }
  return [];
}

function textWidthEm(text: string): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (ch === " ") width += 0.3;
    else if (ch === "\t") width += 2;
    else if (code < 128) width += "il.,:;'|!()[]".includes(ch) ? 0.4 : "mwMW@".includes(ch) ? 0.75 : 0.56;
    else if (code >= 0x2000 && code <= 0x206f) width += 0.55;
    else width += 0.94 * 0.97;
  }
  return width;
}

function pyRepr(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (typeof value === "string") return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return Object.is(value, -0) ? "-0" : String(value);
  if (Array.isArray(value)) return `[${value.map(pyRepr).join(", ")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value).map(([key, item]) => `${pyRepr(key)}: ${pyRepr(item)}`).join(", ")}}`;
  }
  return String(value);
}

function asRecord(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

function asList(value: unknown): unknown[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function isEmpty(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === "string" || Array.isArray(value)) return value.length === 0;
  if (typeof value === "object") return Object.keys(value).length === 0;
  return false;
}

interface CharStyle {
  pt?: number;
  bold?: boolean;
  color?: string;
  shade?: string | null;
}

interface ParaStyle {
  align?: string;
  left?: number;
  indent?: number;
  prev?: number;
  nxt?: number;
  tab?: string;
  keep_next?: number;
  line?: number;
}

class Para {
  constructor(
    readonly runs: Array<[string, CharStyle]>,
    readonly pkw: ParaStyle,
    readonly pt: number,
  ) {}
}

class Styles {
  readonly font: string;
  readonly basePt: number;
  readonly linePct: number;
  readonly t: Theme;
  private readonly borders = new Map<string, string>();
  private readonly chars = new Map<string, string>();
  private readonly paras = new Map<string, string>();
  private readonly borderXml: string[] = [];
  private readonly charXml: string[] = [];
  private readonly paraXml: string[] = [];
  private readonly tabSets: number[][] = [];

  constructor(font: string, basePt: number, linePct: number, theme: string) {
    this.font = font;
    this.basePt = basePt;
    this.linePct = linePct;
    this.t = THEMES[theme] ?? THEMES.teal!;
    this.borderFill(null, ["NONE", "NONE", "NONE", "NONE"]);
    this.charPr();
    this.paraPr();
  }

  borderFill(fill: string | null, sides: string[], color?: string | null, widths?: string[] | null): string {
    const resolved = color || this.t.line;
    const widthList = widths ?? ["0.12 mm", "0.12 mm", "0.12 mm", "0.12 mm"];
    const key = JSON.stringify([fill, sides, resolved, widthList]);
    const cached = this.borders.get(key);
    if (cached) return cached;
    const id = String(this.borderXml.length + 1);
    const names = ["leftBorder", "rightBorder", "topBorder", "bottomBorder"];
    let xml =
      `<hh:borderFill id="${id}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">` +
      '<hh:slash type="NONE" Crooked="0" isCounter="0"/><hh:backSlash type="NONE" Crooked="0" isCounter="0"/>';
    names.forEach((name, index) => {
      const width = widthList[index] ?? "0.12 mm";
      const sideColor = width.startsWith("!") ? this.t.strong : resolved;
      xml += `<hh:${name} type="${sides[index]}" width="${width.replace(/^!+/, "")}" color="${sideColor}"/>`;
    });
    xml += '<hh:diagonal type="NONE" width="0.1 mm" color="#000000"/>';
    if (fill) xml += `<hc:fillBrush><hc:winBrush faceColor="${fill}" hatchColor="#999999" alpha="0"/></hc:fillBrush>`;
    xml += "</hh:borderFill>";
    this.borders.set(key, id);
    this.borderXml.push(xml);
    return id;
  }

  charPr(style: CharStyle = {}): string {
    const pt = style.pt || this.basePt;
    const bold = style.bold ?? false;
    const color = style.color ?? "#000000";
    const shade = style.shade ?? null;
    const key = JSON.stringify([pt, bold, color, shade]);
    const cached = this.chars.get(key);
    if (cached) return cached;
    const id = String(this.charXml.length);
    const height = pyRound(pt * 100);
    const xml =
      `<hh:charPr id="${id}" height="${height}" textColor="${color}" shadeColor="${shade || "none"}" ` +
      'useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1">' +
      '<hh:fontRef hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>' +
      '<hh:ratio hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/>' +
      '<hh:spacing hangul="-3" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>' +
      '<hh:relSz hangul="100" latin="100" hanja="100" japanese="100" other="100" symbol="100" user="100"/>' +
      '<hh:offset hangul="0" latin="0" hanja="0" japanese="0" other="0" symbol="0" user="0"/>' +
      (bold ? "<hh:bold/>" : "") +
      '<hh:underline type="NONE" shape="SOLID" color="#000000"/>' +
      '<hh:strikeout shape="NONE" color="#000000"/><hh:outline type="NONE"/>' +
      '<hh:shadow type="NONE" color="#B2B2B2" offsetX="10" offsetY="10"/></hh:charPr>';
    this.chars.set(key, id);
    this.charXml.push(xml);
    return id;
  }

  paraPr(style: ParaStyle = {}): string {
    const align = style.align ?? "JUSTIFY";
    const left = style.left ?? 0;
    const indent = style.indent ?? 0;
    const prev = style.prev ?? 0;
    const next = style.nxt ?? 0;
    const line = style.line ?? this.linePct;
    const tab = style.tab ?? "0";
    const keepNext = style.keep_next ?? 0;
    const key = JSON.stringify([align, left, indent, prev, next, line, tab, keepNext]);
    const cached = this.paras.get(key);
    if (cached) return cached;
    const id = String(this.paraXml.length);
    const margin = (mult: number) =>
      "<hh:margin>" +
      `<hc:intent value="${indent * mult}" unit="HWPUNIT"/><hc:left value="${left * mult}" unit="HWPUNIT"/>` +
      `<hc:right value="0" unit="HWPUNIT"/><hc:prev value="${prev * mult}" unit="HWPUNIT"/>` +
      `<hc:next value="${next * mult}" unit="HWPUNIT"/></hh:margin>` +
      `<hh:lineSpacing type="PERCENT" value="${line}" unit="HWPUNIT"/>`;
    const xml =
      `<hh:paraPr id="${id}" tabPrIDRef="${tab}" condense="0" fontLineHeight="0" snapToGrid="0" ` +
      'suppressLineNumbers="0" checked="0" textDir="LTR">' +
      `<hh:align horizontal="${align}" vertical="BASELINE"/>` +
      '<hh:heading type="NONE" idRef="0" level="0"/>' +
      '<hh:breakSetting breakLatinWord="KEEP_WORD" breakNonLatinWord="BREAK_WORD" widowOrphan="0" ' +
      `keepWithNext="${keepNext}" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>` +
      '<hh:autoSpacing eAsianEng="0" eAsianNum="0"/>' +
      '<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">' +
      margin(1) +
      "</hp:case><hp:default>" +
      margin(2) +
      "</hp:default></hp:switch>" +
      '<hh:border borderFillIDRef="1" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" ' +
      'connect="0" ignoreMargin="0"/></hh:paraPr>';
    this.paras.set(key, id);
    this.paraXml.push(xml);
    return id;
  }

  tabPr(positions: number[]): string {
    const normalized = positions.map((position) => Math.trunc(position));
    const existing = this.tabSets.findIndex((set) => set.length === normalized.length && set.every((value, index) => value === normalized[index]));
    if (existing >= 0) return String(existing + 1);
    this.tabSets.push(normalized);
    return String(this.tabSets.length);
  }

  headerXml(): string {
    let fonts = "";
    for (const lang of ["HANGUL", "LATIN", "HANJA", "JAPANESE", "OTHER", "SYMBOL", "USER"]) {
      fonts +=
        `<hh:fontface lang="${lang}" fontCnt="1"><hh:font id="0" face="${xmlEscape(this.font)}" type="TTF" isEmbedded="0">` +
        '<hh:typeInfo familyType="FCAT_GOTHIC" weight="5" proportion="0" contrast="0" strokeVariation="0" ' +
        'armStyle="0" letterform="0" midline="0" xHeight="0"/></hh:font></hh:fontface>';
    }
    let tabs = '<hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/>';
    this.tabSets.forEach((positions, index) => {
      tabs += `<hh:tabPr id="${index + 1}" autoTabLeft="0" autoTabRight="0">`;
      for (const pos of positions) {
        tabs +=
          '<hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">' +
          `<hh:tabItem pos="${pos}" type="LEFT" leader="NONE" unit="HWPUNIT"/></hp:case>` +
          `<hp:default><hh:tabItem pos="${pos * 2}" type="LEFT" leader="NONE"/></hp:default></hp:switch>`;
      }
      tabs += "</hh:tabPr>";
    });
    return (
      '<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>' +
      `<hh:head ${NS} version="1.4" secCnt="1">` +
      '<hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/>' +
      "<hh:refList>" +
      `<hh:fontfaces itemCnt="7">${fonts}</hh:fontfaces>` +
      `<hh:borderFills itemCnt="${this.borderXml.length}">${this.borderXml.join("")}</hh:borderFills>` +
      `<hh:charProperties itemCnt="${this.charXml.length}">${this.charXml.join("")}</hh:charProperties>` +
      `<hh:tabProperties itemCnt="${this.tabSets.length + 1}">${tabs}</hh:tabProperties>` +
      '<hh:numberings itemCnt="0"/>' +
      `<hh:paraProperties itemCnt="${this.paraXml.length}">${this.paraXml.join("")}</hh:paraProperties>` +
      '<hh:styles itemCnt="1"><hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" ' +
      'charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/></hh:styles>' +
      "</hh:refList>" +
      '<hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument>' +
      '<hh:docOption><hh:linkinfo path="" pageInherit="0" footnoteInherit="0"/></hh:docOption>' +
      '<hh:trackchageConfig flags="56"/>' +
      "</hh:head>"
    );
  }
}

interface Cell {
  paras: Para[];
  cs?: number;
  rs?: number;
  kind?: string;
  valign?: string;
  header?: boolean;
  top?: string;
  row?: number;
  col?: number;
  w?: number;
  h?: number;
  bf?: string;
}

interface TableOpts {
  repeatHeader?: boolean;
  minH?: number;
  avoidOrphan?: boolean;
  outline?: boolean;
  spaceBefore?: number;
  minStart?: number;
  firstGroupRows?: number | null;
}

class Doc {
  readonly S: Styles;
  readonly t: Theme;
  readonly pt: number;
  readonly warn: string[];
  readonly body: string[] = [];
  y = 0;
  page = 1;
  private tblId = 1000;

  constructor(data: Json, warnings: string[]) {
    const style = asRecord(data.style);
    this.S = new Styles(
      String(style.font ?? "맑은 고딕"),
      Number(style.bodyPt ?? 10),
      Math.trunc(Number(style.lineSpacing ?? 150)),
      String(style.theme ?? "teal"),
    );
    this.t = this.S.t;
    this.pt = this.S.basePt;
    this.warn = warnings;
  }

  private runsFrom(text: string, base: CharStyle): Array<[string, CharStyle]> {
    const out: Array<[string, CharStyle]> = [];
    for (const part of String(text).split(/(\[확인 필요\]|\*\*[^*]+\*\*)/)) {
      if (!part) continue;
      if (part === CONFIRM) out.push([part, { ...base, bold: true, color: "#D60000" }]);
      else if (part.startsWith("**") && part.endsWith("**")) out.push([part.slice(2, -2), { ...base, bold: true }]);
      else out.push([part, base]);
    }
    return out.length ? out : [[" ", base]];
  }

  p(text: unknown, style: ParaStyle & CharStyle = {}): Para {
    const pt = style.pt || this.pt;
    const base: CharStyle = { pt, bold: style.bold ?? false, color: style.color ?? "#000000", shade: style.shade ?? null };
    return new Para(
      this.runsFrom(String(text), base),
      {
        align: style.align ?? "JUSTIFY",
        left: style.left ?? 0,
        indent: style.indent ?? 0,
        prev: style.prev ?? 0,
        nxt: style.nxt ?? 0,
        tab: style.tab ?? "0",
        keep_next: style.keep_next ?? 0,
      },
      pt,
    );
  }

  bullet(text: unknown, level = 0, color = "#000000", pt?: number): Para {
    const size = pt || this.pt;
    const em = Math.trunc(size * 100);
    const sym = ["• ", "– ", "‣ ", "· "][Math.min(level, 3)]!;
    const hang = Math.trunc(textWidthEm(sym) * em);
    const left = level * Math.trunc(em * 0.9);
    return this.p(sym + String(text), { left: left + hang, indent: -hang, color, pt: size });
  }

  itemsToParas(items: unknown, level = 0, pt?: number): Para[] {
    const out: Para[] = [];
    for (const item of asList(items)) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const record = item as Json;
        if (record.text) out.push(this.bullet(record.text, level, "#000000", pt));
        out.push(...this.itemsToParas(record.sub ?? [], level + 1, pt));
      } else if (Array.isArray(item)) out.push(...this.itemsToParas(item, level + 1, pt));
      else {
        const text = String(item);
        if (text.startsWith("- ") || text.startsWith("– ")) out.push(this.bullet(text.slice(2), level + 1, "#000000", pt));
        else out.push(this.bullet(text, level, "#000000", pt));
      }
    }
    return out;
  }

  tagPara(tag: string): Para {
    return new Para(
      [[" " + tag + " ", { pt: this.pt, bold: true, color: "#FFFFFF", shade: this.t.tag }]],
      { align: "LEFT", keep_next: 1 },
      this.pt,
    );
  }

  paraHeight(para: Para, width: number): number {
    const pt = para.pt || this.pt;
    const em = pt * 100;
    const avail = Math.max(1000, width - 2 * CELL_MX - (para.pkw.left ?? 0));
    const text = para.runs.map((run) => run[0]).join("");
    const widthEm = textWidthEm(text) * em;
    const firstExtra = -(para.pkw.indent ?? 0);
    const lines = widthEm <= avail + firstExtra ? 1 : 1 + Math.ceil((widthEm - avail - firstExtra) / avail);
    return (lines * em * this.S.linePct) / 100 + (para.pkw.prev ?? 0) + (para.pkw.nxt ?? 0);
  }

  cellHeight(paras: Para[], width: number): number {
    return paras.reduce((sum, para) => sum + this.paraHeight(para, width), 0) + 2 * CELL_MY;
  }

  private paraXml(para: Para): string {
    const pid = this.S.paraPr(para.pkw);
    let xml = `<hp:p id="0" paraPrIDRef="${pid}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">`;
    for (const [text, style] of para.runs) {
      const cid = this.S.charPr(style);
      xml +=
        text === "\t"
          ? `<hp:run charPrIDRef="${cid}"><hp:t><hp:tab width="4000" leader="0" type="1"/></hp:t></hp:run>`
          : `<hp:run charPrIDRef="${cid}"><hp:t>${xmlEscape(text)}</hp:t></hp:run>`;
    }
    return xml + "</hp:p>";
  }

  private cellXml(cell: Cell): string {
    const paras = cell.paras.length ? cell.paras : [this.p(" ")];
    const inner = paras.map((para) => this.paraXml(para)).join("");
    return (
      `<hp:tc name="" header="${cell.header ? 1 : 0}" hasMargin="1" protect="0" editable="0" dirty="0" ` +
      `borderFillIDRef="${cell.bf}">` +
      `<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="${cell.valign ?? "CENTER"}" ` +
      'linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">' +
      `${inner}</hp:subList>` +
      `<hp:cellAddr colAddr="${cell.col}" rowAddr="${cell.row}"/>` +
      `<hp:cellSpan colSpan="${cell.cs ?? 1}" rowSpan="${cell.rs ?? 1}"/>` +
      `<hp:cellSz width="${cell.w}" height="${cell.h}"/>` +
      `<hp:cellMargin left="${CELL_MX}" right="${CELL_MX}" top="${CELL_MY}" bottom="${CELL_MY}"/></hp:tc>`
    );
  }

  table(cols: number[], rows: Cell[][], opts: TableOpts = {}): boolean {
    const repeatHeader = opts.repeatHeader ?? true;
    const minH = opts.minH ?? 1500;
    const avoidOrphan = opts.avoidOrphan ?? true;
    const outline = opts.outline ?? true;
    const spaceBefore = opts.spaceBefore ?? 0;
    const minStart = opts.minStart ?? 0;
    const firstGroupRows = opts.firstGroupRows ?? null;
    const total = cols.reduce((sum, col) => sum + col, 0);
    const widths = cols.map((col) => Math.trunc((TABLE_W * col) / total));
    widths[widths.length - 1] = TABLE_W - widths.slice(0, -1).reduce((sum, width) => sum + width, 0);
    const nrow = rows.length;
    const occupied = new Set<string>();
    const placed: Cell[] = [];
    rows.forEach((row, r) => {
      let c = 0;
      for (const source of row) {
        while (occupied.has(`${r},${c}`)) c += 1;
        const cs = source.cs ?? 1;
        const rs = source.rs ?? 1;
        for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) occupied.add(`${r + dr},${c + dc}`);
        const cell: Cell = { ...source, row: r, col: c, w: widths.slice(c, c + cs).reduce((sum, width) => sum + width, 0) };
        placed.push(cell);
        c += cs;
      }
    });
    const rowH = Array<number>(nrow).fill(minH);
    for (const cell of placed) {
      if ((cell.rs ?? 1) === 1) rowH[cell.row!] = Math.max(rowH[cell.row!]!, Math.trunc(this.cellHeight(cell.paras, cell.w!)));
    }
    for (const cell of placed) {
      const rs = cell.rs ?? 1;
      if (rs > 1) {
        const need = this.cellHeight(cell.paras, cell.w!);
        const have = rowH.slice(cell.row!, cell.row! + rs).reduce((sum, height) => sum + height, 0);
        if (need > have) rowH[cell.row! + rs - 1]! += Math.trunc(need - have);
      }
    }
    const emitH = Array<number>(nrow).fill(minH);
    const thick = "0.4 mm";
    for (const cell of placed) {
      const kind = cell.kind ?? "body";
      const fill = ({ label: this.t.label, head: this.t.head, title: this.t.title, titlesub: this.t.head, sub: this.t.label } as Record<string, string | undefined>)[kind] ?? null;
      const r0 = cell.row!;
      const r1 = r0 + (cell.rs ?? 1) - 1;
      let sides: string[];
      let widthsForCell: string[] | null;
      if (kind === "title" || kind === "titlesub") {
        sides = ["NONE", "NONE", "NONE", "NONE"];
        widthsForCell = null;
      } else {
        const top = outline && r0 === 0 ? `!${thick}` : "0.12 mm";
        const bottom = outline && r1 === nrow - 1 ? `!${thick}` : "0.12 mm";
        const left = cell.col === 0 ? "NONE" : "SOLID";
        const right = cell.col! + (cell.cs ?? 1) === cols.length ? "NONE" : "SOLID";
        sides = [left, right, cell.top ?? "SOLID", "SOLID"];
        widthsForCell = ["0.12 mm", "0.12 mm", top, bottom];
      }
      cell.bf = this.S.borderFill(fill, sides, null, widthsForCell);
      cell.h = r0 === r1 ? emitH[r0]! : emitH.slice(r0, r1 + 1).reduce((sum, height) => sum + height, 0);
    }
    const headRows = [...Array(nrow).keys()].filter((index) => placed.filter((cell) => cell.row === index).every((cell) => cell.header));
    const headHeight = headRows.reduce((sum, index) => sum + rowH[index]!, 0);
    const firstBody = [...Array(nrow).keys()].find((index) => !headRows.includes(index));
    const need =
      firstBody !== undefined && firstGroupRows
        ? headHeight + Math.min(rowH.slice(firstBody, firstBody + firstGroupRows).reduce((sum, height) => sum + height, 0), Math.trunc(BODY_H * 0.5))
        : headHeight + (firstBody !== undefined ? Math.min(rowH[firstBody]!, Math.trunc((6 * this.pt * 100 * this.S.linePct) / 100) + 2 * CELL_MY) : 0);
    const remaining = BODY_H - this.y;
    let pageBreak = false;
    if (avoidOrphan && this.y > 0 && (need > remaining || remaining < BODY_H * minStart)) {
      pageBreak = true;
      this.page += 1;
      this.y = 0;
    }
    this.y += spaceBefore;
    for (const height of rowH) {
      this.y += height;
      while (this.y > BODY_H) {
        this.y -= BODY_H;
        this.page += 1;
      }
    }
    this.tblId += 1;
    let body = "";
    for (let r = 0; r < nrow; r++) body += `<hp:tr>${placed.filter((cell) => cell.row === r).map((cell) => this.cellXml(cell)).join("")}</hp:tr>`;
    const table =
      `<hp:tbl id="${this.tblId}" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" ` +
      'textFlow="BOTH_SIDES" lock="0" dropcapstyle="None" pageBreak="CELL" ' +
      `repeatHeader="${repeatHeader ? 1 : 0}" rowCnt="${nrow}" colCnt="${cols.length}" cellSpacing="0" ` +
      `borderFillIDRef="${this.S.borderFill(null, ["NONE", "NONE", "NONE", "NONE"])}" noAdjust="0">` +
      `<hp:sz width="${TABLE_W}" widthRelTo="ABSOLUTE" height="${emitH.reduce((sum, height) => sum + height, 0)}" heightRelTo="ABSOLUTE" protect="0"/>` +
      '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" ' +
      'vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>' +
      '<hp:outMargin left="0" right="0" top="0" bottom="0"/>' +
      `<hp:inMargin left="${CELL_MX}" right="${CELL_MX}" top="${CELL_MY}" bottom="${CELL_MY}"/>` +
      `${body}</hp:tbl>`;
    const pid = this.S.paraPr({ align: "LEFT", line: 100 });
    const cid = this.S.charPr({ pt: 1 });
    this.body.push(
      `<hp:p id="0" paraPrIDRef="${pid}" styleIDRef="0" pageBreak="${pageBreak ? 1 : 0}" ` +
        `columnBreak="0" merged="0"><hp:run charPrIDRef="${cid}">${table}<hp:t/></hp:run></hp:p>`,
    );
    return pageBreak;
  }

  spacer(hPt = 4): void {
    const pid = this.S.paraPr({ align: "LEFT", line: 100 });
    const cid = this.S.charPr({ pt: hPt });
    this.body.push(`<hp:p id="0" paraPrIDRef="${pid}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="${cid}"><hp:t/></hp:run></hp:p>`);
    this.y += Math.trunc(hPt * 100);
  }

  newPage(): void {
    const pid = this.S.paraPr({ align: "LEFT", line: 100 });
    const cid = this.S.charPr({ pt: 1 });
    this.body.push(`<hp:p id="0" paraPrIDRef="${pid}" styleIDRef="0" pageBreak="1" columnBreak="0" merged="0"><hp:run charPrIDRef="${cid}"><hp:t/></hp:run></hp:p>`);
    this.page += 1;
    this.y = 0;
  }

  titleBar(text: string, pt?: number, sub = false): void {
    const size = pt ?? this.pt + 4;
    const para = this.p(text, { align: "CENTER", bold: true, color: "#FFFFFF", pt: size });
    this.table([1], [[{ paras: [para], kind: sub ? "titlesub" : "title" }]], {
      repeatHeader: false,
      minH: Math.trunc(size * 100 * 2.1),
      outline: false,
    });
  }

  sectionXml(): string {
    const sec =
      '<hp:secPr id="" textDirection="HORIZONTAL" spaceColumns="1134" tabStop="8000" tabStopVal="4000" ' +
      'tabStopUnit="HWPUNIT" outlineShapeIDRef="0" memoShapeIDRef="0" textVerticalWidthHead="0" masterPageCnt="0">' +
      '<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/>' +
      '<hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>' +
      '<hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" ' +
      'fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>' +
      '<hp:lineNumberShape restartType="0" countBy="0" distance="0" startNumber="0"/>' +
      `<hp:pagePr landscape="WIDELY" width="${PAGE_W}" height="${PAGE_H}" gutterType="LEFT_ONLY">` +
      `<hp:margin header="${MARGIN.header}" footer="${MARGIN.footer}" gutter="0" left="${MARGIN.left}" ` +
      `right="${MARGIN.right}" top="${MARGIN.top}" bottom="${MARGIN.bottom}"/></hp:pagePr>` +
      '<hp:footNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/>' +
      '<hp:noteLine length="-1" type="SOLID" width="0.12 mm" color="#000000"/>' +
      '<hp:noteSpacing betweenNotes="283" belowLine="567" aboveLine="850"/>' +
      '<hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="EACH_COLUMN" beneathText="0"/></hp:footNotePr>' +
      '<hp:endNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/>' +
      '<hp:noteLine length="14692344" type="SOLID" width="0.12 mm" color="#000000"/>' +
      '<hp:noteSpacing betweenNotes="0" belowLine="567" aboveLine="850"/>' +
      '<hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="END_OF_DOCUMENT" beneathText="0"/></hp:endNotePr>' +
      '<hp:pageBorderFill type="BOTH" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER">' +
      '<hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>' +
      '<hp:pageBorderFill type="EVEN" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER">' +
      '<hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>' +
      '<hp:pageBorderFill type="ODD" borderFillIDRef="1" textBorder="PAPER" headerInside="0" footerInside="0" fillArea="PAPER">' +
      '<hp:offset left="1417" right="1417" top="1417" bottom="1417"/></hp:pageBorderFill>' +
      "</hp:secPr>";
    const pid = this.S.paraPr({ align: "LEFT", line: 100 });
    const cid = this.S.charPr({ pt: 1 });
    const first =
      `<hp:p id="0" paraPrIDRef="${pid}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">` +
      `<hp:run charPrIDRef="${cid}">${sec}<hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" ` +
      'sameSz="1" sameGap="0"/></hp:ctrl></hp:run></hp:p>';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?><hs:sec ${NS}>${first}${this.body.join("")}</hs:sec>`;
  }
}

function need(value: unknown, name: string, warnings: string[], ctx = ""): unknown {
  if (isEmpty(value)) {
    warnings.push(`${ctx}${name}: 비어 있어 '${CONFIRM}'로 표시함`);
    return CONFIRM;
  }
  return value;
}

function labelCell(d: Doc, text: string, rs = 1, cs = 1, sub?: string): Cell {
  const paras = [d.p(text, { align: "CENTER", bold: true })];
  if (sub) paras.push(d.p(sub, { align: "CENTER", bold: true }));
  return { paras, kind: "label", rs, cs };
}

function headCell(d: Doc, text: string, cs = 1, rs = 1, header = true): Cell {
  return {
    paras: text.split("\n").map((line) => d.p(line, { align: "CENTER", bold: true, color: "#FFFFFF" })),
    kind: "head",
    cs,
    rs,
    header,
  };
}

function bodyCell(d: Doc, paras: Para[], cs = 1, rs = 1, valign = "CENTER"): Cell {
  return { paras, kind: "body", cs, rs, valign };
}

function textParas(d: Doc, value: unknown, bullet = true, align = "JUSTIFY"): Para[] {
  const out: Para[] = [];
  for (const item of asList(value)) {
    if (item && typeof item === "object") out.push(...d.itemsToParas([item]));
    else if (bullet) out.push(d.bullet(item));
    else out.push(d.p(item, { align }));
  }
  return out.length ? out : [d.p(CONFIRM)];
}

function checkboxParas(d: Doc, options: string[], checked: unknown, other: string | null = null, perLine = 4): Para[] {
  const picked = new Set(asList(checked).map((item) => String(item).replace(/ /g, "")));
  const labels = options.map((option) => `${picked.has(option.replace(/ /g, "")) ? "■" : "□"} ${option}`);
  if (other !== null) labels.push(`${other ? "■" : "□"} 기타(${other || "            "})`);
  const em = d.pt * 100;
  const cellW = TABLE_W - Math.trunc((TABLE_W * 72) / 535);
  const avail = cellW - 2 * CELL_MX - 200;
  const gap = em * 1.2;
  let n = perLine;
  let widths: number[] = [];
  for (let colsN = perLine; colsN >= 1; colsN--) {
    n = colsN;
    const columns: string[][] = [];
    for (let i = 0; i < n; i++) {
      const column: string[] = [];
      for (let j = i; j < labels.length; j += n) column.push(labels[j]!);
      columns.push(column);
    }
    widths = columns.filter((column) => column.length).map((column) => Math.max(...column.map((label) => textWidthEm(label) * em)));
    if (widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(0, widths.length - 1) <= avail || n === 1) break;
  }
  const extra = widths.length > 1 ? (avail - widths.reduce((sum, width) => sum + width, 0)) / (widths.length - 1) : 0;
  let cursor = 0;
  const positions: number[] = [];
  for (const width of widths.slice(0, -1)) {
    cursor += width + Math.max(gap, extra);
    positions.push(Math.trunc(cursor));
  }
  const tab = positions.length ? d.S.tabPr(positions) : "0";
  const paras: Para[] = [];
  for (let r = 0; r < labels.length; r += n) {
    const runs: Array<[string, CharStyle]> = [];
    labels.slice(r, r + n).forEach((label, index) => {
      if (index) runs.push(["\t", { pt: d.pt }]);
      runs.push([label, { pt: d.pt }]);
    });
    paras.push(new Para(runs, { align: "LEFT", tab }, d.pt));
  }
  return paras;
}

const QUESTION_CATEGORIES = [
  ["factual", "사실적 질문"],
  ["conceptual", "개념적 질문"],
  ["debatable", "논쟁적 질문"],
] as const;

function questionParas(d: Doc, value: unknown): Para[] {
  if (Array.isArray(value) || typeof value === "string") return textParas(d, value);
  const record = asRecord(value);
  const out: Para[] = [];
  for (const [key, name] of QUESTION_CATEGORIES) {
    const items = asList(record[key]);
    if (!items.length) continue;
    out.push(d.p(name, { color: d.t.accent }));
    out.push(...d.itemsToParas(items));
  }
  return out.length ? out : [d.p(CONFIRM)];
}

function contentElementsCells(d: Doc, elements: Json, warnings: string[]): Cell[] {
  const categories = [
    ["knowledge", "지식·이해"],
    ["skills", "과정·기능"],
    ["values", "가치·태도"],
  ] as const;
  return categories.map(([key, name]) => bodyCell(d, d.itemsToParas(asList(need(elements[key], `내용 요소(${name})`, warnings))), 1, 1, "TOP"));
}

function standardsParas(d: Doc, standards: Json[]): Para[] {
  return standards.map((standard) => d.p(`[${String(standard.code)}] ${String(standard.text)}`));
}

function blockParas(d: Doc, block: Json): [Para[], Para[]] {
  const act: Para[] = [];
  if (block.tag) act.push(d.tagPara(String(block.tag)));
  if (block.title) act.push(d.p(block.title, { bold: true, color: d.t.accent, keep_next: 1 }));
  if (block.question) act.push(d.p(block.question, { color: d.t.accent, keep_next: 1 }));
  act.push(...d.itemsToParas(Array.isArray(block.items) ? block.items : []));
  const note: Para[] = [];
  for (const item of asList(block.notes)) note.push(...d.itemsToParas([item]));
  const hang = Math.trunc(d.pt * 100 * 1.2);
  for (const item of asList(block.materials)) note.push(d.p(`㉶ ${String(item)}`, { left: hang, indent: -hang }));
  for (const item of asList(block.cautions)) note.push(d.p(`※ ${String(item)}`, { left: hang, indent: -hang }));
  return [act, note];
}

function splitBlock(d: Doc, block: Json, width: number, maxH: number): Array<[Para[], Para[]]> {
  const [act, note] = blockParas(d, block);
  const items = Array.isArray(block.items) ? block.items : [];
  if (d.cellHeight(act, width) <= maxH || items.length < 2) return [[act, note]];
  const head: Para[] = [];
  if (block.tag) head.push(d.tagPara(String(block.tag)));
  if (block.title) head.push(d.p(block.title, { bold: true, color: d.t.accent }));
  if (block.question) head.push(d.p(block.question, { color: d.t.accent }));
  const chunks: Para[][] = [];
  let current = [...head];
  for (const item of items) {
    const paras = d.itemsToParas([item]);
    if (d.cellHeight([...current, ...paras], width) > maxH && current.length > head.length) {
      chunks.push(current);
      current = [];
    }
    current.push(...paras);
  }
  if (current.length) chunks.push(current);
  return [[chunks[0] ?? [], note], ...chunks.slice(1).map((chunk) => [chunk, []] as [Para[], Para[]])];
}

function renderLesson(d: Doc, lesson: Json, warnings: string[], ctx = ""): void {
  const meta = asRecord(lesson.meta);
  d.titleBar(String(lesson.title ?? "깊이있는 수업을 위한 차시별 교수·학습 지도안"));
  d.spacer(5);
  const cols = [72, 155, 155, 52, 101];
  const period = asRecord(meta.period);
  const current = period.current;
  const total = period.total;
  const periodText = `${current ? String(current) : "   "}차시/ ${total ? String(total) : "   "}차시`;
  if (!(current && total)) warnings.push(`${ctx}차시(n/m): 비어 있음 → 빈칸으로 둠(교사 기입)`);
  const rows: Cell[][] = [
    [labelCell(d, "학습 주제"), bodyCell(d, [d.p(need(meta.topic, "학습 주제", warnings, ctx), { align: "CENTER" })], 2), labelCell(d, "과 목"), bodyCell(d, [d.p(need(meta.subject, "과목", warnings, ctx), { align: "CENTER" })])],
    [labelCell(d, "영 역"), bodyCell(d, [d.p(need(meta.domain, "영역", warnings, ctx), { align: "CENTER" })], 2), labelCell(d, "차 시"), bodyCell(d, [d.p(periodText, { align: "CENTER" })])],
    [labelCell(d, "핵심", 1, 1, "아이디어"), bodyCell(d, textParas(d, need(lesson.coreIdeas, "핵심 아이디어", warnings, ctx)), 4)],
    [headCell(d, "범주", 1, 1, false), headCell(d, "지식·이해", 1, 1, false), headCell(d, "과정·기능", 1, 1, false), headCell(d, "가치·태도", 2, 1, false)],
  ];
  const elements = contentElementsCells(d, asRecord(lesson.contentElements), warnings);
  elements[2]!.cs = 2;
  rows.push([labelCell(d, "내용 요소"), ...elements]);
  const standards = Array.isArray(lesson.standards) ? (lesson.standards as Json[]) : [];
  const standardParas = standardsParas(d, standards);
  rows.push([labelCell(d, "성취기준"), bodyCell(d, standardParas.length ? standardParas : [d.p(CONFIRM)], 4)]);
  const methods = asRecord(lesson.methods);
  const other = Object.prototype.hasOwnProperty.call(methods, "other") ? (methods.other == null ? null : String(methods.other)) : "";
  rows.push([labelCell(d, "교수·학습", 1, 1, "방법"), bodyCell(d, checkboxParas(d, METHODS, methods.checked, other), 4)]);
  rows.push([labelCell(d, "수업 의도"), bodyCell(d, textParas(d, need(lesson.intent, "수업 의도", warnings, ctx), false), 4)]);
  rows.push([labelCell(d, "탐구 질문"), bodyCell(d, questionParas(d, need(lesson.inquiryQuestions, "탐구 질문", warnings, ctx)), 4)]);
  rows.push([labelCell(d, "평가 과제"), bodyCell(d, textParas(d, need(lesson.assessmentTask, "평가 과제", warnings, ctx)), 4)]);
  d.table(cols, rows, { repeatHeader: false, minH: 1700 });

  const processCols = [70, 330, 135];
  const activityWidth = Math.trunc((TABLE_W * processCols[1]!) / processCols.reduce((sum, col) => sum + col, 0));
  const style = asRecord(lesson.style);
  const maxRowH = Math.trunc(BODY_H * Number(style.maxRowFraction ?? 0.42));
  const processRows: Cell[][] = [[headCell(d, "단계"), headCell(d, "탐구·실행·성찰을 위한 수업 활동"), headCell(d, "수업·평가\n연계의 주안점")]];
  const stages = Array.isArray(lesson.process) ? (lesson.process as Json[]) : [];
  let firstGroup: number | null = null;
  if (!stages.length) warnings.push(`${ctx}수업 과정(process): 비어 있음`);
  for (const stage of stages) {
    const name = String(stage.stage ?? "");
    const spaced = [...name].length === 2 ? [...name].join(" ") : name;
    let segments: Array<[Para[], Para[]]> = [];
    for (const block of Array.isArray(stage.blocks) ? (stage.blocks as Json[]) : []) segments.push(...splitBlock(d, block, activityWidth, maxRowH));
    if (!segments.length) segments = [[[d.p(CONFIRM)], []]];
    if (firstGroup == null) firstGroup = segments.length;
    const label = [d.p(spaced, { align: "CENTER", bold: true })];
    if (stage.minutes) label.push(d.p(`(${String(stage.minutes)}')`, { align: "CENTER" }));
    segments.forEach(([act, note], index) => {
      const row: Cell[] = [];
      if (index === 0) row.push({ paras: label, kind: "label", rs: segments.length });
      const activity: Cell = { paras: act, kind: "body", valign: "TOP" };
      const focus: Cell = { paras: note.length ? note : [d.p(" ")], kind: "body", valign: "TOP" };
      if (index > 0) {
        activity.top = "DOT";
        focus.top = "DOT";
      }
      row.push(activity, focus);
      processRows.push(row);
    });
  }
  d.table(processCols, processRows, {
    repeatHeader: true,
    minH: 1500,
    firstGroupRows: firstGroup,
    minStart: Number(style.processNewPageThreshold ?? 0),
  });
}

function renderUnit(d: Doc, unit: Json, warnings: string[]): void {
  const meta = asRecord(unit.meta);
  d.titleBar(String(unit.title ?? "깊이있는 단원 수업 설계안"));
  d.spacer(5);
  const cols = [72, 155, 95, 60, 45, 53, 55];
  const rows: Cell[][] = [
    [labelCell(d, "과 목"), bodyCell(d, [d.p(need(meta.subject, "과목", warnings), { align: "CENTER" })], 2), labelCell(d, "대 상"), bodyCell(d, [d.p(need(meta.target, "대상", warnings), { align: "CENTER" })]), labelCell(d, "총 차시"), bodyCell(d, [d.p(String(need(meta.totalPeriods, "총 차시", warnings)), { align: "CENTER" })])],
    [labelCell(d, "주 제"), bodyCell(d, [d.p(need(meta.topic, "주제", warnings), { align: "CENTER" })], 2), labelCell(d, "영 역"), bodyCell(d, [d.p(need(meta.domain, "영역", warnings), { align: "CENTER" })], 3)],
    [labelCell(d, "핵심", 1, 1, "아이디어"), bodyCell(d, textParas(d, need(unit.coreIdeas, "핵심 아이디어", warnings)), 6)],
    [headCell(d, "범주", 1, 1, false), headCell(d, "지식·이해", 1, 1, false), headCell(d, "과정·기능", 2, 1, false), headCell(d, "가치·태도", 3, 1, false)],
  ];
  const elements = contentElementsCells(d, asRecord(unit.contentElements), warnings);
  elements[1]!.cs = 2;
  elements[2]!.cs = 3;
  rows.push([labelCell(d, "내용 요소"), ...elements]);
  const standards = Array.isArray(unit.standards) ? (unit.standards as Json[]) : [];
  const standardParas = standardsParas(d, standards);
  rows.push([labelCell(d, "성취기준"), bodyCell(d, standardParas.length ? standardParas : [d.p(CONFIRM)], 6)]);
  rows.push([labelCell(d, "삶의 맥락"), bodyCell(d, checkboxParas(d, LIFE_CONTEXTS, unit.lifeContexts, null), 6)]);
  rows.push([labelCell(d, "탐구 질문"), bodyCell(d, questionParas(d, need(unit.inquiryQuestions, "탐구 질문", warnings)), 6)]);
  rows.push([labelCell(d, "평가 과제"), bodyCell(d, textParas(d, need(unit.assessmentTask, "평가 과제", warnings)), 6)]);
  d.table(cols, rows, { repeatHeader: false, minH: 1700 });

  const levels = ["A", "B", "C", "D", "E"];
  const performance = unit.performanceLevels;
  if (performance && !(Array.isArray(performance) && performance.length === 0)) {
    const entries = (Array.isArray(performance) ? performance : [performance]) as Json[];
    const hasElement = entries.some((entry) => entry.element);
    const span = entries.length + 1;
    const levelRows: Cell[][] = [];
    if (hasElement) {
      levelRows.push([labelCell(d, "수행 수준", span), headCell(d, "평가 요소", 1, 1, false), ...levels.map((level) => headCell(d, level, 1, 1, false))]);
      for (const entry of entries) {
        levelRows.push([
          { paras: [d.p(String(entry.element ?? ""), { align: "CENTER", bold: true })], kind: "sub" },
          ...levels.map((level) => bodyCell(d, textParas(d, entry[level] ?? "", false, "LEFT"), 1, 1, "TOP")),
        ]);
      }
      d.table([72, 80, 76.6, 76.6, 76.6, 76.6, 76.6], levelRows, { repeatHeader: false, minH: 1500 });
    } else {
      levelRows.push([labelCell(d, "수행 수준", span), ...levels.map((level) => headCell(d, level, 1, 1, false))]);
      for (const entry of entries) levelRows.push(levels.map((level) => bodyCell(d, textParas(d, entry[level] ?? "", false, "LEFT"), 1, 1, "TOP")));
      d.table([72, 92.6, 92.6, 92.6, 92.6, 92.6], levelRows, { repeatHeader: false, minH: 1500 });
    }
  } else warnings.push("수행 수준(performanceLevels): 비어 있음");

  d.spacer(8);
  if (BODY_H - d.y < 18000) d.newPage();
  d.titleBar(String(unit.courseTitle ?? "깊이있는 수업 과정안"), d.pt + 2, true);
  d.spacer(4);
  const courseCols = [62, 268, 100, 105];
  const activityWidth = Math.trunc((TABLE_W * courseCols[1]!) / courseCols.reduce((sum, col) => sum + col, 0));
  const maxRowH = Math.trunc(BODY_H * 0.42);
  const courseRows: Cell[][] = [
    [headCell(d, "차시", 1, 2), headCell(d, "탐구-실행-성찰의 과정", 3)],
    [headCell(d, "탐구·실행·성찰을 위한 수업 활동"), headCell(d, "수업방법"), headCell(d, "수업·평가\n연계의 주안점")],
  ];
  const course = Array.isArray(unit.course) ? (unit.course as Json[]) : [];
  if (!course.length) warnings.push("과정안(course): 비어 있음");
  for (const item of course) {
    const segments: Para[][] = [];
    for (const block of Array.isArray(item.blocks) ? (item.blocks as Json[]) : []) {
      for (const [act] of splitBlock(d, block, activityWidth, maxRowH)) segments.push(act);
    }
    if (!segments.length) segments.push([d.p(CONFIRM)]);
    segments.forEach((act, index) => {
      const row: Cell[] = [];
      if (index === 0) row.push({ paras: [d.p(String(item.periods ?? ""), { align: "CENTER", bold: true })], kind: "label", rs: segments.length });
      const activity = bodyCell(d, act, 1, 1, "TOP");
      if (index > 0) activity.top = "DOT";
      row.push(activity);
      if (index === 0) {
        row.push(bodyCell(d, textParas(d, item.methods ?? "", false, "CENTER"), 1, segments.length));
        row.push(bodyCell(d, textParas(d, item.focus ?? ""), 1, segments.length, "TOP"));
      }
      courseRows.push(row);
    });
  }
  d.table(courseCols, courseRows, {
    repeatHeader: true,
    minH: 1500,
    firstGroupRows: 2,
    minStart: Number(asRecord(unit.style).processNewPageThreshold ?? 0),
  });
}

function layout(data: Json, style: Json): { doc: Doc; warnings: string[] } {
  const copy: Json = { ...data, style };
  const warnings: string[] = [];
  const doc = new Doc(copy, warnings);
  if ((copy.mode ?? "lesson") === "unit") {
    renderUnit(doc, copy, warnings);
    const lessons = Array.isArray(copy.lessons) ? (copy.lessons as Json[]) : [];
    lessons.forEach((lesson, index) => {
      doc.newPage();
      renderLesson(doc, { ...lesson, style }, warnings, `lessons[${index}] `);
    });
  } else renderLesson(doc, copy, warnings);
  return { doc, warnings };
}

export function validateLessonPlan(data: Json, allowed: Set<string> | null, allowDialog: boolean, errors: string[], warnings: string[]): void {
  const mode = data.mode ?? "lesson";
  if (mode !== "lesson" && mode !== "unit") errors.push(`mode는 lesson|unit 이어야 함: ${String(mode)}`);
  const docs: Json[] = [data];
  if (mode === "unit" && Array.isArray(data.lessons)) docs.push(...(data.lessons as Json[]));
  docs.forEach((doc, index) => {
    const standards = Array.isArray(doc.standards) ? doc.standards : [];
    if (!standards.length) errors.push(`[${index}] standards(성취기준)가 비어 있음 — cu2022 검색 결과에서 선택해 넣을 것`);
    for (const standard of standards) {
      const record = asRecord(standard);
      if (!standard || typeof standard !== "object" || Array.isArray(standard) || !record.code || !record.text) {
        errors.push(`[${index}] standards 항목은 {code, text} 형식이어야 함: ${pyRepr(standard)}`);
      } else if (allowed && !allowed.has(String(record.code))) {
        errors.push(`[${index}] 성취기준 코드 ${String(record.code)} 가 허용 목록(--allowed-codes)에 없음`);
      }
    }
  });
  if (allowed) {
    for (const [path, text] of walkStrings(data)) {
      if (path.startsWith("sources") || path.includes(".sources")) continue;
      for (const code of findCodes(text)) {
        if (!allowed.has(code)) errors.push(`${path}: 허용되지 않은 성취기준 코드 '${code}'`);
      }
    }
  }
  if (!allowDialog) {
    for (const [path, text] of walkStrings(data)) {
      if (DIALOG_RE.test(text)) errors.push(`${path}: 교사-학생 문답(대화 스크립트) 형태 감지 → 활동 중심 개조식으로 고칠 것: ${text.slice(0, 40)}…`);
    }
  }
  for (const [path, text] of walkStrings(data)) {
    if (text.includes(CONFIRM)) warnings.push(`${path}: '${CONFIRM}' 표시가 남아 있음`);
  }
}

export function dumpLessonText(data: unknown): string {
  return walkStrings(data)
    .filter(([path]) => !path.startsWith("sources") && !path.startsWith("style"))
    .map(([, text]) => text)
    .join("\n");
}

export interface BuildInfo {
  estimated_pages: number;
  last_page_fill: number;
  bodyPt: number;
  lineSpacing: number;
}

export interface BuildResult {
  errors: string[];
  warnings: string[];
  info: BuildInfo | null;
}

function pyFloat(n: number): string {
  return Number.isInteger(n) ? n.toFixed(1) : String(n);
}

function round2(n: number): number {
  return pyRound(n * 100) / 100;
}

export function buildLessonPlan(
  data: Json,
  out: string | null,
  opts: { allowed?: Set<string> | null; allowDialog?: boolean; strict?: boolean; checkOnly?: boolean } = {},
): BuildResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const allowed = opts.allowed === undefined ? null : opts.allowed;
  validateLessonPlan(data, allowed, opts.allowDialog ?? false, errors, warnings);
  if (errors.length) return { errors, warnings, info: null };
  const baseStyle = { ...asRecord(data.style) };
  let laid = layout(data, baseStyle);
  let fitNote: string | null = null;
  const pt0 = Number(baseStyle.bodyPt ?? 10);
  const ls0 = Math.trunc(Number(baseStyle.lineSpacing ?? 150));
  const autoFit = !Object.prototype.hasOwnProperty.call(baseStyle, "autoFit") || Boolean(baseStyle.autoFit);
  if (autoFit && laid.doc.page > 1 && laid.doc.y < BODY_H * 0.3) {
    const candidates: Array<[number, number]> = [];
    for (const [pt, ls] of [
      [pt0, ls0 - 5],
      [pt0, ls0 - 10],
      [pt0 - 0.5, ls0 - 10],
      [pt0 - 0.5, ls0 - 15],
      [pt0 - 1, ls0 - 15],
    ] as Array<[number, number]>) {
      if (pt >= 9 && ls >= 125 && !(pt === pt0 && ls === ls0)) candidates.push([pt, ls]);
    }
    for (const [pt, ls] of candidates) {
      const next = layout(data, { ...baseStyle, bodyPt: pt, lineSpacing: ls });
      if (next.doc.page < laid.doc.page) {
        fitNote = `자동 맞춤: 본문 ${pyFloat(pt0)}pt/${ls0}% → ${pyFloat(pt)}pt/${ls}% (예상 ${laid.doc.page}쪽 → ${next.doc.page}쪽)`;
        laid = next;
        break;
      }
    }
  }
  warnings.push(...laid.warnings);
  if (fitNote) warnings.push(fitNote);
  if (opts.strict && warnings.some((warning) => warning.includes(CONFIRM))) {
    errors.push("--strict: '[확인 필요]' 칸이 남아 있음");
    return { errors, warnings, info: null };
  }
  const section = laid.doc.sectionXml();
  const header = laid.doc.S.headerXml();
  const preview = walkStrings(data)
    .filter(([path]) => !path.startsWith("sources"))
    .map(([, text]) => text)
    .join("\n")
    .slice(0, 1000);
  const title = String(asRecord(data.meta).topic || data.title || "lessonplan");
  if (!opts.checkOnly) {
    if (!out) throw new Error("output path is required");
    packageHwpx(out, header, section, preview, title, xmlEscape, NS);
  }
  return {
    errors,
    warnings,
    info: {
      estimated_pages: laid.doc.page,
      last_page_fill: round2(laid.doc.y / BODY_H),
      bodyPt: laid.doc.S.basePt,
      lineSpacing: laid.doc.S.linePct,
    },
  };
}

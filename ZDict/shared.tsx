import {
  Button,
  Device,
  Divider,
  DragGesture,
  GeometryReader,
  Grid,
  GridRow,
  HStack,
  Image,
  Picker,
  ProgressView,
  Rectangle,
  ScrollView,
  SVG,
  TabView,
  Text,
  type StyledText,
  useEffect,
  useMemo,
  useRef,
  useState,
  VStack,
  ZStack,
} from "scripting"
import { loadGlyphSvg } from "./glyph_svg"
import { groupDefinitionLines, groupResultSections, type ZdicSection } from "./result_pages"

declare function fetch(input: string, init?: any): Promise<any>

type DictToken = {
  id: string
  text: string
  index: number
}

type TokenHitTarget = {
  token: DictToken
  x: number
  y: number
  width: number
  height: number
}

type TokenRow = {
  y: number
  tokens: Array<{ token: DictToken; width: number }>
  targets: TokenHitTarget[]
}

type ZdicResult = {
  query: string
  url: string
  title: string
  sections: ZdicSection[]
}

type ImageFilter = {
  onlyAlt?: string
  allowedAlts?: string[]
  labelPrefix?: string
}

type LineTone = "meta" | "example" | "translation" | "quote" | "definition"

const DICTIONARY_RED = "#BC353B"
const HAN_RE = /[\u3400-\u9fff\uf900-\ufaff]/
const PURE_HAN_RE = /^[\u3400-\u9fff\uf900-\ufaff]+$/

function summarizeText(text: string, maxLength = 48) {
  const normalized = String(text ?? "").replace(/\s+/g, " ").trim()
  if (!normalized) return ""
  return normalized.length > maxLength
    ? `${normalized.slice(0, maxLength)}...`
    : normalized
}

function logZDictEvent(message: string, payload?: Record<string, unknown>) {
  if (payload) {
    console.log(`[ZDict] ${message}`, payload)
    return
  }
  console.log(`[ZDict] ${message}`)
}

function logZDictError(message: string, payload?: Record<string, unknown>) {
  if (payload) {
    console.error(`[ZDict] ${message}`, payload)
    return
  }
  console.error(`[ZDict] ${message}`)
}

function hapticLight() {
  try {
    HapticFeedback.lightImpact()
  } catch {}
}

function hapticSuccess() {
  try {
    HapticFeedback.notificationSuccess()
  } catch {}
}

function languageHint(text: string): NaturalLanguage.Language | undefined {
  if (HAN_RE.test(text)) {
    return /[繫臺後萬與專業開關]/.test(text) ? "zh-Hant" : "zh-Hans"
  }
  try {
    const detected = NaturalLanguage.dominantLanguage(text)
    if (detected) return detected
  } catch {}
  return undefined
}

function splitGraphemes(text: string): string[] {
  const Segmenter = (globalThis as any).Intl?.Segmenter
  if (Segmenter) {
    try {
      const segmenter = new Segmenter(undefined, { granularity: "grapheme" })
      return Array.from(segmenter.segment(text) as Iterable<any>)
        .map((item: any) => String(item?.segment ?? ""))
        .filter(Boolean)
    } catch {}
  }
  return Array.from(text)
}

function pushRawToken(result: DictToken[], text: string) {
  if (!text) return
  result.push({
    id: `${result.length}-${text.length}-${text}`,
    text,
    index: result.length,
  })
}

function pushCjkChunks(result: DictToken[], text: string) {
  let buffer = ""
  for (const char of Array.from(text)) {
    buffer += char
    if (Array.from(buffer).length >= 2) {
      pushRawToken(result, buffer)
      buffer = ""
    }
  }
  pushRawToken(result, buffer)
}

function pushMixedRun(result: DictToken[], text: string) {
  let buffer = ""
  let bufferKind: "cjk" | "alnum" | null = null
  const flush = () => {
    if (!buffer || !bufferKind) return
    if (bufferKind === "cjk" && Array.from(buffer).length > 4) {
      pushCjkChunks(result, buffer)
    } else {
      pushRawToken(result, buffer)
    }
    buffer = ""
    bufferKind = null
  }
  for (const part of splitGraphemes(text)) {
    if (/^\s+$/.test(part)) {
      flush()
      continue
    }
    const kind = /^[\u3400-\u9fff\uf900-\ufaff]+$/.test(part)
      ? "cjk"
      : /^[A-Za-z0-9]+$/.test(part)
        ? "alnum"
        : null
    if (!kind) {
      flush()
      pushRawToken(result, part)
    } else if (bufferKind === kind) {
      buffer += part
    } else {
      flush()
      buffer = part
      bufferKind = kind
    }
  }
  flush()
}

function pushTextParts(result: DictToken[], text: string) {
  const matcher = /\S+/g
  let match: RegExpExecArray | null
  while ((match = matcher.exec(text))) {
    const part = match[0]
    if (!HAN_RE.test(part) || Array.from(part).length <= 4) {
      pushMixedRun(result, part)
      continue
    }
    const Segmenter = (globalThis as any).Intl?.Segmenter
    if (Segmenter) {
      try {
        const segmenter = new Segmenter("zh-Hans", { granularity: "word" })
        const pieces = Array.from(segmenter.segment(part) as Iterable<any>)
          .map((item: any) => String(item?.segment ?? ""))
          .filter(Boolean)
        if (pieces.length > 1) {
          pieces.forEach((piece) => pushMixedRun(result, piece))
          continue
        }
      } catch {}
    }
    pushMixedRun(result, part)
  }
}

function tokenizeWords(text: string): DictToken[] {
  const source = String(text ?? "")
  if (!source.trim()) return []
  try {
    const language = languageHint(source)
    const tokens = NaturalLanguage.tokenize(source, {
      unit: "word",
      ...(language ? { language } : {}),
    })
    const result: DictToken[] = []
    for (const token of tokens) {
      pushTextParts(result, token.text)
    }
    logZDictEvent("系统分词完成", {
      sourceLength: Array.from(source).length,
      language: language ?? "(auto)",
      tokenCount: result.length,
      tokensPreview: result.slice(0, 12).map((token) => token.text).join(" / "),
    })
    return result
  } catch (error: any) {
    logZDictError("系统分词失败，使用备用分词", {
      sourcePreview: summarizeText(source),
      error: String(error?.message ?? error ?? "unknown"),
    })
    const result: DictToken[] = []
    pushTextParts(result, source)
    logZDictEvent("备用分词完成", {
      sourceLength: Array.from(source).length,
      tokenCount: result.length,
      tokensPreview: result.slice(0, 12).map((token) => token.text).join(" / "),
    })
    return result
  }
}

function selectedTokenText(tokens: DictToken[], selectedIds: string[]): string {
  const byId = new Map(tokens.map((token) => [token.id, token.text]))
  return selectedIds.map((id) => byId.get(id) ?? "").join("")
}

function estimatedTokenWidth(text: string, compact: boolean): number {
  let width = compact ? 28 : 34
  for (const char of Array.from(text)) {
    if (HAN_RE.test(char)) width += compact ? 16 : 19
    else if (/[A-Z0-9]/.test(char)) width += compact ? 10 : 12
    else if (/[a-z]/.test(char)) width += compact ? 9 : 11
    else width += compact ? 12 : 14
  }
  return Math.max(compact ? 32 : 40, width)
}

function layoutTokens(tokens: DictToken[], width: number, compact: boolean) {
  const spacing = 8
  const rowHeight = compact ? 32 : 40
  const maxWidth = Math.max(120, width)
  const maxTokenWidth = Math.max(80, Math.min(maxWidth, compact ? 180 : 240))
  const rows: TokenRow[] = []
  let current: TokenRow = { y: 0, tokens: [], targets: [] }
  let x = 0

  for (const token of tokens) {
    const tokenWidth = Math.min(maxTokenWidth, estimatedTokenWidth(token.text, compact))
    if (current.tokens.length && x + tokenWidth > maxWidth) {
      rows.push(current)
      current = { y: rows.length * (rowHeight + spacing), tokens: [], targets: [] }
      x = 0
    }
    current.tokens.push({ token, width: tokenWidth })
    current.targets.push({ token, x, y: current.y, width: tokenWidth, height: rowHeight })
    x += tokenWidth + spacing
  }
  if (current.tokens.length) rows.push(current)
  return { rows, rowHeight, spacing }
}

function hitToken(targets: TokenHitTarget[], x: number, y: number): DictToken | null {
  for (const target of targets) {
    if (x >= target.x && x <= target.x + target.width && y >= target.y && y <= target.y + target.height) {
      return target.token
    }
  }
  return null
}

function pointNumber(value: unknown): number {
  const number = Number(value)
  return Number.isFinite(number) ? number : -1
}

function decodeHtmlEntities(text: string): string {
  const named: Record<string, string> = {
    amp: "&",
    lt: "<",
    gt: ">",
    quot: "\"",
    apos: "'",
    nbsp: " ",
    middot: "·",
  }
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (_all, body) => {
    if (body[0] === "#") {
      const hex = body[1]?.toLowerCase() === "x"
      const value = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10)
      return Number.isFinite(value) ? String.fromCodePoint(value) : ""
    }
    return named[body] ?? ""
  })
}

function stripHtmlToLines(html: string): string[] {
  const withoutNoise = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, "")
    .replace(/<svg[\s\S]*?<\/svg>/gi, "")
    .replace(/<button[\s\S]*?<\/button>/gi, "")
    .replace(/<ins[\s\S]*?<\/ins>/gi, "")
    .replace(/<figure[\s\S]*?<\/figure>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
  const text = withoutNoise
    .replace(/<span\b[^>]*class="[^"]*(meta-badge|xxjs-block-label|jbjs-item__eg-label)[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, "\n$2 ")
    .replace(/<span\b[^>]*class="[^"]*(meta-pinyin|meta-zhuyin|word-pronun-text|jbjs-reading__py|jbjs-reading__zy|xxjs-reading__py|xxjs-reading__zy|gy-reading__py|gy-reading__zy|xxjs-english__text)[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, "$2")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(h[1-6]|p|div|section|article|tr|br|dd|dt|blockquote|header|ol|ul)\b[^>]*>/gi, "\n")
    .replace(/<\/(h[1-6]|p|div|section|article|li|tr|dd|dt|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
  const rawLines = decodeHtmlEntities(text)
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 2)
    .filter((line) => {
      if (/^(登录|注册|汉典|首页|搜索|反馈|客户端|二维码|Copyright|©)/i.test(line)) return false
      if (/^(加载中|取消|提交|纠错反馈|反馈类型|昵称或联系方式)$/.test(line)) return false
      if (!shouldKeepZdicLine(line)) return false
      return true
    })
  const seen = new Set<string>()
  return postProcessZdicLines(rawLines).filter((line) => {
    if (seen.has(line)) return false
    seen.add(line)
    return true
  })
}

function stripHtmlToAnyLines(html: string, dedupe = true): string[] {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<svg[\s\S]*?<\/svg>/gi, "")
    .replace(/<button[\s\S]*?<\/button>/gi, "")
    .replace(/<ins[\s\S]*?<\/ins>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_all, href, text) => {
      const label = String(text).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      return `[[LINK|${absoluteZdicUrl(String(href))}|${label}]]`
    })
    .replace(/\s*]]\s*」/g, "]]」")
    .replace(/<span\b[^>]*class="[^"]*(xxjs-pos|gy-pos|gy-sense__pos)[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, "\n$2\n")
    .replace(/<span\b[^>]*class="[^"]*(xxjs-block-label|jbjs-item__eg-label)[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, "\n$2\n")
    .replace(/<(h[1-6]|p|div|section|article|tr|br|dd|dt|blockquote|header|ol|ul|li)\b[^>]*>/gi, "\n")
    .replace(/<\/(h[1-6]|p|div|section|article|li|tr|dd|dt|blockquote)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
  const seen = new Set<string>()
  return decodeHtmlEntities(text)
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length >= 2)
    .filter((line) => !/^(反馈|加载中|取消|提交|纠错反馈|反馈类型|昵称或联系方式)$/.test(line))
    .filter((line) => {
      if (!dedupe) return true
      if (seen.has(line)) return false
      seen.add(line)
      return true
    })
}

function shouldKeepZdicLine(line: string): boolean {
  if (HAN_RE.test(line)) return true
  if (/^\d+\.$/.test(line)) return true
  if (/^-\s*\d+\.$/.test(line)) return true
  if (/^[-\d.、\s]*[a-zA-Z][a-zA-Z\s;,.()[\]'-]+$/.test(line)) return true
  if (/^[ㄅ-ㄩˊˇˋ˙\s]+$/.test(line)) return true
  if (/^[a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜńňǹḿ\s]+$/i.test(line)) return true
  return false
}

function postProcessZdicLines(lines: string[]): string[] {
  const result: string[] = []
  const mergeLabels = /^(拼音|注音|英文|英语|德语|法语|日语|韩语|书证|近义词|反义词|例如|部首|部外|总笔画|统一码|笔顺|字形结构|字形分析)$/
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].replace(/^-\s*(\d+\.)$/, "$1")
    const next = lines[index + 1]
    if (/^\d+\.$/.test(line) && next) {
      result.push(`${line} ${next}`)
      index += 1
      continue
    }
    if (mergeLabels.test(line) && next && !mergeLabels.test(next)) {
      result.push(`${line} ${next}`)
      index += 1
      continue
    }
    if (result.length && /^（.+）$/.test(line)) {
      result[result.length - 1] = `${result[result.length - 1]} ${line}`
      continue
    }
    if (result.length && (isPinyinLine(line) || isZhuyinLine(line))) {
      result[result.length - 1] = `${result[result.length - 1]} ${line}`
      continue
    }
    result.push(line)
  }
  return result.filter((line) => !/^(书证|英文|英语|德语|法语|日语|韩语|近义词|反义词|例如)$/.test(line))
}

function isPinyinLine(line: string): boolean {
  return /^[a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜńňǹḿ\s]+$/i.test(line)
}

function isZhuyinLine(line: string): boolean {
  return /^[ㄅ-ㄩˊˇˋ˙\s]+$/.test(line)
}

function lineTone(line: string): LineTone {
  if (/^词性\s+/.test(line)) return "meta"
  if (/^(拼音|注音|部首|部外|总笔画|统一码|笔顺|字形结构|字形分析|繁体|异体)/.test(line)) return "meta"
  if (/^(英文|英语|德语|法语|日语|韩语)/.test(line)) return "translation"
  if (/^(例如|如:|如：)/.test(line)) return "example"
  if (/^(书证)/.test(line)) return "quote"
  if (/^(近义词|反义词)/.test(line)) return "example"
  return "definition"
}

function displayUrl(url: string): string {
  try {
    return decodeURI(url)
  } catch {
    return url
  }
}

function linkedText(text: string, onQuery?: (text: string) => void, color: StyledText["foregroundColor"] = "systemBlue"): StyledText {
  const content: (string | StyledText)[] = []
  let offset = 0
  for (const match of text.matchAll(/\[\[LINK\|(https?:\/\/[^|\]]+)\|([^\]]+)]]/g)) {
    const [source, , label] = match
    content.push(text.slice(offset, match.index), {
      content: label,
      foregroundColor: color,
      onTapGesture: onQuery ? () => onQuery(label) : undefined,
    })
    offset = match.index + source.length
  }
  content.push(text.slice(offset))
  return { content }
}

function stripNoise(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<nav[\s\S]*?<\/nav>/gi, "")
    .replace(/<ins[\s\S]*?<\/ins>/gi, "")
}

function firstMatch(html: string, pattern: RegExp): string {
  return html.match(pattern)?.[1] ?? ""
}

function normalizeZdicTextSpacing(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .replace(/\s+([，。；：？！）》」』】、])/g, "$1")
    .replace(/\s+([（《「『【])/g, "$1")
    .replace(/([（《「『【])\s+/g, "$1")
    .replace(/([）》」』】])\s+/g, "$1")
    .trim()
}

function htmlInlineText(html: string): string {
  const text = decodeHtmlEntities(String(html ?? "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/<svg[\s\S]*?<\/svg>/gi, "")
    .replace(/<button[\s\S]*?<\/button>/gi, "")
    .replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_all, href, text) => {
      const label = String(text).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
      return `[[LINK|${absoluteZdicUrl(String(href))}|${label}]]`
    })
    .replace(/\s*]]\s*」/g, "]]」")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, " ")
  ).replace(/\s+/g, " ")
    .trim()
    .replace(/\[\[LINK\|/g, " [[LINK|")
    .replace(/]]/g, "]] ")
    .replace(/\s+/g, " ")
  return normalizeZdicTextSpacing(text)
}

function absoluteZdicUrl(url: string): string {
  if (!url) return ""
  if (url.startsWith("//")) return `https:${url}`
  if (url.startsWith("/")) return `https://zdic.net${url}`
  return url
}

function extractImages(html: string, options?: ImageFilter): string[] {
  const rows: string[] = []
  const imagePattern = /<img\b[^>]*>/gi
  let imageMatch: RegExpExecArray | null
  while ((imageMatch = imagePattern.exec(html))) {
    const tag = imageMatch[0]
    const src = absoluteZdicUrl(firstMatch(tag, /\bsrc="([^"]+)"/i))
    const alt = htmlInlineText(firstMatch(tag, /\balt="([^"]*)"/i)) || "字形"
    if (options?.onlyAlt && alt !== options.onlyAlt) continue
    if (options?.allowedAlts?.length && !options.allowedAlts.includes(alt)) continue
    if (src && /\.svg(?:$|\?)/i.test(src)) rows.push(`SVG ${options?.labelPrefix ?? alt} ${src}`)
  }
  return rows
}

function extractImageAlts(html: string): string[] {
  const alts: string[] = []
  const imagePattern = /<img\b[^>]*>/gi
  let imageMatch: RegExpExecArray | null
  while ((imageMatch = imagePattern.exec(html))) {
    const alt = htmlInlineText(firstMatch(imageMatch[0], /\balt="([^"]*)"/i))
    if (alt) alts.push(alt)
  }
  return Array.from(new Set(alts))
}

function extractZdicLinkLabels(html: string): string[] {
  const labels: string[] = []
  const linkPattern = /<a\b[^>]*href="\/hans\/[^"]+"[^>]*>([\s\S]*?)<\/a>/gi
  let linkMatch: RegExpExecArray | null
  while ((linkMatch = linkPattern.exec(html))) {
    const label = htmlInlineText(linkMatch[1])
    if (label && PURE_HAN_RE.test(label) && Array.from(label).length <= 4) labels.push(label)
  }
  return Array.from(new Set(labels))
}

function extractTagTexts(html: string, pattern: RegExp): string[] {
  const result: string[] = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(html))) {
    const text = decodeHtmlEntities(String(match[1] ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
    if (text) result.push(text)
  }
  return result
}

function extractCharMetaRows(articleHtml: string): string[] {
  const rows: string[] = []
  const metaBlocks = extractBalancedBlocks(articleHtml, "div", "meta-row")
  for (const block of metaBlocks) {
    const badgePattern = /<span\b[^>]*class="[^"]*meta-badge[^"]*"[^>]*>([\s\S]*?)<\/span>/gi
    const badges: Array<{ label: string; valueStart: number; badgeStart: number }> = []
    let badgeMatch: RegExpExecArray | null
    while ((badgeMatch = badgePattern.exec(block))) {
      const label = htmlInlineText(badgeMatch[1])
      if (!label) continue
      badges.push({
        label,
        valueStart: badgePattern.lastIndex,
        badgeStart: badgeMatch.index,
      })
    }

    for (let index = 0; index < badges.length; index += 1) {
      const item = badges[index]
      const nextStart = badges[index + 1]?.badgeStart ?? block.length
      const value = htmlInlineText(block.slice(item.valueStart, nextStart))
      if (value) rows.push(`${item.label} ${value}`)
    }
  }
  return rows
}

function parseCharInfoSection(articleHtml: string, query: string): string[] {
  const rows: string[] = []
  rows.push(...extractImages(articleHtml, { onlyAlt: query, labelPrefix: query }).slice(0, 1))
  const headword = htmlInlineText(firstMatch(articleHtml, /<div\b[^>]*class="[^"]*word-headword-row[^"]*"[^>]*>([\s\S]*?)<\/div>/i))
  if (headword) rows.push(headword)
  rows.push(...extractCharMetaRows(articleHtml))
  const pronunRows = extractTagTexts(articleHtml, /<div\b[^>]*class="[^"]*word-pronun-row[^"]*"[^>]*>([\s\S]*?)<\/div>/gi)
  rows.push(...pronunRows)
  if (!rows.length) rows.push(...stripHtmlToLines(articleHtml).slice(0, 20))
  const seen = new Set<string>()
  return rows.filter((row) => {
    if (!row || seen.has(row)) return false
    seen.add(row)
    return true
  })
}

function extractReadingLine(sectionHtml: string, className: string): string {
  const html = firstMatch(sectionHtml, new RegExp(`<(?:div|header)\\b[^>]*class="[^"]*${className}[^"]*"[^>]*>([\\s\\S]*?)<\\/(?:div|header)>`, "i"))
  return htmlInlineText(html)
}

function classTokenPattern(className: string): string {
  return `(?:[^"]*\\s)?${className}(?:\\s[^"]*)?`
}

function extractClassBlockHtml(html: string, className: string): string {
  const startPattern = new RegExp(`<([a-zA-Z][\\w:-]*)\\b[^>]*class="${classTokenPattern(className)}"[^>]*>`, "i")
  const match = startPattern.exec(html)
  if (!match) return ""
  const tagName = match[1]
  const tagPattern = new RegExp(`</?${tagName}\\b[^>]*>`, "gi")
  tagPattern.lastIndex = match.index + match[0].length
  let depth = 1
  let tagMatch: RegExpExecArray | null
  while ((tagMatch = tagPattern.exec(html))) {
    if (tagMatch[0].startsWith("</")) depth -= 1
    else depth += 1
    if (depth === 0) return html.slice(match.index, tagPattern.lastIndex)
  }
  return html.slice(match.index)
}

function extractBlockText(html: string, className: string): string {
  return htmlInlineText(extractClassBlockHtml(html, className))
}

function extractBalancedBlocks(html: string, tagName: string, className: string): string[] {
  const blocks: string[] = []
  const startPattern = className
    ? new RegExp(`<${tagName}\\b[^>]*class="[^"]*${className}[^"]*"[^>]*>`, "gi")
    : new RegExp(`<${tagName}\\b[^>]*>`, "gi")
  let match: RegExpExecArray | null
  while ((match = startPattern.exec(html))) {
    let cursor = startPattern.lastIndex
    let depth = 1
    const tagPattern = new RegExp(`</?${tagName}\\b[^>]*>`, "gi")
    tagPattern.lastIndex = cursor
    let tagMatch: RegExpExecArray | null
    while ((tagMatch = tagPattern.exec(html))) {
      if (tagMatch[0].startsWith("</")) depth -= 1
      else depth += 1
      if (depth === 0) {
        blocks.push(html.slice(match.index, tagPattern.lastIndex))
        startPattern.lastIndex = tagPattern.lastIndex
        break
      }
    }
  }
  return blocks
}

function extractCitationLines(html: string): string[] {
  const citations: string[] = []
  const itemPattern = /<li\b[^>]*class="[^"]*(?:xxjs-citation__item|gy-sense__cit-item)[^"]*"[^>]*>([\s\S]*?)<\/li>/gi
  let itemMatch: RegExpExecArray | null
  while ((itemMatch = itemPattern.exec(html))) {
    const text = htmlInlineText(itemMatch[1])
    if (text) citations.push(`书证 ${text}`)
  }
  return citations
}

function extractAlsoLines(html: string): string[] {
  const lines: string[] = []
  const alsoPattern = /<div\b[^>]*class="[^"]*xxjs-also[^"]*"[^>]*>([\s\S]*?)(?=<div\b[^>]*class="[^"]*xxjs-also|<\/div>\s*<\/div>|<\/li>|<\/section>)/gi
  let alsoMatch: RegExpExecArray | null
  while ((alsoMatch = alsoPattern.exec(html))) {
    const block = alsoMatch[1]
    const label = htmlInlineText(firstMatch(block, /<span\b[^>]*class="[^"]*xxjs-block-label[^"]*"[^>]*>([\s\S]*?)<\/span>/i))
    const textBlock = firstMatch(block, /<span\b[^>]*class="[^"]*xxjs-also__text[^"]*"[^>]*>([\s\S]*)/i)
      .replace(/<\/span>[\s\S]*$/i, (suffix) => suffix.replace(/<\/span>/i, ""))
    const text = htmlInlineText(textBlock)
    if (label && text) lines.push(`${label} ${text}`)
  }
  return lines
}

function parseWordExplanationSection(sectionHtml: string): string[] {
  const lines: string[] = []
  const reading = extractReadingLine(sectionHtml, "xxjs-reading-head")
  if (reading) lines.push(reading)

  const itemPattern = /<li\b[^>]*class="[^"]*xxjs-item[^"]*"[^>]*>([\s\S]*?)(?=<li\b[^>]*class="[^"]*xxjs-item|<\/ol>)/gi
  let itemMatch: RegExpExecArray | null
  let itemIndex = 0
  while ((itemMatch = itemPattern.exec(sectionHtml))) {
    itemIndex += 1
    const itemHtml = itemMatch[1]
    const isNoNum = /xxjs-item--nonum/.test(itemMatch[0])
    const def = extractBlockText(itemHtml, "xxjs-item__def")
    if (def) lines.push(isNoNum ? def : `${itemIndex}. ${def}`)

    lines.push(...extractCitationLines(itemHtml))

    lines.push(...extractAlsoLines(itemHtml))

    const english = extractBlockText(itemHtml, "xxjs-english__text")
    if (english) lines.push(`英文 ${english}`)
  }
  return lines
}

function parseGuoyuSection(sectionHtml: string): string[] {
  const structured = parseGySenseSection(sectionHtml)
  if (structured.length) return structured
  const placeholder = extractBlockText(sectionHtml, "gate-placeholder")
  if (placeholder) return [placeholder]

  if (sectionHtml.includes("gy-reading__head") && sectionHtml.includes("gy-sense-list")) {
    const fullLines = stripHtmlToAnyLines(sectionHtml, false)
      .filter((line) => !/^(国语辞典|书证|反馈)$/.test(line))
    if (fullLines.some((line) => isPartOfSpeechLine(line))) return formatDictionaryDetailLines(fullLines)
  }

  const lines: string[] = []
  const reading = extractReadingLine(sectionHtml, "gy-reading__head")
  if (reading) lines.push(reading)

  const sensePattern = /<div\b[^>]*class="[^"]*\bgy-sense\b[^"]*"[^>]*>([\s\S]*?)(?=<div\b[^>]*class="[^"]*\bgy-sense\b[^"]*"|<\/div>\s*<\/div>\s*<\/div>\s*<\/div>)/gi
  let senseMatch: RegExpExecArray | null
  let senseIndex = 0
  while ((senseMatch = sensePattern.exec(sectionHtml))) {
    const senseHtml = senseMatch[1]
    if (/gy-sense__body/.test(senseHtml) === false) continue
    senseIndex += 1
    const num = extractBlockText(senseHtml, "gy-sense__num") || (senseIndex > 1 ? `${senseIndex}.` : "")
    const def = extractBlockText(senseHtml, "gy-sense__def")
    if (def) lines.push(num ? `${num} ${def}` : def)

    lines.push(...extractCitationLines(senseHtml))

    lines.push(...extractAlsoLines(senseHtml))
  }
  return lines
}

function parseGySenseSection(sectionHtml: string): string[] {
  const lines: string[] = []
  const reading = extractReadingLine(sectionHtml, "gy-reading__head")
  if (reading) lines.push(reading)
  const senseGuoyu = firstMatch(sectionHtml, /<div\b[^>]*id="sense-guoyu"[^>]*>([\s\S]*)/i) || sectionHtml
  const posSections = extractBalancedBlocks(senseGuoyu, "section", "")
  if (posSections.length) {
    for (const section of posSections) {
      const explicitPos = extractBlockText(section, "gy-pos-badge")
      const fallbackPos = htmlInlineText(firstMatch(section, /<span\b[^>]*>([\s\S]*?)<\/span>/i))
      const pos = explicitPos || (isPartOfSpeechLine(fallbackPos) ? fallbackPos : "")
      if (pos) lines.push(`词性 ${pos}`)
      const body = firstMatch(section, /<div\b[^>]*>([\s\S]*)<\/div>/i) || section
      const senses = extractBalancedBlocks(body, "div", "gy-sense").filter((block) => /gy-sense__body|gy-sense__def/.test(block))
      senses.forEach((sense, index) => {
        const num = extractBlockText(sense, "gy-sense__num") || (senses.length > 1 ? `${index + 1}.` : "")
        const def = extractBlockText(sense, "gy-sense__def")
        if (def) lines.push(num ? `${num} ${def}` : def)
        lines.push(...extractCitationLines(sense))
        lines.push(...extractAlsoLines(sense))
      })
    }
    return lines.length > (reading ? 1 : 0) ? lines : []
  }

  const senses = extractBalancedBlocks(sectionHtml, "div", "gy-sense").filter((block) => /gy-sense__body/.test(block))
  senses.forEach((sense, index) => {
    const pos = extractBlockText(sense, "gy-sense__pos") || extractBlockText(sense, "gy-pos-badge")
    if (pos) lines.push(`词性 ${pos}`)
    const num = extractBlockText(sense, "gy-sense__num") || (senses.length > 1 ? `${index + 1}.` : "")
    const def = extractBlockText(sense, "gy-sense__def")
    if (def) lines.push(num ? `${num} ${def}` : def)
    lines.push(...extractCitationLines(sense))
    lines.push(...extractAlsoLines(sense))
  })
  return lines.length > (reading ? 1 : 0) ? lines : []
}

function parseBasicCharSection(sectionHtml: string): string[] {
  const lines: string[] = []
  const reading = extractReadingLine(sectionHtml, "jbjs-reading__head")
  if (reading) lines.push(reading)

  const itemPattern = /<li\b[^>]*class="[^"]*jbjs-item[^"]*"[^>]*>([\s\S]*?)<\/li>/gi
  let itemMatch: RegExpExecArray | null
  let index = 0
  while ((itemMatch = itemPattern.exec(sectionHtml))) {
    index += 1
    const itemHtml = itemMatch[1]
    const def = extractBlockText(itemHtml, "jbjs-item__def")
    if (def) lines.push(`${index}. ${def}`)
    const example = extractBlockText(itemHtml, "jbjs-item__eg")
    if (example) lines.push(`例如 ${example}`)
  }
  return lines
}

function parseDetailedCharSection(sectionHtml: string): string[] {
  const structured = parseXxjsPosBadgeSections(sectionHtml)
  if (structured.length) return structured
  return formatDictionaryDetailLines(stripHtmlToAnyLines(sectionHtml, false)
    .filter((line) => !/^(详细解释|书证|反馈)$/.test(line))
  )
}

function parseXxjsPosBadgeSections(sectionHtml: string): string[] {
  const lines: string[] = []
  const reading = extractReadingLine(sectionHtml, "xxjs-reading__head")
  if (reading) lines.push(reading)
  const body = extractBalancedBlocks(sectionHtml, "div", "xxjs-body")[0] || sectionHtml
  const sections = extractBalancedBlocks(body, "section", "xxjs-pos-section")
  for (const section of sections) {
    const pos = extractBlockText(section, "xxjs-pos-badge")
    if (pos) lines.push(`词性 ${pos}`)
    const items = extractBalancedBlocks(section, "li", "xxjs-item")
    items.forEach((item, index) => {
      const def = extractBlockText(item, "xxjs-item__def") || htmlInlineText(item)
      if (def) lines.push(`${index + 1}. ${def}`)
      lines.push(...extractCitationLines(item))
      lines.push(...extractAlsoLines(item))
      const english = extractBlockText(item, "xxjs-english__text")
      if (english) lines.push(`英文 ${english}`)
    })
  }
  return lines.length > (reading ? 1 : 0) ? lines : []
}

function isPartOfSpeechLine(line: string): boolean {
  return /^(名|动|形|副|代|介|连|助|叹|量|数|拟声|区别)$/.test(line)
}

function splitInlineReadingPartOfSpeech(line: string): { reading: string; partOfSpeech: string; rest: string } | null {
  const match = line.match(/^(.+?)\s+(名|动|形|副|代|介|连|助|叹|量|数|拟声|区别)(?:\s+(.*))?$/)
  if (!match) return null
  if (!isSectionInlineReading(match[1]) && Array.from(match[1]).length > 4) return null
  return { reading: match[1].trim(), partOfSpeech: match[2], rest: String(match[3] ?? "").trim() }
}

function isSectionInlineReading(line: string): boolean {
  return HAN_RE.test(line) && /[a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/i.test(line) && /[ㄅ-ㄩ]/.test(line)
}

function formatDictionaryDetailLines(lines: string[]): string[] {
  const result: string[] = []
  const skipLabels = new Set(["书证", "例如", "英文"])
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line || skipLabels.has(line)) {
      const next = lines[index + 1]
      if (line === "书证" && next) {
        result.push(`书证 ${next.replace(/^[-*]\s*/, "")}`)
        index += 1
      } else if ((line === "例如" || line === "英文") && next) {
        result.push(`${line} ${next}`)
        index += 1
      }
      continue
    }
    const inline = splitInlineReadingPartOfSpeech(line)
    if (inline) {
      result.push(inline.reading)
      result.push(`词性 ${inline.partOfSpeech}`)
      if (inline.rest) result.push(inline.rest)
      continue
    }
    const posWithRest = line.match(/^(名|动|形|副|代|介|连|助|叹|量|数|拟声|区别)\s+(.+)$/)
    if (posWithRest) {
      result.push(`词性 ${posWithRest[1]}`)
      result.push(posWithRest[2])
      continue
    }
    if (isPartOfSpeechLine(line)) {
      result.push(`词性 ${line}`)
      continue
    }
    if (/^\d+\.$/.test(line)) {
      const next = lines[index + 1]
      if (next) {
        result.push(`${line} ${next}`)
        index += 1
      }
      continue
    }
    if (/^[-*]\s*/.test(line)) {
      result.push(`书证 ${line.replace(/^[-*]\s*/, "")}`)
      continue
    }
    if (/^英文\s*/.test(line) || /^例如\s*/.test(line)) {
      result.push(line)
      continue
    }
    if (isSectionInlineReading(line)) {
      result.push(line)
      continue
    }
    result.push(line)
  }
  return result
}

function parseAncientSection(sectionHtml: string, query: string, allowedAlts: string[]): string[] {
  const sectionId = firstMatch(sectionHtml, /\bid="([^"]+)"/i)
  if (sectionId === "zyzx") {
    return [
      ["字源演变", "glyph-evolution"],
      ["字形对比", "glyph-compare"],
    ].flatMap(([label, className]) => {
      const images = extractImages(extractClassBlockHtml(sectionHtml, className))
      return images.length ? [label, ...images] : []
    })
  }
  const ancientAlts = Array.from(new Set([query, ...allowedAlts, ...extractZdicLinkLabels(sectionHtml)]))
  const images = extractImages(sectionHtml, { allowedAlts: ancientAlts, labelPrefix: query }).slice(0, 2)
  const lines = stripHtmlToLines(sectionHtml)
    .filter((line) => !/^(康熙字典|说文解字|音韵方言|字源字形)$/.test(line))
    .map((line) => line.replace(/^-\s*/, ""))
  return [...images, ...lines]
}

function parsePhonologySection(sectionHtml: string): string[] {
  const rows: string[] = []
  for (const rowHtml of extractBalancedBlocks(sectionHtml, "div", "phon-defs__row")) {
    const label = extractBlockText(rowHtml, "phon-defs__label")
    const value = extractBlockText(rowHtml, "phon-defs__value")
    if (label && value) rows.push(`${label}\t${value}`)
  }
  if (rows.length) return rows

  const lines = stripHtmlToAnyLines(sectionHtml)
    .filter((line) => !/^(音韵方言|概览|韵书|方言|上古音系|中古音|上古音|音标 & 周边语言|方言读音（旧版简文）|音系简文|反馈)$/.test(line))
  return lines
}

function parseSynonymSection(sectionHtml: string): string[] {
  const rows: string[] = []
  const rowPattern = /<div\b[^>]*class="[^"]*synonym-row[^"]*"[^>]*>([\s\S]*?)<\/div>/gi
  let rowMatch: RegExpExecArray | null
  while ((rowMatch = rowPattern.exec(sectionHtml))) {
    const rowHtml = rowMatch[1]
    const label = decodeHtmlEntities(firstMatch(rowHtml, /<span\b[^>]*class="[^"]*synonym-label[^"]*"[^>]*>([\s\S]*?)<\/span>/i).replace(/<[^>]+>/g, " ").trim())
    const words = Array.from(rowHtml.matchAll(/<a\b[^>]*class="[^"]*synonym-tag[^"]*"[^>]*>[\s\S]*?<\/a>/gi), ([link]) => htmlInlineText(link)).filter(Boolean)
    if (label && words.length) rows.push(`${label} ${words.join(" ")}`)
  }
  return rows
}

function parseTranslationSection(sectionHtml: string): string[] {
  const rows: string[] = []
  const rowPattern = /<div\b[^>]*class="[^"]*word-trans__row[^"]*"[^>]*>([\s\S]*?)<\/div>/gi
  let rowMatch: RegExpExecArray | null
  while ((rowMatch = rowPattern.exec(sectionHtml))) {
    const rowHtml = rowMatch[1]
    const lang = decodeHtmlEntities(firstMatch(rowHtml, /<dt\b[^>]*class="[^"]*word-trans__lang[^"]*"[^>]*>([\s\S]*?)<\/dt>/i).replace(/<[^>]+>/g, " ").trim())
    const text = decodeHtmlEntities(firstMatch(rowHtml, /<dd\b[^>]*class="[^"]*word-trans__text[^"]*"[^>]*>([\s\S]*?)<\/dd>/i).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim())
    if (lang && text) rows.push(`${lang} ${text}`)
  }
  return rows
}

function parseZdicSections(html: string, fallbackTitle: string, query: string): ZdicSection[] {
  const source = stripNoise(html)
  const sections: ZdicSection[] = []
  const head = firstMatch(source, /<article\b[^>]*class="[^"]*char-card[^"]*"[^>]*>([\s\S]*?)<\/article>/i)
  const allowedImageAlts = Array.from(new Set([query, ...extractImageAlts(head)]))
  if (head) {
    const lines = parseCharInfoSection(head, query)
    if (lines.length) {
      sections.push({ id: "info", title: "字词信息", lines })
    }
  }

  const dictSections = extractDictSections(source)
  logZDictEvent("解析汉典页面结构", {
    query,
    hasCharInfo: Boolean(head),
    dictSectionCount: dictSections.length,
  })

  for (const sectionHtml of dictSections) {
    const dataTitle = decodeHtmlEntities(firstMatch(sectionHtml, /\bdata-section="([^"]+)"/i)).trim()
    const h2Title = decodeHtmlEntities(firstMatch(sectionHtml, /<h2\b[^>]*>([\s\S]*?)<\/h2>/i).replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim()
    const title = dataTitle || h2Title || "解释"
    const sectionId = firstMatch(sectionHtml, /\bid="([^"]+)"/i)
    const specializedLines =
      sectionId === "jbjs" ? parseBasicCharSection(sectionHtml)
      : sectionId === "xxjs" ? (sectionHtml.includes("xxjs-reading__head") ? parseDetailedCharSection(sectionHtml) : parseWordExplanationSection(sectionHtml))
      : sectionId === "gyjs" ? parseGuoyuSection(sectionHtml)
      : sectionId === "syn" ? parseSynonymSection(sectionHtml)
      : sectionId === "trans" ? parseTranslationSection(sectionHtml)
      : sectionId === "yyfy" ? parsePhonologySection(sectionHtml)
      : sectionId === "kxzd" || sectionId === "swjz" || sectionId === "zyzx" ? parseAncientSection(sectionHtml, query, allowedImageAlts)
      : []
    const lines = (specializedLines.length || sectionId === "zyzx" ? specializedLines : stripHtmlToLines(sectionHtml))
      .filter((line) => line !== title && line !== h2Title)
    if (lines.length) sections.push({ id: sectionId, title, lines })
  }

  if (!sections.length) {
    const lines = stripHtmlToLines(source)
    if (lines.length) sections.push({ title: fallbackTitle, lines })
  }
  return sections
}

function extractDictSections(source: string): string[] {
  const starts: number[] = []
  const startPattern = /<section\b[^>]*class="[^"]*dict-section[^"]*"[^>]*>/gi
  let match: RegExpExecArray | null
  while ((match = startPattern.exec(source))) {
    starts.push(match.index)
  }
  return starts.map((start, index) => {
    const end = starts[index + 1] ?? source.indexOf("</main>", start)
    return source.slice(start, end > start ? end : undefined)
  })
}

function extractTitle(html: string, fallback: string): string {
  const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]
  const title = h1 ?? html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]
  const cleaned = title
    ? decodeHtmlEntities(title.replace(/<[^>]+>/g, "").replace(/_汉典.*$/i, "").trim())
    : ""
  return cleaned || fallback
}

function isChineseQuery(text: string): boolean {
  const normalized = text.replace(/\s+/g, "")
  return normalized.length > 0 && PURE_HAN_RE.test(normalized)
}

function normalizeQuery(text: string): string {
  return text.replace(/\s+/g, "")
}

async function lookupZdic(rawQuery: string): Promise<ZdicResult> {
  const query = normalizeQuery(rawQuery)
  if (!isChineseQuery(query)) {
    logZDictEvent("拒绝非中文查询", {
      rawQuery: summarizeText(rawQuery),
      normalizedQuery: query,
    })
    throw new Error("仅支持查询中文汉字或词语")
  }
  const encodedQuery = encodeURIComponent(query)
  const requestUrl = `https://zdic.net/hans/${encodedQuery}`
  const startedAt = Date.now()
  logZDictEvent("开始查询汉典", {
    query,
    requestUrl,
  })
  const response = await fetch(requestUrl)
  const url = String((response as any).url || requestUrl)
  logZDictEvent("收到汉典响应", {
    query,
    status: response.status,
    ok: response.ok,
    url,
    elapsedMs: Date.now() - startedAt,
  })
  if (!response.ok) {
    logZDictError("汉典请求失败", {
      query,
      status: response.status,
      url,
      elapsedMs: Date.now() - startedAt,
    })
    throw new Error(`汉典返回 ${response.status}`)
  }
  const html = await response.text()
  const title = extractTitle(html, query)
  const sections = parseZdicSections(html, title, query)
  const finalSections = sections.length ? sections : [{ title: "查询结果", lines: ["未从页面中解析到可展示内容。"] }]
  logZDictEvent("汉典查询解析完成", {
    query,
    title,
    url,
    htmlLength: html.length,
    elapsedMs: Date.now() - startedAt,
    sectionCount: finalSections.length,
    sections: finalSections.map((section) => ({
      title: section.title,
      lineCount: section.lines.length,
    })),
  })
  return {
    query,
    url,
    title,
    sections: finalSections,
  }
}

function glassSurface(cornerRadius: number) {
  const supportsGlass = Number.parseInt(Device.systemVersion, 10) >= 26
  const shape = { type: "rect" as const, cornerRadius }
  return {
    background: supportsGlass ? undefined : { style: "secondarySystemBackground" as const, shape },
    glassEffect: supportsGlass ? shape : undefined,
  }
}

function GlassPanel(props: {
  children: any
  padding?: any
  frame?: any
  cornerRadius?: number
  spacing?: number
}) {
  const radius = props.cornerRadius ?? 12
  return (
    <ZStack
      alignment="topLeading"
      frame={props.frame ?? { maxWidth: "infinity", alignment: "topLeading" as any }}
      {...glassSurface(radius)}
    >
      <VStack
        spacing={props.spacing ?? 10}
        padding={props.padding ?? 12}
        frame={{ maxWidth: "infinity", alignment: "topLeading" as any }}
      >
        {props.children}
      </VStack>
    </ZStack>
  )
}

async function copyText(text: string) {
  if (!text) return
  await Pasteboard.setString(text)
  hapticSuccess()
}

async function openUrl(url: string) {
  if (!url) return
  try {
    await Safari.openURL(url)
  } catch {
    await copyText(url)
  }
}

function ResultLine(props: {
  line: string
  onQuery?: (text: string) => void
}) {
  const { line, onQuery } = props
  if (/^SVG\s+/.test(line)) return <SvgThumb line={line} />
  const imageLine = line.match(/^图片\s+(.+?)\s+(https?:\/\/\S+)$/)
  if (imageLine) return <Text font="caption" foregroundStyle="secondaryLabel">{imageLine[1]}</Text>

  const numbered = line.match(/^(\d+\.)\s*(.+)$/)
  const labeled = line.match(/^(词性|拼音|注音|部首|部外|总笔画|统一码|笔顺|字形结构|字形分析|繁体|异体|英文|英语|德语|法语|日语|韩语|书证|近义词|反义词|例如)\s+(.+)$/)
  const bullet = line.startsWith("- ")
  const tone = lineTone(line)
  const foregroundStyle =
    /^反义词|^词性/.test(line) ? "systemRed"
    : tone === "translation" ? "systemBlue"
    : tone === "example" ? "systemGreen"
    : "label"
  const text = labeled?.[2] ?? numbered?.[2] ?? (bullet ? line.slice(2).trim() : line)
  const linkColor = labeled && /^(近义词|反义词)$/.test(labeled[1]) ? foregroundStyle : "systemBlue"

  return (
    <HStack spacing={8} alignment="top" frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {numbered || bullet ? (
        <HStack spacing={8}>
          <Text font="subheadline" foregroundStyle="secondaryLabel" monospacedDigit>
            {numbered?.[1] ?? "•"}
          </Text>
          <Rectangle fill={DICTIONARY_RED} frame={{ width: 1, height: 15 }} />
        </HStack>
      ) : labeled ? (
        <Text
          font="caption"
          foregroundStyle={foregroundStyle}
          padding={{ horizontal: 6, vertical: 3 }}
          background={{ style: "tertiarySystemFill", shape: { type: "rect", cornerRadius: 5 } }}
        >
          {labeled[1]}
        </Text>
      ) : null}
      {text.includes("[[LINK|") ? (
        <Text
          font={tone === "definition" ? "body" : "subheadline"}
          foregroundStyle={foregroundStyle}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
          styledText={linkedText(text, onQuery, linkColor)}
        />
      ) : (
        <Text
          font={tone === "definition" ? "body" : "subheadline"}
          foregroundStyle={foregroundStyle}
          frame={{ maxWidth: "infinity", alignment: "leading" }}
          multilineTextAlignment="leading"
          selectionDisabled={false}
        >
          {text}
        </Text>
      )}
    </HStack>
  )
}

function SvgThumb(props: {
  line: string
  compact?: boolean
}) {
  const svgLine = props.line.match(/^SVG\s+(.+?)\s+(https?:\/\/\S+)$/)
  if (!svgLine) return null
  return <GlyphThumbnail key={svgLine[2]} url={svgLine[2]} label={svgLine[1]} compact={props.compact} />
}

function GlyphThumbnail(props: { url: string; label: string; compact?: boolean }) {
  const [svg, setSvg] = useState<string | null | undefined>(undefined)
  useEffect(() => {
    let active = true
    void loadGlyphSvg(props.url).then((code) => {
      if (active) setSvg(code)
    }, (error) => {
      if (!active) return
      setSvg(null)
      logZDictError("字形图片加载失败", { url: props.url, error: String(error) })
    })
    return () => { active = false }
  }, [props.url])

  const size = props.compact ? 72 : 92
  const inner = props.compact ? 58 : 76
  return (
    <VStack spacing={4} frame={{ width: size }}>
      <ZStack
        frame={{ width: size, height: size }}
        background={{ style: svg ? "white" : "secondarySystemBackground", shape: { type: "rect", cornerRadius: 8 } }}
        clipShape={{ type: "rect", cornerRadius: 8 }}
      >
        {svg ? (
          <SVG code={svg} resizable scaleToFit frame={{ width: inner, height: inner }} />
        ) : svg === null ? (
          <Image systemName="exclamationmark.triangle" foregroundStyle="secondaryLabel" accessibilityLabel="字形图片加载失败" />
        ) : <ProgressView progressViewStyle="circular" />}
      </ZStack>
      <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>{props.label}</Text>
    </VStack>
  )
}

function SectionLines(props: {
  section: ZdicSection
  onQuery?: (text: string) => void
}) {
  const { id, title, lines } = props.section
  if (id === "yyfy" || /音[韵韻]方言/.test(title)) return <PhonologyTable lines={lines} onQuery={props.onQuery} />
  if (id === "zyzx") {
    const comparisonIndex = lines.indexOf("字形对比")
    const galleries = comparisonIndex > 0
      ? [lines.slice(0, comparisonIndex), lines.slice(comparisonIndex)]
      : [lines]
    return (
      <VStack spacing={14} alignment="leading">
        {galleries.map(([label, ...images]) => (
          <VStack key={label} spacing={8} alignment="leading">
            <Text font="subheadline" fontWeight="semibold">{label}</Text>
            <ScrollView axes="horizontal" scrollIndicator="hidden" frame={{ maxWidth: "infinity" }}>
              <HStack spacing={8}>
                {images.map((line, index) => <SvgThumb key={index} line={line} compact />)}
              </HStack>
            </ScrollView>
          </VStack>
        ))}
      </VStack>
    )
  }
  if (id === "xxjs" || id === "gyjs" || /详细解释|詳細解釋|国语辞典|國語辭典/.test(title)) {
    return <DictionaryDetailView lines={lines} onQuery={props.onQuery} />
  }
  const svg = id === "kxzd" || id === "swjz" ? lines.find((line) => /^SVG\s+/.test(line)) : undefined
  const textLines = svg ? lines.filter((line) => !/^SVG\s+/.test(line)) : lines
  return (
    <HStack spacing={10} alignment="top">
      {svg ? <SvgThumb line={svg} /> : null}
      <VStack spacing={8} alignment="leading" frame={{ maxWidth: "infinity" }}>
        {textLines.map((line, index) => <ResultLine key={index} line={line} onQuery={props.onQuery} />)}
      </VStack>
    </HStack>
  )
}

function DictionaryDetailView(props: {
  lines: string[]
  onQuery?: (text: string) => void
}) {
  return (
    <VStack spacing={14} alignment="leading">
      {groupDefinitionLines(props.lines).map((group, index) => (
        <HStack key={index} spacing={10} alignment="top">
          {group.pos ? (
            <Text
              font="caption"
              fontWeight="semibold"
              foregroundStyle="white"
              padding={{ horizontal: 6, vertical: 4 }}
              background={{ style: DICTIONARY_RED, shape: { type: "rect", cornerRadius: 5 } }}
            >
              {group.pos}
            </Text>
          ) : null}
          <VStack spacing={8} alignment="leading" frame={{ maxWidth: "infinity" }}>
            {group.lines.map((line, lineIndex) => <ResultLine key={lineIndex} line={line} onQuery={props.onQuery} />)}
          </VStack>
        </HStack>
      ))}
    </VStack>
  )
}

function PhonologyTable(props: {
  lines: string[]
  onQuery?: (text: string) => void
}) {
  return (
    <Grid alignment="topLeading" horizontalSpacing={12} verticalSpacing={0}>
      <GridRow>
        <Text font="caption" fontWeight="semibold" foregroundStyle="secondaryLabel"
          frame={{ width: 82, alignment: "leading" }} padding={{ vertical: 7 }}>类别</Text>
        <Text font="caption" fontWeight="semibold" foregroundStyle="secondaryLabel"
          frame={{ maxWidth: "infinity", alignment: "leading" }} padding={{ vertical: 7 }}>读音</Text>
      </GridRow>
      {props.lines.flatMap((line, index) => {
        const separator = line.indexOf("\t")
        const label = separator < 0 ? "" : line.slice(0, separator)
        const value = separator < 0 ? line : line.slice(separator + 1)
        return [
          <Divider key={`rule-${index}`} />,
          <GridRow key={index} alignment="top">
            <Text font="subheadline" foregroundStyle="secondaryLabel" padding={{ vertical: 8 }}>{label}</Text>
            <VStack alignment="leading" padding={{ vertical: 8 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
              <ResultLine line={value} onQuery={props.onQuery} />
            </VStack>
          </GridRow>,
        ]
      })}
      <Divider />
    </Grid>
  )
}

function TokenSelectionPanel(props: {
  tokens: DictToken[]
  selectedIds: string[]
  onToggle: (token: DictToken) => void
}) {
  const suppressTapAfterDragRef = useRef(false)
  const draggedTokenIdsRef = useRef<Set<string>>(new Set())
  const estimatedPanelWidth = Math.max(120, Device.screen.width - 56)
  const estimatedLayout = layoutTokens(props.tokens, estimatedPanelWidth, false)
  const tokenAreaHeight = estimatedLayout.rows.length
    ? estimatedLayout.rows.length * estimatedLayout.rowHeight + Math.max(0, estimatedLayout.rows.length - 1) * estimatedLayout.spacing
    : 32
  const panelHeight = Math.min(180, tokenAreaHeight + 16)
  return (
    <ZStack
      alignment="topLeading"
      frame={{ maxWidth: "infinity", height: panelHeight, alignment: "topLeading" as any }}
      background={{ style: "secondarySystemBackground", shape: { type: "rect", cornerRadius: 12 } }}
    >
      <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity", alignment: "topLeading" }} padding={8}>
        <GeometryReader>
          {(proxy) => {
            const fallbackWidth = Math.max(120, Device.screen.width - 56)
            const contentWidth = proxy.size.width > 40 ? proxy.size.width : fallbackWidth
            const layout = layoutTokens(props.tokens, contentWidth, false)
            const targets = layout.rows.flatMap((row) => row.targets)
            const toggleHitToken = (x: number, y: number) => {
              const token = hitToken(targets, x, y)
              if (!token || draggedTokenIdsRef.current.has(token.id)) return
              suppressTapAfterDragRef.current = true
              draggedTokenIdsRef.current.add(token.id)
              props.onToggle(token)
            }
            const selectGesture = DragGesture({ minDistance: 24, coordinateSpace: "local" })
              .onChanged((gesture) => {
                const dx = Math.abs(Number(gesture.translation?.width ?? 0))
                const dy = Math.abs(Number(gesture.translation?.height ?? 0))
                if (dx <= dy * 1.8) return
                toggleHitToken(pointNumber(gesture.startLocation?.x), pointNumber(gesture.startLocation?.y))
                toggleHitToken(pointNumber(gesture.location?.x), pointNumber(gesture.location?.y))
              })
              .onEnded(() => {
                draggedTokenIdsRef.current.clear()
                ;(globalThis as any).setTimeout?.(() => {
                  suppressTapAfterDragRef.current = false
                }, 120)
              })
            return (
              <ScrollView axes="vertical" scrollIndicator="hidden" frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
                {props.tokens.length ? (
                  <VStack
                    spacing={layout.spacing}
                    frame={{ width: contentWidth, alignment: "topLeading" as any }}
                    simultaneousGesture={selectGesture}
                  >
                    {layout.rows.map((row) => (
                      <HStack
                        key={`row-${row.y}`}
                        spacing={layout.spacing}
                        frame={{ width: contentWidth, height: layout.rowHeight, alignment: "leading" as any }}
                      >
                        {row.tokens.map(({ token, width }) => {
                          const selected = props.selectedIds.includes(token.id)
                          return (
                            <ZStack
                              key={token.id}
                              frame={{ width, height: layout.rowHeight }}
                              background={{ style: selected ? DICTIONARY_RED : "tertiarySystemFill", shape: { type: "rect", cornerRadius: 8 } }}
                              clipShape={{ type: "rect", cornerRadius: 8 } as any}
                              onTapGesture={() => {
                                if (suppressTapAfterDragRef.current) return
                                hapticLight()
                                props.onToggle(token)
                              }}
                            >
                              <Text
                                font="body"
                                foregroundStyle={selected ? "white" : "label"}
                                padding={{ top: 8, bottom: 8, leading: 12, trailing: 12 }}
                                lineLimit={1}
                                allowsTightening
                                frame={{ width, height: layout.rowHeight, alignment: "center" as any }}
                              >
                                {token.text}
                              </Text>
                            </ZStack>
                          )
                        })}
                      </HStack>
                    ))}
                  </VStack>
                ) : (
                  <Text foregroundStyle="secondaryLabel">没有可用的分词结果</Text>
                )}
              </ScrollView>
            )
          }}
        </GeometryReader>
      </VStack>
    </ZStack>
  )
}

type QueryLinkHandler = (text: string) => void

function EntryHeader(props: { query: string; lines: string[]; onQuery?: QueryLinkHandler }) {
  const single = Array.from(props.query).length === 1
  const headword = (
    <VStack spacing={5} alignment="leading">
      <Text font={single ? 68 : "largeTitle"} fontDesign="serif" fontWeight="bold" foregroundStyle="label">
        {props.query}
      </Text>
      <Rectangle fill={DICTIONARY_RED} frame={{ width: single ? 68 : 40, height: 2 }} />
    </VStack>
  )
  const metadata = props.lines.map((line, index) => <ResultLine key={index} line={line} onQuery={props.onQuery} />)
  return single ? (
    <HStack spacing={16} padding={{ vertical: 4 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {headword}
      <VStack spacing={5} alignment="leading">{metadata}</VStack>
    </HStack>
  ) : (
    <VStack spacing={8} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {headword}
      {metadata}
    </VStack>
  )
}

function ResultPages(props: { result: ZdicResult; onQuery?: QueryLinkHandler }) {
  const { result, onQuery } = props
  const [pageIndex, setPageIndex] = useState(0)
  const { headerLines, pages } = useMemo(() => {
    const headerLines: string[] = []
    const sections = result.sections.map((section) => {
      if (section.id !== "info") return section
      const lines = section.lines.filter((line) => {
        if (/^(拼音|注音|部首|总笔画)\s+/.test(line)) {
          headerLines.push(line)
          return false
        }
        return line !== result.query
      })
      return { ...section, lines }
    })
    return { headerLines, pages: groupResultSections(sections) }
  }, [result])

  const views = pages.map((page, index) => (
    <ScrollView key={page.title} tag={index} axes="vertical" frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      <VStack spacing={14} alignment="leading" padding={{ top: 4, bottom: 14 }} frame={{ maxWidth: "infinity" }}>
        {page.sections.map((section, sectionIndex) => (
          <VStack key={sectionIndex} spacing={9} alignment="leading" frame={{ maxWidth: "infinity" }}>
            <Divider />
            <Text font="headline" foregroundStyle="label">{section.title}</Text>
            <SectionLines section={section} onQuery={onQuery} />
          </VStack>
        ))}
        <Divider />
        <Button buttonStyle="plain" action={() => void openUrl(result.url)}>
          <VStack spacing={3} alignment="leading" foregroundStyle="systemBlue">
            <HStack spacing={4}>
              <Text font="subheadline" fontWeight="medium">汉典原文</Text>
              <Image systemName="arrow.up.right" imageScale="small" />
            </HStack>
            <Text font="caption" multilineTextAlignment="leading">{displayUrl(result.url)}</Text>
          </VStack>
        </Button>
      </VStack>
    </ScrollView>
  ))

  return (
    <VStack spacing={10} alignment="leading" frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      <EntryHeader query={result.query} lines={headerLines} onQuery={onQuery} />
      {pages.length > 1 ? (
        <Picker
          title="词条章节"
          value={pageIndex}
          onChanged={setPageIndex}
          pickerStyle="segmented"
          frame={{ maxWidth: "infinity" }}
        >
          {pages.map((item, itemIndex) => <Text key={item.title} tag={itemIndex}>{item.title}</Text>)}
        </Picker>
      ) : null}
      {pages.length > 1 ? (
        <TabView
          tabViewStyle="pageNeverDisplayIndex"
          tabIndex={pageIndex}
          onTabIndexChanged={setPageIndex}
          frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        >
          {views}
        </TabView>
      ) : views[0]}
    </VStack>
  )
}

function ResultView(props: {
  result: ZdicResult | null
  loading: boolean
  errorText: string
  emptyText?: string
  onQuery?: QueryLinkHandler
}) {
  if (!props.loading && !props.errorText && props.result) {
    return <ResultPages key={props.result.query} result={props.result} onQuery={props.onQuery} />
  }
  return (
    <VStack spacing={10} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      {props.loading ? (
        <ProgressView progressViewStyle="circular" />
      ) : (
        <Image
          systemName={props.errorText ? "exclamationmark.circle" : "book"}
          font="largeTitle"
          foregroundStyle="systemRed"
        />
      )}
      <Text font="subheadline" foregroundStyle="secondaryLabel" multilineTextAlignment="center">
        {props.loading ? "正在查询汉典" : props.errorText ? "查询失败" : props.emptyText ?? "选择中文词条后查询。"}
      </Text>
      {!props.loading && props.errorText ? (
        <Text font="caption" foregroundStyle="secondaryLabel" multilineTextAlignment="center">{props.errorText}</Text>
      ) : null}
    </VStack>
  )
}

export {
  DICTIONARY_RED,
  GlassPanel,
  ResultView,
  TokenSelectionPanel,
  copyText,
  glassSurface,
  hapticLight,
  hapticSuccess,
  isChineseQuery,
  logZDictError,
  logZDictEvent,
  lookupZdic,
  normalizeQuery,
  selectedTokenText,
  tokenizeWords,
}

export type { DictToken, ZdicResult }

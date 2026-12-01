import type { AnniversaryEvent, AnniversaryWidgetSize } from './types'

const previewEventKey = 'memoryDaysPreviewEventId'

function getEventWidgetSize(event: AnniversaryEvent): AnniversaryWidgetSize {
  return event.widgetSize ?? 'systemMedium'
}

export function getWidgetPreviewOptions(event: AnniversaryEvent) {
  const label = event.cardName?.trim() || '当前卡片'
  return {
    family: getEventWidgetSize(event),
    parameters: {
      options: { [label]: JSON.stringify({ [previewEventKey]: event.id }) },
      default: label
    }
  }
}

function readPreviewEventId(parameter: string): string | undefined {
  if (!parameter.includes(previewEventKey)) return undefined
  try {
    const raw = parameter.trim()
    const parsed = JSON.parse(raw.startsWith('%') ? decodeURIComponent(raw) : raw)
    const id = parsed?.[previewEventKey]
    return typeof id === 'string' && id.length > 0 ? id : undefined
  } catch {
    return undefined
  }
}

function normalizeCardName(value: unknown): string {
  let text = String(value ?? '')
  if (text.includes('%')) {
    try {
      text = decodeURIComponent(text)
    } catch {
      // 保留原始参数继续匹配。
    }
  }
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/\u3000/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function unquoteCardName(value: string): string {
  const text = normalizeCardName(value)
  const first = text[0]
  const last = text[text.length - 1]
  if (
    text.length >= 2 &&
    ((first === '"' && last === '"') ||
      (first === "'" && last === "'") ||
      (first === '“' && last === '”') ||
      (first === '‘' && last === '’'))
  ) {
    return normalizeCardName(text.slice(1, -1))
  }
  return text
}

function readWidgetCardName(parameter: string): string {
  const raw = normalizeCardName(parameter)
  if (!raw) return ''
  try {
    const parsed = JSON.parse(raw)
    if (typeof parsed === 'string') return unquoteCardName(parsed)
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>
      return unquoteCardName(
        String(record.cardName ?? record.name ?? record.parameter ?? record.value ?? record.title ?? '')
      )
    }
  } catch {
    // 普通文本参数不需要 JSON 解析。
  }
  return unquoteCardName(raw)
}

function getCardName(events: AnniversaryEvent[]): string {
  for (const event of events) {
    const name = normalizeCardName(event.cardName)
    if (name) return name
  }
  return ''
}

function chunkPairs<T>(items: T[]): T[][] {
  const pairs: T[][] = []
  for (let index = 0; index < items.length; index += 2) {
    pairs.push(items.slice(index, index + 2))
  }
  return pairs
}

function compareLargePartOrder(a: AnniversaryEvent, b: AnniversaryEvent): number {
  const indexA = a.largePartIndex
  const indexB = b.largePartIndex
  if (typeof indexA === 'number' && typeof indexB === 'number' && indexA !== indexB) return indexA - indexB
  if (typeof indexA === 'number' && typeof indexB !== 'number') return -1
  if (typeof indexA !== 'number' && typeof indexB === 'number') return 1
  return a.createdAt - b.createdAt
}

function buildLargeEventCards(events: AnniversaryEvent[]): AnniversaryEvent[][] {
  const largeEvents = events
    .filter(event => getEventWidgetSize(event) === 'systemLarge')
    .sort((a, b) => a.createdAt - b.createdAt)
  const grouped = new Map<string, AnniversaryEvent[]>()
  const ungrouped: AnniversaryEvent[] = []

  for (const event of largeEvents) {
    const groupId = event.largeGroupId
    if (!groupId) {
      ungrouped.push(event)
      continue
    }
    const group = grouped.get(groupId) ?? []
    group.push(event)
    grouped.set(groupId, group)
  }

  const groupedCards = Array.from(grouped.values(), group => group.sort(compareLargePartOrder))
  return [...groupedCards, ...chunkPairs(ungrouped)]
}

export function selectWidgetEvents(events: AnniversaryEvent[], targetSize: AnniversaryWidgetSize | null, parameter: string): AnniversaryEvent[] {
  if (!targetSize) return []
  const cards = targetSize === 'systemLarge'
    ? buildLargeEventCards(events)
    : events.filter(event => getEventWidgetSize(event) === targetSize).map(event => [event])

  const previewEventId = readPreviewEventId(parameter)
  if (previewEventId) {
    return cards.find(card => card.some(event => event.id === previewEventId)) ?? []
  }

  const normalizedParameter = normalizeCardName(readWidgetCardName(parameter))
  if (normalizedParameter) {
    return cards.find(card => normalizeCardName(getCardName(card)) === normalizedParameter) ?? []
  }

  const unnamedCard = cards.find(card => getCardName(card).length === 0)
  if (unnamedCard) return unnamedCard

  return cards.length === 1 ? cards[0] : []
}

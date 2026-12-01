import { formatDateKey, getCountdownDisplay, getEventDisplayLabel, getNextOccurrence } from '../dateUtils'
import type { AnniversaryWidgetSize, OccurrenceInfo, Person } from '../types'

export interface TimelineDay {
  key: string
  date: Date
  items: OccurrenceInfo[]
}

interface TimelineMonth {
  key: string
  year: number
  month: number
  past: boolean
  days: TimelineDay[]
}

export function buildTimelineMonths(occurrences: OccurrenceInfo[], showPast: boolean): TimelineMonth[] {
  const months = new Map<string, TimelineMonth>()
  const sorted = occurrences.filter(item => showPast || item.daysLeft >= 0)
  sorted.sort((a, b) => {
    const pastA = a.daysLeft < 0
    const pastB = b.daysLeft < 0
    if (pastA !== pastB) return pastA ? 1 : -1
    if (a.daysLeft !== b.daysLeft) return pastA ? b.daysLeft - a.daysLeft : a.daysLeft - b.daysLeft
    return Number(!!b.event.isPinned) - Number(!!a.event.isPinned)
  })

  for (const item of sorted) {
    const year = item.nextDate.getFullYear()
    const month = item.nextDate.getMonth() + 1
    const past = item.daysLeft < 0
    const key = `${past ? 'past' : 'upcoming'}-${year}-${month}`
    let bucket = months.get(key)
    if (!bucket) {
      bucket = { key, year, month, past, days: [] }
      months.set(key, bucket)
    }
    const dateKey = formatDateKey(item.nextDate)
    let day = bucket.days[bucket.days.length - 1]
    if (!day || day.key !== dateKey) {
      day = { key: dateKey, date: item.nextDate, items: [] }
      bucket.days.push(day)
    }
    day.items.push(item)
  }
  return [...months.values()]
}

export function groupTimelineEntries(items: OccurrenceInfo[]): OccurrenceInfo[][] {
  const entries = new Map<string, OccurrenceInfo[]>()
  for (const item of items) {
    const { event, person } = item
    const key = JSON.stringify([
      person.id, event.type, getEventDisplayLabel(event), event.gregorianDate,
      event.isLunar, event.lunarMonth, event.lunarDay, event.isLeapMonth,
      event.repeatMonthly, event.repeatYearly
    ])
    const group = entries.get(key)
    if (group) group.push(item)
    else entries.set(key, [item])
  }
  return [...entries.values()]
}

export function getTimelinePhotos(items: OccurrenceInfo[]): Person[] {
  const photos = new Map<string, Person>()
  for (const { event, person } of items) {
    const path = event.photoPath || person.avatarPath
    const key = path ? `photo:${path}` : `person:${person.id}`
    if (!photos.has(key)) photos.set(key, path === person.avatarPath ? person : { ...person, avatarPath: path })
  }
  return [...photos.values()]
}

export const timelinePhotoEdge = 44
export const timelinePhotoGap = 6

export function layoutTimelinePhotos(photos: Person[], width: number) {
  const edge = Math.min(timelinePhotoEdge, Math.floor(width))
  if (!(edge > 0)) return { edge: 0, groups: [], overflow: photos.length }

  const columns = Math.min(photos.length, Math.floor((width + timelinePhotoGap) / (edge + timelinePhotoGap)))
  const groups: Person[][] = Array.from({ length: columns }, () => [])
  const visible = photos.slice(0, columns * 3)
  visible.forEach((person, index) => groups[index % columns].push(person))
  return { edge, groups, overflow: photos.length - visible.length }
}

export function getTimelineTiming(item: OccurrenceInfo, today: Date) {
  const { event, nextDate, daysLeft } = item
  const { main, suffix, canToggle } = getCountdownDisplay(event, nextDate, daysLeft, today)
  const countdown = suffix.length > 1 ? `${main} ${suffix}` : main + suffix
  const repeats = event.repeatMonthly || event.repeatYearly
  const text = daysLeft < 0
    ? repeats ? `${countdown} · 暂无下次日期` : countdown
    : daysLeft > 0 && repeats ? `下次 · ${countdown}` : countdown
  const nextAnniversary = daysLeft < 0 && !repeats
    ? getNextOccurrence({ ...event, repeatYearly: true }, today)
    : null
  return { text, canToggle, nextAnniversary }
}

function compareCardOccurrences(a: OccurrenceInfo, b: OccurrenceInfo): number {
  const pinOrder = Number(!!b.event.isPinned) - Number(!!a.event.isPinned)
  if (pinOrder !== 0) return pinOrder
  const pastA = a.daysLeft < 0
  const pastB = b.daysLeft < 0
  if (pastA !== pastB) return pastA ? 1 : -1
  return pastA ? b.daysLeft - a.daysLeft : a.daysLeft - b.daysLeft
}

export function buildAlbumCardGroups(occurrences: OccurrenceInfo[], size: AnniversaryWidgetSize, showPast: boolean): OccurrenceInfo[][] {
  const sized = occurrences.filter(item => (item.event.widgetSize ?? 'systemMedium') === size)
  const isVisible = (item: OccurrenceInfo) => showPast || item.daysLeft >= 0
  if (size !== 'systemLarge') {
    return sized.filter(isVisible).sort(compareCardOccurrences).map(item => [item])
  }

  const grouped = new Map<string, OccurrenceInfo[]>()
  const legacy: OccurrenceInfo[] = []
  for (const item of sized) {
    const id = item.event.largeGroupId
    if (!id) {
      legacy.push(item)
      continue
    }
    const group = grouped.get(id) ?? []
    group.push(item)
    grouped.set(id, group)
  }

  const groups = [...grouped.values()].map(group => group.sort((a, b) => {
    const indexA = a.event.largePartIndex ?? Infinity
    const indexB = b.event.largePartIndex ?? Infinity
    return indexA === indexB ? a.event.createdAt - b.event.createdAt : indexA - indexB
  }))
  legacy.sort((a, b) => a.event.createdAt - b.event.createdAt)
  for (let i = 0; i < legacy.length; i += 2) groups.push(legacy.slice(i, i + 2))

  // Filter whole cards so one past record cannot leave half a large card blank.
  return groups.flatMap(group => {
    const firstVisible = group.filter(isVisible).sort(compareCardOccurrences)[0]
    return firstVisible ? [{ group, firstVisible }] : []
  }).sort((a, b) => compareCardOccurrences(a.firstVisible, b.firstVisible)).map(({ group }) => group)
}

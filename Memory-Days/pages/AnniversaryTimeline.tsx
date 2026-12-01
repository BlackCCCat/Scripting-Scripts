import { Button, EmptyView, HStack, Image, Section, Text, VStack, useState } from 'scripting'
import { EmptyState } from '../components'
import { formatDateCN, formatLunar, getCountdownDisplay, getEventDisplayLabel } from '../dateUtils'
import type { AnniversaryEvent, OccurrenceInfo } from '../types'
import { buildTimelineMonths, getTimelineTiming, groupTimelineEntries, type TimelineDay } from './homeCollections'
import { TimelinePhotos } from './TimelinePhotos'

const dateAccent = { light: '#BC382F', dark: '#FF766A' } as const
const cardRect = { type: 'rect', style: 'continuous' } as const
const rowShape = { ...cardRect, cornerRadius: 18 } as const
const summaryShape = { ...cardRect, cornerRadii: { topLeading: 18, topTrailing: 18, bottomLeading: 0, bottomTrailing: 0 } } as const
const optionsShape = { ...cardRect, cornerRadii: { topLeading: 0, topTrailing: 0, bottomLeading: 18, bottomTrailing: 18 } } as const
const sizeLabels = { systemLarge: '大号', systemMedium: '中号', systemSmall: '小号' }
const toggleTitle = (item: OccurrenceInfo) => item.event.showYearsAndDays ? '按总天数显示' : '按年和天显示'

interface AnniversaryTimelineProps {
  occurrences: OccurrenceInfo[]
  showPast: boolean
  today: Date
  onSelectEvent: (event: AnniversaryEvent) => void
  onPreviewEvent: (event: AnniversaryEvent) => void
  onToggleCountdownFormat: (event: AnniversaryEvent) => void
}

type TimelineCardActions = Pick<AnniversaryTimelineProps, 'onSelectEvent' | 'onPreviewEvent' | 'onToggleCountdownFormat'>

function TimelineEntry({ item, today, pinned, expanded, onExpand, onSelectEvent, onToggleCountdownFormat }: {
  item: OccurrenceInfo
  today: Date
  pinned: boolean
  expanded: boolean
  onExpand?: () => void
} & Pick<AnniversaryTimelineProps, 'onSelectEvent' | 'onToggleCountdownFormat'>) {
  const { event, person } = item
  const title = `${person.name} · ${getEventDisplayLabel(event)}`
  const { text: timing, canToggle, nextAnniversary } = getTimelineTiming(item, today)
  const lunar = event.isLunar && event.lunarMonth && event.lunarDay
    ? formatLunar(event.lunarMonth, event.lunarDay, event.isLeapMonth)
    : null
  const label = (
    <HStack spacing={8} frame={{ maxWidth: Infinity, minHeight: 44, alignment: 'leading' }} contentShape="rect">
      <VStack alignment="leading" spacing={3} frame={{ maxWidth: Infinity, alignment: 'leading' }} fixedSize={{ horizontal: false, vertical: true }}>
        <Text font="headline" foregroundStyle="label">{title}</Text>
        <Text font="subheadline" foregroundStyle="secondaryLabel">{lunar ? `${timing} · ${lunar}` : timing}</Text>
        {nextAnniversary ? <Text font="subheadline" foregroundStyle="secondaryLabel">下次周年：{formatDateCN(nextAnniversary)}</Text> : null}
      </VStack>
      {pinned ? <Image systemName="pin.fill" font="caption2" foregroundStyle="secondaryLabel" /> : null}
      {onExpand ? <Image systemName={expanded ? 'chevron.up' : 'chevron.down'} font="subheadline" foregroundStyle="secondaryLabel" frame={{ width: 20, height: 20 }} /> : null}
    </HStack>
  )

  return (
    <Button
      action={onExpand ?? (() => onSelectEvent(event))}
      buttonStyle="plain"
      accessibilityValue={onExpand ? (expanded ? '已展开' : '已收起') : undefined}
      contextMenu={!onExpand && canToggle ? { menuItems: (
        <Button title={toggleTitle(item)} systemImage="calendar" action={() => onToggleCountdownFormat(event)} />
      ) } : undefined}
    >
      {label}
    </Button>
  )
}

function TimelineEntryOptions({ items, today, onSelectEvent, onPreviewEvent, onToggleCountdownFormat }: {
  items: OccurrenceInfo[]
  today: Date
} & TimelineCardActions) {
  const { event, nextDate, daysLeft } = items[0]
  const { canToggle } = getCountdownDisplay(event, nextDate, daysLeft, today)
  const names = items.map(({ event }) => [event.cardName?.trim(), sizeLabels[event.widgetSize ?? 'systemMedium']].filter(Boolean).join(' · '))
  return (
    <VStack
      alignment="leading"
      spacing={4}
      frame={{ maxWidth: Infinity, alignment: 'leading' }}
      padding={{ bottom: 12, horizontal: 14 }}
      background="secondarySystemGroupedBackground"
      clipShape={optionsShape}
      listRowInsets={{ top: 0, bottom: 0, leading: 20, trailing: 20 }}
      listRowBackground={<EmptyView />}
      listRowSeparator="hidden"
    >
      {items.map((choice, index) => {
        const name = names.filter(name => name === names[index]).length > 1 ? `${names[index]} (${index + 1})` : names[index]
        return (
          <HStack key={choice.event.id} spacing={0}>
            <Button action={() => onSelectEvent(choice.event)} buttonStyle="plain">
              <HStack spacing={6} frame={{ maxWidth: Infinity, minHeight: 44, alignment: 'leading' }} contentShape="rect">
                <Image systemName="square.and.pencil" font="caption" foregroundStyle="secondaryLabel" />
                <Text font="footnote" foregroundStyle="label">{name}</Text>
              </HStack>
            </Button>
            {canToggle ? (
              <Button action={() => onToggleCountdownFormat(choice.event)} buttonStyle="plain" accessibilityLabel={`${name}：${toggleTitle(choice)}`}>
                <Image systemName="calendar" font="caption" foregroundStyle="secondaryLabel" frame={{ width: 44, height: 44 }} contentShape="rect" />
              </Button>
            ) : null}
            <Button action={() => onPreviewEvent(choice.event)} buttonStyle="plain" accessibilityLabel={`预览小组件：${name}`}>
              <Image systemName="eye" font="subheadline" foregroundStyle="accentColor" frame={{ width: 44, height: 44 }} contentShape="rect" />
            </Button>
          </HStack>
        )
      })}
    </VStack>
  )
}

function TimelineDayRow({ day, today, highlighted, onSelectEvent, onPreviewEvent, onToggleCountdownFormat }: {
  day: TimelineDay
  today: Date
  highlighted: boolean
} & TimelineCardActions) {
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const entries = groupTimelineEntries(day.items)
  const expanded = entries.find(items => items.length > 1 && items[0].event.id === expandedId)

  return (
    <>
      <VStack
        key={`${day.key}:summary`}
        alignment="leading"
        spacing={10}
        frame={{ maxWidth: Infinity, alignment: 'leading' }}
        padding={{ vertical: 12, horizontal: 14 }}
        background="secondarySystemGroupedBackground"
        clipShape={expanded ? summaryShape : rowShape}
        listRowInsets={{ top: 10, bottom: 0, leading: 20, trailing: 20 }}
        listRowBackground={<EmptyView />}
        listRowSeparator="hidden"
      >
        <HStack alignment="center" spacing={10}>
          <Text font="title3" fontWeight="semibold" foregroundStyle={highlighted ? dateAccent : 'label'} accessibilityAddTraits={['isHeader']} layoutPriority={1} fixedSize={{ horizontal: false, vertical: true }}>
            {formatDateCN(day.date)}
          </Text>
          <TimelinePhotos items={day.items} />
        </HStack>
        <VStack alignment="leading" spacing={4}>
          {entries.map(items => {
            const item = items[0]
            const id = item.event.id
            return <TimelineEntry
              key={id}
              item={item}
              today={today}
              pinned={items.some(occurrence => occurrence.event.isPinned)}
              expanded={id === expandedId}
              onExpand={items.length > 1 ? () => setExpandedId(current => current === id ? null : id) : undefined}
              onSelectEvent={onSelectEvent}
              onToggleCountdownFormat={onToggleCountdownFormat}
            />
          })}
        </VStack>
      </VStack>
      {expanded ? <TimelineEntryOptions key={`${day.key}:options`} items={expanded} today={today} onSelectEvent={onSelectEvent} onPreviewEvent={onPreviewEvent} onToggleCountdownFormat={onToggleCountdownFormat} /> : null}
    </>
  )
}

export function AnniversaryTimeline({ occurrences, showPast, today, onSelectEvent, onPreviewEvent, onToggleCountdownFormat }: AnniversaryTimelineProps) {
  const months = buildTimelineMonths(occurrences, showPast)
  if (months.length === 0) {
    return <EmptyState
      title={occurrences.length ? '没有即将到来的纪念' : '还没有时光纪念'}
      subtitle={occurrences.length ? '已过的纪念已隐藏' : undefined}
      systemImage="calendar"
    />
  }

  const highlighted = months[0].past ? undefined : months[0].days[0].key
  return (
    <>
      {months.map((month, index) => (
        <Section key={month.key} listSectionSeparator="hidden" title={`${month.past && !months[index - 1]?.past ? '已过纪念 · ' : ''}${month.year}年${month.month}月`}>
          {month.days.map(day => (
            <TimelineDayRow
              key={day.key}
              day={day}
              today={today}
              highlighted={day.key === highlighted}
              onSelectEvent={onSelectEvent}
              onPreviewEvent={onPreviewEvent}
              onToggleCountdownFormat={onToggleCountdownFormat}
            />
          ))}
        </Section>
      ))}
    </>
  )
}

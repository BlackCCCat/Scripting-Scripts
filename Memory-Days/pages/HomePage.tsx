import { NavigationStack, List, Section, Text, Button, Toolbar, ToolbarItem, useState, Image, EmptyView, Picker, Rectangle, VStack } from 'scripting'
import { AnniversaryEvent, Person, AppSettings, AnniversaryWidgetSize, OccurrenceInfo } from '../types'
import { AnniversaryLargeWidgetCard, AnniversaryWidgetCard, EmptyState } from '../components'
import { buildOccurrenceList } from '../dateUtils'
import { AddEventFlowPage } from './AddEventFlowPage'
import { AnniversaryTimeline } from './AnniversaryTimeline'
import { buildAlbumCardGroups } from './homeCollections'

interface HomePageProps {
  events: AnniversaryEvent[]
  persons: Person[]
  settings: AppSettings
  onClose: () => void
  onSelectEvent: (event: AnniversaryEvent) => void
  onPreviewEvent: (event: AnniversaryEvent) => void
  onDeleteEvent: (event: AnniversaryEvent) => void | Promise<void>
  onTogglePinEvent: (event: AnniversaryEvent) => void
  onToggleCountdownFormatEvent: (event: AnniversaryEvent) => void
  onSaveEvent: (event: AnniversaryEvent | AnniversaryEvent[]) => void | Promise<void>
  onCreatePersonForEvent: () => Promise<Person | void>
}

const SIZE_LABELS: Record<AnniversaryWidgetSize, string> = {
  systemLarge: '大号',
  systemMedium: '中号',
  systemSmall: '小号'
}

export function HomePage({ events, persons, settings, onClose, onSelectEvent, onPreviewEvent, onDeleteEvent, onTogglePinEvent, onToggleCountdownFormatEvent, onSaveEvent, onCreatePersonForEvent }: HomePageProps) {
  const [eventsToDelete, setEventsToDelete] = useState<AnniversaryEvent[]>([])
  const [showDeleteAlert, setShowDeleteAlert] = useState(false)
  const [showAddFlow, setShowAddFlow] = useState(false)
  const [addFlowKey, setAddFlowKey] = useState(0)
  const [view, setView] = useState<'timeline' | 'album'>('timeline')
  const [albumSize, setAlbumSize] = useState<AnniversaryWidgetSize | null>(null)

  const requestDeleteEvents = (items: OccurrenceInfo[]) => {
    setEventsToDelete(items.map(item => item.event))
    setShowDeleteAlert(true)
  }

  const confirmDeleteEvent = async () => {
    setShowDeleteAlert(false)
    if (eventsToDelete.length > 0) {
      for (const event of eventsToDelete) {
        await onDeleteEvent(event)
      }
      setEventsToDelete([])
    }
  }

  const openAddFlow = () => {
    setAddFlowKey(addFlowKey + 1)
    setShowAddFlow(true)
  }

  const today = new Date()
  const occurrences: OccurrenceInfo[] = buildOccurrenceList(
    events,
    (id) => persons.find(p => p.id === id),
    today
  )
  const isTimeline = view === 'timeline'
  const selectedSize = albumSize ?? (['systemMedium', 'systemLarge', 'systemSmall'] as const).find(size =>
    occurrences.some(item => (item.event.widgetSize ?? 'systemMedium') === size && (settings.groupPastEvents || item.daysLeft >= 0))
  ) ?? 'systemMedium'
  const albumCards = isTimeline ? [] : buildAlbumCardGroups(occurrences, selectedSize, settings.groupPastEvents)
  const sizeLabel = SIZE_LABELS[selectedSize]

  return (
    <NavigationStack>
        <List
          listStyle={isTimeline ? 'plain' : 'insetGroup'}
          scrollContentBackground={isTimeline ? 'hidden' : undefined}
          background={isTimeline ? (
            <Rectangle fill="systemGroupedBackground" ignoresSafeArea={{ regions: 'container', edges: ['top', 'bottom'] }} />
          ) : undefined}
          navigationTitle="时光纪念"
          navigationBarTitleDisplayMode="large"
          scrollIndicator="hidden"
          listRowSpacing={isTimeline ? 0 : 10}
          listRowSeparator="hidden"
          listSectionSeparator="hidden"
          navigationDestination={{
            isPresented: showAddFlow,
            onChanged: (value: boolean) => setShowAddFlow(value),
            content: (
              <AddEventFlowPage
                key={addFlowKey}
                persons={persons}
                settings={settings}
                onCancel={() => setShowAddFlow(false)}
                onSave={async (event) => {
                  await onSaveEvent(event)
                  if (!isTimeline) {
                    setAlbumSize((Array.isArray(event) ? event[0] : event)?.widgetSize ?? 'systemMedium')
                  }
                  setShowAddFlow(false)
                }}
                onCreatePerson={onCreatePersonForEvent}
              />
            )
          }}
          toolbar={
            <Toolbar>
              <ToolbarItem placement="topBarLeading">
                <Button key="关闭" action={onClose}>
                  <Image systemName="xmark" foregroundStyle="red" fontWeight="semibold" />
                </Button>
              </ToolbarItem>
              <ToolbarItem placement="topBarTrailing">
                <Button
                  key="添加时光纪念"
                  action={openAddFlow}
                >
                  <Image systemName="plus" fontWeight="semibold" />
                </Button>
              </ToolbarItem>
            </Toolbar>
          }
          alert={{
            title: '删除时光纪念',
            message: <Text>{eventsToDelete.length > 1 ? '确定要删除这张大卡片里的时光纪念吗？' : '确定要删除这条时光纪念吗？'}</Text>,
            isPresented: showDeleteAlert,
            onChanged: setShowDeleteAlert,
            actions: (
              <>
                <Button title="取消" role="cancel" action={() => setShowDeleteAlert(false)} />
                <Button title="删除" role="destructive" action={confirmDeleteEvent} />
              </>
            )
          }}
        >
          <VStack
            listRowBackground={<EmptyView />}
            listRowSeparator={{ visibility: 'hidden', edges: 'all' }}
            listRowInsets={{ top: 8, bottom: 8, leading: isTimeline ? 20 : 0, trailing: isTimeline ? 20 : 0 }}
          >
            <Picker
              title="首页视图"
              value={view}
              onChanged={(value: string) => {
                if (value === 'timeline' || value === 'album') setView(value)
              }}
              pickerStyle="segmented"
            >
              <Text tag="timeline">时间线</Text>
              <Text tag="album">卡片册</Text>
            </Picker>
          </VStack>
          {isTimeline ? (
            <AnniversaryTimeline
              occurrences={occurrences}
              showPast={settings.groupPastEvents}
              today={today}
              onSelectEvent={onSelectEvent}
              onPreviewEvent={onPreviewEvent}
              onToggleCountdownFormat={onToggleCountdownFormatEvent}
            />
          ) : (
            <>
              <VStack
                listRowBackground={<EmptyView />}
                listRowSeparator={{ visibility: 'hidden', edges: 'all' }}
                listRowInsets={{ top: 0, bottom: 8, leading: 0, trailing: 0 }}
              >
                <Picker
                  title="卡片尺寸"
                  value={selectedSize}
                  onChanged={(value: string) => {
                    if (value === 'systemLarge' || value === 'systemMedium' || value === 'systemSmall') setAlbumSize(value)
                  }}
                  pickerStyle="segmented"
                >
                  <Text tag="systemLarge">{SIZE_LABELS.systemLarge}</Text>
                  <Text tag="systemMedium">{SIZE_LABELS.systemMedium}</Text>
                  <Text tag="systemSmall">{SIZE_LABELS.systemSmall}</Text>
                </Picker>
              </VStack>
              {albumCards.length === 0 ? (
                <EmptyState title={`暂无${sizeLabel}卡片`} systemImage="rectangle.stack" />
              ) : (
                <Section title={`${sizeLabel}卡片`}>
                  {albumCards.map(group => {
                    const item = group[0]
                    return selectedSize === 'systemLarge' ? (
                      <AnniversaryLargeWidgetCard
                        key={item.event.id}
                        items={group}
                        onSelected={onSelectEvent}
                        onDelete={() => requestDeleteEvents(group)}
                        onTogglePin={onTogglePinEvent}
                        onToggleCountdownFormat={onToggleCountdownFormatEvent}
                      />
                    ) : (
                      <AnniversaryWidgetCard
                        key={item.event.id}
                        item={item}
                        size={selectedSize}
                        onSelected={() => onSelectEvent(item.event)}
                        onDelete={() => requestDeleteEvents(group)}
                        onTogglePin={() => onTogglePinEvent(item.event)}
                        onToggleCountdownFormat={() => onToggleCountdownFormatEvent(item.event)}
                      />
                    )
                  })}
                </Section>
              )}
            </>
          )}
        </List>
    </NavigationStack>
  )
}

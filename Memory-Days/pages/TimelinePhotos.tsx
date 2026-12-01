import { EmptyView, GeometryReader, HStack, Text, VStack, ZStack } from 'scripting'
import { Avatar } from '../components'
import type { OccurrenceInfo, Person } from '../types'
import { getTimelinePhotos, layoutTimelinePhotos, timelinePhotoEdge, timelinePhotoGap } from './homeCollections'

const photoKey = (person: Person) => person.avatarPath ? `photo:${person.avatarPath}` : `person:${person.id}`

function PhotoGroup({ photos, edge, overflow }: { photos: Person[]; edge: number; overflow: number }) {
  const step = Math.min(4, Math.floor(edge / 8))
  const tileSize = edge - (photos.length - 1) * step
  return (
    <ZStack alignment="topLeading" frame={{ width: edge, height: edge }}>
      {photos.map((person, index) => (
        <VStack
          key={photoKey(person)}
          padding={{ top: index * step, leading: index * step }}
          zIndex={photos.length - index}
        >
          <Avatar person={person} size={tileSize} shape="rounded" />
        </VStack>
      ))}
      {overflow > 0 ? (
        <Text
          font="caption2"
          fontWeight="semibold"
          lineLimit={1}
          minScaleFactor={0.6}
          foregroundStyle="label"
          padding={{ horizontal: 3, vertical: 1 }}
          background={{ style: 'systemBackground', shape: 'capsule' }}
          frame={{ maxWidth: edge, maxHeight: edge, alignment: 'bottomTrailing' }}
          zIndex={photos.length + 1}
        >+{overflow}</Text>
      ) : null}
    </ZStack>
  )
}

export function TimelinePhotos({ items }: { items: OccurrenceInfo[] }) {
  const photos = getTimelinePhotos(items)
  return (
    <GeometryReader frame={{ minWidth: 30, maxWidth: Infinity, height: timelinePhotoEdge }} accessibilityHidden>
      {({ size }) => {
        const { edge, groups, overflow } = layoutTimelinePhotos(photos, size.width)
        if (!groups.length) return <EmptyView />
        return (
          <HStack spacing={timelinePhotoGap} frame={{ width: size.width, height: timelinePhotoEdge, alignment: 'trailing' }}>
            {groups.map((group, index) => (
              <PhotoGroup key={photoKey(group[0])} photos={group} edge={edge} overflow={index === groups.length - 1 ? overflow : 0} />
            ))}
          </HStack>
        )
      }}
    </GeometryReader>
  )
}

import { GeometryReader, HStack, Image, RoundedRectangle, Spacer, Text, VStack, ZStack, useColorScheme, useEffect, useMemo, useRef, useState, type VirtualNode } from "scripting"
import type { ClipItem, LinkPreview } from "../types"
import { clipTitle, formatDateTime, summarizeContent } from "../utils/common"
import { imageListPreviewPath } from "../storage/image_store"
import { macCardDecoration, MacImagePreview } from "./MacImagePreview"
import { displayFavoriteFieldsContent, displayFavoriteItemTitle, favoriteDelimiterForItem, isFieldFavorite, privateRulesForItem, type PrivateFieldRule } from "../utils/favorite_fields"
import { linkPreviewFresh, observeLinkPreview, runWhenLinkPreviewIdle } from "../services/link_preview"
import { previewableWebUrl } from "../utils/link_preview"
import type { NavigationZoomNamespace } from "../utils/navigation_zoom"

const IMAGE_PREVIEW_HEIGHT = 180
const MAC_ICON_SIZE = 34
const failedLinkIcons = new Set<string>()

function iconName(item: ClipItem): string {
  if (item.favoriteFormat === "fields") return "list.bullet.rectangle"
  if (item.kind === "image") return "photo"
  if (item.kind === "url") return "link"
  return "doc.text"
}

function kindLabel(item: ClipItem): string {
  if (item.favoriteFormat === "fields") return "字段收藏"
  if (item.kind === "image") return "图片"
  if (item.kind === "url") return "链接"
  return "文本"
}

function MacClipCard(props: { content: VirtualNode; glass: boolean; hasImage: boolean; onTap?: () => void }) {
  const [hovered, setHovered] = useState(false)
  const shape = { type: "rect", cornerRadius: 14 } as const
  const outline = props.glass && !hovered ? undefined : (
    <RoundedRectangle
      cornerRadius={shape.cornerRadius}
      stroke={{ shapeStyle: hovered ? "accentColor" : "separator", strokeStyle: { lineWidth: 1 } }}
      opacity={hovered ? 0.7 : 0.35}
      allowsHitTesting={false}
    />
  )
  return (
    <HStack
      alignment="top"
      spacing={12}
      padding={{ horizontal: 16, vertical: 14 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      background={props.glass ? undefined : {
        style: { light: "systemBackground", dark: "secondarySystemBackground" },
        shape,
      }}
      {...macCardDecoration(shape, props.glass, props.hasImage, outline)}
      contentShape="rect"
      onHover={setHovered}
      onTapGesture={props.onTap}
    >
      {props.content}
    </HStack>
  )
}

function ClipRowContent(props: {
  item: ClipItem
  lineLimit: number
  previewPath?: string
  displayTimestamp?: number
  favoriteView?: boolean
  privateKeywords: PrivateFieldRule[]
  favoriteFieldDelimiter: string
}) {
  const item = props.item
  const [preview, setPreview] = useState<LinkPreview | undefined>(item.linkPreview)
  const [failedIconUrl, setFailedIconUrl] = useState<string | null>(null)
  const [readyIconUrl, setReadyIconUrl] = useState<string | null>(null)
  const currentPreview = item.linkPreview && (!preview || item.linkPreview.fetchedAt > preview.fetchedAt)
    ? item.linkPreview : preview
  const visible = useRef(false)
  const cancelPreview = useRef<(() => void) | null>(null)
  const cancelIcon = useRef<(() => void) | null>(null)
  const webUrl = item.kind === "url" ? previewableWebUrl(item.content) : null
  const defaultTitle = item.title === clipTitle(item.kind, item.content)
  const fieldDelimiter = favoriteDelimiterForItem(item, props.favoriteFieldDelimiter)
  const privateRules = privateRulesForItem(item, props.privateKeywords)
  const pinned = props.favoriteView ? item.favoritePinned : item.pinned
  const iconTint = item.favoriteFormat === "fields" ? "systemTeal"
    : item.kind === "url" ? "systemBlue" : item.kind === "image" ? "systemPurple" : "systemIndigo"
  const displayedAt = props.displayTimestamp ?? item.updatedAt
  const timestampText = useMemo(() => formatDateTime(displayedAt), [displayedAt])
  const displayContent = isFieldFavorite(item)
    ? displayFavoriteFieldsContent(item.content, fieldDelimiter, privateRules)
    : item.content

  function scheduleIcon(url?: string) {
    cancelIcon.current?.()
    if (url) cancelIcon.current = runWhenLinkPreviewIdle(() => setReadyIconUrl(url))
    else setReadyIconUrl(null)
  }

  useEffect(() => {
    if (visible.current) scheduleIcon(currentPreview?.iconUrl)
  }, [currentPreview?.iconUrl])

  useEffect(() => () => {
    cancelPreview.current?.()
    cancelIcon.current?.()
  }, [])

  return (
    <>
      {item.kind === "url" && currentPreview?.iconUrl && readyIconUrl === currentPreview.iconUrl && failedIconUrl !== currentPreview.iconUrl && !failedLinkIcons.has(currentPreview.iconUrl) ? (
        <Image
          imageUrl={currentPreview.iconUrl}
          placeholder={<Image systemName="link" foregroundStyle={pinned ? "systemOrange" : "systemBlue"} />}
          onError={() => {
            if (currentPreview.iconUrl) failedLinkIcons.add(currentPreview.iconUrl)
            setFailedIconUrl(currentPreview.iconUrl ?? null)
          }}
          resizable
          scaleToFit
          frame={{ width: Device.isMac ? MAC_ICON_SIZE : 28, height: Device.isMac ? MAC_ICON_SIZE : 28, alignment: "center" as any }}
        />
      ) : Device.isMac ? (
        <Image
          systemName={iconName(item)}
          font={17}
          foregroundStyle={iconTint}
          frame={{ width: MAC_ICON_SIZE, height: MAC_ICON_SIZE }}
          background={<RoundedRectangle cornerRadius={9} fill={iconTint} opacity={0.12} />}
        />
      ) : (
        <Image
          systemName={iconName(item)}
          frame={{ width: 28, maxHeight: "infinity", alignment: "center" as any }}
          foregroundStyle={pinned ? "systemOrange" : "systemBlue"}
        />
      )}
      <VStack
        frame={{ maxWidth: "infinity", alignment: "topLeading" as any }}
        spacing={5}
        onAppear={() => {
          visible.current = true
          scheduleIcon(currentPreview?.iconUrl)
          cancelPreview.current?.()
          if (!webUrl || linkPreviewFresh(currentPreview)) return
          cancelPreview.current = observeLinkPreview(item.content, (result) => {
            if (visible.current) setPreview(result ?? { title: "", summary: "", fetchedAt: 0 })
          })
        }}
        onDisappear={() => {
          visible.current = false
          cancelPreview.current?.()
          cancelIcon.current?.()
        }}
      >
        <HStack frame={{ maxWidth: "infinity", alignment: "leading" as any }}>
          <Text font="headline" lineLimit={1} frame={{ maxWidth: "infinity", alignment: "leading" as any }}>
            {item.kind === "url" && defaultTitle
              ? currentPreview?.title || webUrl?.hostname || "链接"
              : displayFavoriteItemTitle(item, fieldDelimiter, privateRules)}
          </Text>
          <Spacer />
          {item.favorite ? <Image systemName="star.fill" foregroundStyle="systemYellow" /> : null}
          {pinned ? <Image systemName="pin.fill" foregroundStyle="systemOrange" /> : null}
        </HStack>
        {props.previewPath && Device.isMac ? (
          <MacImagePreview path={props.previewPath} maxHeight={320} />
        ) : props.previewPath ? (
          <ZStack
            frame={{ maxWidth: "infinity", height: IMAGE_PREVIEW_HEIGHT }}
            clipShape={{ type: "rect", cornerRadius: 10 } as any}
            clipped
          >
            <GeometryReader frame={{ maxWidth: "infinity", height: IMAGE_PREVIEW_HEIGHT }}>
              {(proxy) => <Image
                filePath={props.previewPath!}
                resizable
                scaleToFill
                frame={{ width: proxy.size.width, height: IMAGE_PREVIEW_HEIGHT, alignment: "center" as any }}
                clipped
              />}
            </GeometryReader>
          </ZStack>
        ) : item.kind === "url" ? (
          <VStack spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" as any }}>
            <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={2} frame={{ maxWidth: "infinity", alignment: "leading" as any }}>
              {item.content}
            </Text>
            <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={props.lineLimit} frame={{ maxWidth: "infinity", alignment: "leading" as any }} multilineTextAlignment="leading">
              {currentPreview?.summary || (currentPreview?.title
                ? "网页未提供摘要"
                : currentPreview?.fetchedAt === 0
                  ? "稍后重试网页预览"
                  : currentPreview
                    ? "网页预览不可用"
                    : webUrl ? "正在获取网页信息" : "此链接不支持网页预览")}
            </Text>
          </VStack>
        ) : (
          <Text
            font="subheadline"
            foregroundStyle="secondaryLabel"
            lineLimit={props.lineLimit}
            frame={{ maxWidth: "infinity", alignment: "leading" as any }}
            multilineTextAlignment="leading"
          >
            {item.kind === "image" ? "图片已保存" : summarizeContent(displayContent, Math.max(140, props.lineLimit * 90))}
          </Text>
        )}
        <HStack spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" as any }}>
          <Text font="caption" foregroundStyle={Device.isMac ? iconTint : "tertiaryLabel"}>{kindLabel(item)}</Text>
          {Device.isMac ? <Spacer /> : null}
          <Text font="caption" foregroundStyle={Device.isMac ? "secondaryLabel" : "tertiaryLabel"}>
            {timestampText}
          </Text>
        </HStack>
      </VStack>
    </>
  )
}

export function NonGlassClipRow(props: {
  item: ClipItem
  zoomSource?: { id: string; namespace: NavigationZoomNamespace }
  privateKeywords: PrivateFieldRule[]
  favoriteFieldDelimiter: string
  contentLineLimit: number
  displayTimestamp?: number
  favoriteView?: boolean
  onTap?: () => void
}) {
  const item = props.item
  const lineLimit = Math.max(1, props.contentLineLimit)
  const previewPath = item.kind === "image" ? imageListPreviewPath(item.imagePath) : undefined
  const colorScheme = useColorScheme()
  const cardFill = colorScheme === "dark" ? "secondarySystemBackground" : "systemBackground"
  const cardShadow = {
    color: colorScheme === "dark" ? "rgba(0,0,0,0.20)" : "rgba(0,0,0,0.07)",
    radius: 10,
    y: 4,
  } as const

  return (
    <HStack
      spacing={12}
      frame={{ maxWidth: "infinity", alignment: "leading" as any }}
      padding={{ top: 14, bottom: 14, leading: 14, trailing: 14 }}
      contentShape={{ kind: "interaction", shape: { type: "rect", cornerRadius: 18 } } as any}
      onTapGesture={props.onTap}
      background={{ style: cardFill, shape: { type: "rect", cornerRadius: 18 } }}
      clipShape={props.zoomSource ? { type: "rect", cornerRadius: 18 } : undefined}
      matchedTransitionSource={props.zoomSource}
      shadow={props.zoomSource ? undefined : cardShadow}
    >
      <ClipRowContent key={item.contentHash} item={item} lineLimit={lineLimit} previewPath={previewPath} displayTimestamp={props.displayTimestamp} favoriteView={props.favoriteView} privateKeywords={props.privateKeywords} favoriteFieldDelimiter={props.favoriteFieldDelimiter} />
    </HStack>
  )
}

export function ClipRow(props: {
  item: ClipItem
  macGlassEffect?: boolean
  zoomSource?: { id: string; namespace: NavigationZoomNamespace }
  privateKeywords: PrivateFieldRule[]
  favoriteFieldDelimiter: string
  contentLineLimit: number
  displayTimestamp?: number
  favoriteView?: boolean
  onTap?: () => void
}) {
  const item = props.item
  const lineLimit = Math.max(1, props.contentLineLimit)
  const previewPath = item.kind === "image" ? imageListPreviewPath(item.imagePath) : undefined
  const content = <ClipRowContent key={item.contentHash} item={item} lineLimit={lineLimit} previewPath={previewPath} displayTimestamp={props.displayTimestamp} favoriteView={props.favoriteView} privateKeywords={props.privateKeywords} favoriteFieldDelimiter={props.favoriteFieldDelimiter} />
  if (Device.isMac) return <MacClipCard content={content} glass={!!props.macGlassEffect} hasImage={!!previewPath} onTap={props.onTap} />
  return (
    <HStack
      spacing={12}
      frame={{ maxWidth: "infinity", alignment: "leading" as any }}
      padding={{ top: 14, bottom: 14, leading: 14, trailing: 14 }}
      contentShape={{ kind: "interaction", shape: { type: "rect", cornerRadius: 18 } } as any}
      onTapGesture={props.onTap}
      glassEffect={{ type: "rect", cornerRadius: 18 } as any}
      clipShape={props.zoomSource ? { type: "rect", cornerRadius: 18 } : undefined}
      matchedTransitionSource={props.zoomSource}
    >
      {content}
    </HStack>
  )
}

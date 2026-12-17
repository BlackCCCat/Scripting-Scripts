import {
  Button, EmptyView, HStack, Image, LazyVStack, Navigation, Picker, ProgressView, RoundedRectangle,
  ScrollView, ScrollViewReader, type ScrollViewProxy, Spacer, TapGesture, Text, TextField,
  Toggle, VStack, modifiers, useEffect, useMemo, useRef, useState,
} from "scripting"
import { loadMacClipboardSettings } from "../services/mac_clipboard"
import { prepareMenuEditorFocus } from "../services/mac_editor_focus"
import { currentChangeCount, writeImageToPasteboard, writeTextToPasteboard } from "../services/pasteboard_adapter"
import { subscribeClipDataChanges } from "../storage/change_signal"
import { addClipFromPayload, getClipById, getClips, markCopied } from "../storage/clip_repository"
import { imageListPreviewPath } from "../storage/image_store"
import { saveSettings } from "../storage/settings_store"
import type { ClipItem, ClipListScope } from "../types"
import { clipTitle, formatDateTime } from "../utils/common"
import {
  displayFavoriteFieldValue, displayFavoriteItemTitle, favoriteDelimiterForItem, isFieldFavorite,
  parseFavoriteFields, privateFieldKeywords, privateRulesForItem, type FavoriteField,
} from "../utils/favorite_fields"
import { renderRuntimeTemplate } from "../utils/template"
import { macCardDecoration, MacImagePreview } from "./MacImagePreview"
import { MacMenuPreview, MacMenuTextEditor } from "./MacMenuPreview"

const PAGE_SIZE = 24
const rowShape = { type: "rect", cornerRadius: 10 } as const
const menuCopy = {}

type MenuEntry = { key: string; item: ClipItem; action: "expand" | "copy" | "paste"; field?: FavoriteField }

function selectionRing(selected: boolean) {
  return selected ? <RoundedRectangle cornerRadius={rowShape.cornerRadius} allowsHitTesting={false}
    stroke={{ shapeStyle: "accentColor", strokeStyle: { lineWidth: 2 } }} /> : undefined
}

function MenuRow(props: {
  title: string
  subtitle: string
  glass: boolean
  selected: boolean
  action: () => void
  paste?: () => void
  expanded?: boolean
  item?: ClipItem
  pinned?: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const item = props.item
  const fields = props.expanded !== undefined
  const previewPath = item?.kind === "image" ? imageListPreviewPath(item.imagePath) : undefined
  const symbol = fields ? "list.bullet.rectangle" : item?.kind === "url" ? "link" : item?.kind === "image" ? "photo" : "doc.text"
  return (
    <VStack
      spacing={8}
      padding={{ horizontal: 10, vertical: 8 }}
      frame={{ maxWidth: "infinity", alignment: "leading" }}
      contentShape="rect"
      onHover={setHovered}
      help={fields ? (props.expanded ? "收起子字段" : "展开子字段") : "单击复制，双击粘贴"}
      accessibilityElement="combine"
      accessibilityAddTraits={props.selected ? ["isButton", "isSelected"] : "isButton"}
      accessibilityAction={props.action}
      accessibilityActions={props.paste ? [{ name: "粘贴", action: props.paste }] : undefined}
      gesture={TapGesture().onEnded(props.action)}
      highPriorityGesture={props.paste ? TapGesture(2).onEnded(props.paste) : undefined}
      background={props.glass ? undefined : { style: "quaternarySystemFill", shape: rowShape }}
      {...macCardDecoration(rowShape, props.glass, !!previewPath, selectionRing(props.selected))}
    >
      <HStack spacing={10}>
        {item ? (
          <Image systemName={symbol} font={16} frame={{ width: 24 }} foregroundStyle={fields ? "systemTeal" : "accentColor"} />
        ) : null}
        <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", alignment: "leading" }}>
          <Text font="body" fontWeight="medium" lineLimit={1}>{props.title}</Text>
          <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={item ? 1 : 3}>{props.subtitle}</Text>
        </VStack>
        {props.pinned ? <Image systemName="pin.fill" foregroundStyle="systemOrange" /> : null}
        <Image systemName={fields ? (props.expanded ? "chevron.down" : "chevron.right") : "doc.on.doc"}
          foregroundStyle={hovered ? "accentColor" : "secondaryLabel"} />
      </HStack>
      {previewPath ? <MacImagePreview path={previewPath} maxHeight={176} /> : null}
    </VStack>
  )
}

function useMenuClips(scope: ClipListScope, search: string) {
  const [list, setList] = useState<{ scope: ClipListScope; search: string; rows: ClipItem[]; hasMore: boolean } | null>(null)
  const [failed, setFailed] = useState(false)
  const [revision, setRevision] = useState(0)
  const readNext = useRef<() => void>()
  const reload = () => setRevision(v => v + 1)
  useEffect(() => subscribeClipDataChanges((_, source) => {
    // Our own copy closes the popover. Don't reset the visible list on its way out.
    if (source !== menuCopy) reload()
  }), [])
  useEffect(() => {
    let cancelled = false
    let pending = false
    let rows: ClipItem[] = []
    setFailed(false)
    // Keep the current selection navigable while a save refreshes the same query.
    setList(current => current?.scope === scope && current.search === search ? current : null)
    async function read() {
      if (pending || cancelled) return
      pending = true
      try {
        const items = await getClips(search, PAGE_SIZE + 1, scope, rows.length)
        if (cancelled) return
        rows = rows.concat(items.slice(0, PAGE_SIZE))
        setList({ scope, search, rows, hasMore: items.length > PAGE_SIZE })
      } catch {
        if (!cancelled) setFailed(true)
      } finally {
        pending = false
      }
    }
    readNext.current = read
    const timer = search ? setTimeout(read, 120) : undefined
    if (!search) void read()
    return () => {
      cancelled = true
      readNext.current = undefined
      if (timer !== undefined) clearTimeout(timer)
    }
  }, [scope, search, revision])
  function loadMore() {
    if (failed) setFailed(false)
    readNext.current?.()
  }
  return { list, failed, loadMore, reload }
}

export function MacMenuBarView(props: {
  notice?: string
  finishCopy: (count: number, action: "copy" | "paste", dismiss: () => void) => Promise<void>
}) {
  const dismiss = Navigation.useDismiss()
  const [settings, setSettings] = useState(loadMacClipboardSettings)
  const [scope, setScope] = useState<ClipListScope>("clipboard")
  const [query, setQuery] = useState("")
  const [detail, setDetail] = useState<{ item: ClipItem; fields: FavoriteField[] } | null>(null)
  const [error, setError] = useState(props.notice ?? "")
  const [selection, setSelection] = useState<string | null>(null)
  // Saving reloads the list and can move the edited entry outside the current search or page.
  const [preview, setPreview] = useState<MenuEntry>()
  const [editing, setEditing] = useState<{ item: ClipItem; keyboard: ReturnType<typeof prepareMenuEditorFocus> }>()
  const scroll = useRef<ScrollViewProxy>()
  const busy = useRef(false)
  const searchTerm = query.trim()
  const { list, failed, loadMore, reload } = useMenuClips(scope, searchTerm)
  const glass = settings.appClipRowGlassEffect && Number.parseInt(Device.systemVersion, 10) >= 26
  const rules = useMemo(() => privateFieldKeywords(
    settings.favoriteFieldPrivateKeywords, settings.favoriteFieldPrivacyEnabled,
  ), [settings.favoriteFieldPrivateKeywords, settings.favoriteFieldPrivacyEnabled])
  // One order for both navigation and rendering, including the expanded fields.
  const entries = useMemo(() => {
    const result: MenuEntry[] = []
    for (const item of list?.rows ?? []) {
      result.push({ key: item.id, item, action: isFieldFavorite(item) ? "expand" : "paste" })
      if (detail?.item.id !== item.id) continue
      for (const field of detail.fields) result.push({ key: `${item.id}:${field.id}`, item, field, action: "paste" })
      result.push({ key: `${item.id}:all`, item, action: "copy" })
    }
    return result
  }, [list, detail])
  const selectedIndex = selection === null ? -1 : entries.findIndex(entry => entry.key === selection)
  const target = preview ?? entries[selectedIndex]

  function title(item: ClipItem) {
    if (item.kind === "url" && item.linkPreview?.title && item.title === clipTitle(item.kind, item.content)) {
      return item.linkPreview.title
    }
    if (!isFieldFavorite(item)) return item.title
    return displayFavoriteItemTitle(item, favoriteDelimiterForItem(item, settings.favoriteFieldDelimiter), privateRulesForItem(item, rules))
  }

  async function select(entry: MenuEntry, action = entry.action) {
    if (busy.current) return
    setPreview(undefined)
    const { item: { id }, field } = entry
    if (action === "expand" && detail?.item.id === id) {
      setSelection(id)
      setDetail(null)
      return
    }
    busy.current = true
    setError("")
    let copied = false
    try {
      // List queries only contain a preview. Resolve the full record on demand.
      const item = detail?.item.id === id ? detail.item : await getClipById(id)
      if (!item) {
        reload()
        throw new Error("条目已不存在")
      }
      if (action === "expand") {
        const parsed = parseFavoriteFields(item.content, favoriteDelimiterForItem(item, settings.favoriteFieldDelimiter))
        if (parsed.errors.length) throw new Error(parsed.errors[0])
        setSelection(id)
        setDetail({ item, fields: parsed.fields })
        return
      }
      const text = field ? renderRuntimeTemplate(field.value)
        : item.manualFavorite ? renderRuntimeTemplate(item.content) : item.content
      if (item.kind === "image") {
        const image = item.imagePath ? UIImage.fromFile(item.imagePath) : null
        if (!image) throw new Error("图片原件不可用")
        await writeImageToPasteboard(image)
      } else {
        await writeTextToPasteboard(text)
      }
      copied = true
      const count = await currentChangeCount()
      if (field) {
        await addClipFromPayload({ kind: "text", text }, { ...settings, captureText: true }, menuCopy)
      } else if (!isFieldFavorite(item)) {
        if (item.manualFavorite) {
          await addClipFromPayload({ kind: "text", text }, { ...settings, captureText: true, duplicatePolicy: "bump" }, menuCopy)
        } else {
          await markCopied(item, menuCopy)
        }
      }
      await props.finishCopy(count, action, dismiss)
    } catch (cause) {
      setError(copied ? "已复制，但未能更新记录" : cause instanceof Error ? cause.message : "操作失败")
    } finally {
      busy.current = false
    }
  }

  const favorites = scope === "favorites"
  const fieldRules = detail ? privateRulesForItem(detail.item, rules) : rules
  function search(value: string) {
    setQuery(value)
    setPreview(undefined)
    setSelection(null)
    setDetail(null)
    setError("")
  }

  function move(step: -1 | 1) {
    if (editing || busy.current || !entries.length) return "ignored"
    const next = entries[selectedIndex < 0 ? 0 : selectedIndex + step]
    if (next) {
      setSelection(next.key)
      if (preview) setPreview(next)
      scroll.current?.scrollTo(next.key)
    } else if (step === 1 && list?.hasMore) {
      loadMore()
    }
    return "handled"
  }

  const moveUp = () => move(-1)
  const moveDown = () => move(1)

  function activate() {
    if (editing || !target) return "ignored"
    void select(target)
    return "handled"
  }

  function togglePreview() {
    if (editing || !target || busy.current) return "ignored"
    setPreview(preview ? undefined : target)
    return "handled"
  }

  function finishEditing(item?: ClipItem) {
    editing?.keyboard?.release()
    if (item && preview) setPreview({ ...preview, item })
    setEditing(undefined)
  }

  function renderItem(entry: MenuEntry) {
    const { key, item, field, action } = entry
    const selected = selection === key
    const click = () => void select(entry, action === "expand" ? "expand" : "copy")
    const paste = action === "paste" ? () => void select(entry) : undefined
    if (field || action === "copy") {
      return (
        <VStack key={key} padding={{ leading: 18, bottom: field ? 0 : 4 }}>
          {field ? (
            <MenuRow title={field.name} subtitle={displayFavoriteFieldValue(field, fieldRules)}
              glass={glass} selected={selected} action={click} paste={paste} />
          ) : (
            <Button title="复制全部" systemImage="doc.on.doc" buttonStyle="borderless"
              overlay={selectionRing(selected)} action={click} />
          )}
        </VStack>
      )
    }
    return (
      <MenuRow key={key} item={item} title={title(item)} glass={glass} selected={selected}
        expanded={action === "expand" ? detail?.item.id === item.id : undefined}
        subtitle={formatDateTime(favorites ? item.favoriteUpdatedAt ?? item.updatedAt : item.updatedAt)}
        pinned={favorites ? item.favoritePinned : item.pinned}
        action={click} paste={paste} />
    )
  }

  const overlay = editing && preview ? (
    <MacMenuTextEditor item={editing.item} focus={editing.keyboard?.focus} finish={finishEditing} />
  ) : preview ? (
    <MacMenuPreview
      key={preview.key}
      item={preview.item}
      field={preview.field}
      title={preview.field?.name ?? title(preview.item)}
      delimiter={favoriteDelimiterForItem(preview.item, settings.favoriteFieldDelimiter)}
      rules={privateRulesForItem(preview.item, rules)}
      previous={selectedIndex > 0 ? moveUp : undefined}
      next={selectedIndex + 1 < entries.length || list?.hasMore ? moveDown : undefined}
      close={() => setPreview(undefined)}
      copy={() => void select(preview, "copy")}
      edit={item => setEditing({ item, keyboard: prepareMenuEditorFocus() })}
    />
  ) : undefined
  // Keep one shortcut host outside the changing list/preview layers. The editor
  // owns its keys, and Space remains ordinary input until a row is selected.
  const menu = modifiers().allowsHitTesting(!overlay).accessibilityHidden(!!overlay).overlay(overlay)
    .background(
      <HStack buttonStyle="plain" accessibilityHidden>
        <Button keyboardShortcut={editing ? undefined : { key: "upArrow", modifiers: [] }} action={moveUp}><EmptyView /></Button>
        <Button keyboardShortcut={editing ? undefined : { key: "downArrow", modifiers: [] }} action={moveDown}><EmptyView /></Button>
        <Button keyboardShortcut={!editing && target ? { key: "space", modifiers: [] } : undefined}
          action={togglePreview}><EmptyView /></Button>
      </HStack>
    )
    .onKeyPress({ key: "upArrow", action: moveUp })
    .onKeyPress({ key: "downArrow", action: moveDown })
    .onKeyPress({ key: "space", action: togglePreview })
    .onKeyPress({ key: "return", action: activate })

  return (
    <VStack spacing={10} padding={12} modifiers={menu}>
      <HStack spacing={6}>
        <Button buttonStyle="plain" help="打开 CAIS" action={() => dismiss("open")}>
          <HStack spacing={6} contentShape="rect">
            <Image systemName="doc.on.clipboard" foregroundStyle="accentColor" />
            <Text font="headline">CAIS</Text>
          </HStack>
        </Button>
        <Spacer />
        <Toggle
          title="后台监听"
          toggleStyle="switch"
          controlSize="small"
          value={settings.macBackgroundCapture !== false}
          onChanged={macBackgroundCapture => setSettings(saveSettings({ ...loadMacClipboardSettings(), macBackgroundCapture }))}
        />
      </HStack>
      <Picker title="内容" labelsHidden pickerStyle="segmented" value={scope}
        onChanged={(value: string) => { setScope(value === "favorites" ? "favorites" : "clipboard"); search("") }}>
        <Text tag="clipboard">剪贴板</Text>
        <Text tag="favorites">收藏</Text>
      </Picker>
      <HStack spacing={6}>
        <Image systemName="magnifyingglass" foregroundStyle="secondaryLabel" />
        {/* Replace the focused Mac field while retaining its layout space under the preview. */}
        <TextField key={overlay ? "preview" : "search"} hidden={!!overlay} autofocus={!overlay}
          title="搜索" labelsHidden prompt={favorites ? "搜索收藏" : "搜索剪贴板"} textFieldStyle="roundedBorder"
          value={query} onChanged={search} onSubmit={activate} />
        {query ? <Button title="" systemImage="xmark.circle.fill" buttonStyle="plain" accessibilityLabel="清空搜索" action={() => search("")} /> : null}
      </HStack>
      {error ? <Text foregroundStyle="systemRed" lineLimit={2}>{error}</Text> : null}
      {!list?.rows.length ? (
        <VStack spacing={10} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
          {failed ? <Button title="读取失败，重试" action={loadMore} /> : !list ? <ProgressView /> : (
            <Text foregroundStyle="secondaryLabel">{searchTerm ? "无匹配内容" : favorites ? "暂无收藏" : "暂无剪贴板记录"}</Text>
          )}
        </VStack>
      ) : (
        <ScrollViewReader>{proxy => {
          scroll.current = proxy
          return (
            <ScrollView key={`${scope}:${searchTerm}`}>
              <LazyVStack spacing={6} padding={4}>
                {entries.map(renderItem)}
                {failed ? <Button title="读取失败，重试" action={loadMore} /> : list.hasMore ? (
                  <ProgressView key={list.rows.length} controlSize="small" onAppear={loadMore} />
                ) : null}
              </LazyVStack>
            </ScrollView>
          )
        }}</ScrollViewReader>
      )}
    </VStack>
  )
}

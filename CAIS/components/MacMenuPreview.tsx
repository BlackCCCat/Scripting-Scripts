import {
  Button, type CommonViewProps, Editor, EmptyView, HStack, Image, ProgressView, ScrollView, Text,
  VStack, useEffect, useObservable, useRef, useState,
} from "scripting"
import { editClipContent, getClipById } from "../storage/clip_repository"
import type { ClipItem } from "../types"
import {
  displayFavoriteFieldsContent, displayFavoriteFieldValue, isFieldFavorite,
  type FavoriteField, type PrivateFieldRule,
} from "../utils/favorite_fields"
import { renderRuntimeTemplate } from "../utils/template"

type PreviewProps = {
  item: ClipItem
  field?: FavoriteField
  title: string
  delimiter: string
  rules: PrivateFieldRule[]
  previous?: () => void
  next?: () => void
  close: () => void
  copy: () => void
  edit: (item: ClipItem) => void
}

function previewButton(
  label: string,
  symbol: string,
  action: (() => void) | undefined,
  keyboardShortcut?: CommonViewProps["keyboardShortcut"],
) {
  return (
    <Button accessibilityLabel={label} help={label} keyboardShortcut={keyboardShortcut}
      disabled={!action} action={() => action?.()}>
      <Image systemName={symbol} font={13} frame={{ width: 16, height: 16, alignment: "center" }} />
    </Button>
  )
}

type PreviewContent = { value: string | UIImage; editable?: ClipItem }

async function readPreview({ item, field, rules, delimiter }: PreviewProps): Promise<PreviewContent> {
  if (field) return { value: renderRuntimeTemplate(displayFavoriteFieldValue(field, rules)) }
  if (item.kind === "image") {
    const original = item.imagePath && UIImage.fromFile(item.imagePath)
    if (!original) throw new Error("图片原件不可用")
    return { value: original }
  }
  // The list may only contain the beginning of a long record.
  const full = await getClipById(item.id)
  if (!full) throw new Error("条目已不存在")
  const fields = isFieldFavorite(full)
  const text = fields ? displayFavoriteFieldsContent(full.content, delimiter, rules) : full.content
  return {
    value: full.manualFavorite ? renderRuntimeTemplate(text) : text,
    editable: fields ? undefined : full,
  }
}

export function MacMenuPreview(props: PreviewProps) {
  const [preview, setPreview] = useState<PreviewContent>()
  const [actualSize, setActualSize] = useState(false)
  const content = preview?.value
  const editable = preview?.editable

  useEffect(() => {
    let active = true
    readPreview(props).then(value => {
      if (active) setPreview(value)
    }).catch(error => {
      if (active) setPreview({ value: error instanceof Error ? error.message : "无法预览" })
    })
    return () => { active = false }
  }, [props.item.id, props.field?.id])

  return (
    <VStack spacing={12} padding={12} frame={{ maxWidth: "infinity", maxHeight: "infinity" }} background="systemBackground">
      {/* Esc closes only this preview. Navigation keys belong to the popover. */}
      <HStack alignment="center" spacing={8} background={
        <Button buttonStyle="plain" keyboardShortcut="cancelAction" accessibilityHidden action={props.close}>
          <EmptyView />
        </Button>
      }>
        {previewButton("关闭预览", "xmark", props.close)}
        <Text font="headline" lineLimit={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>{props.title}</Text>
        {previewButton("上一条", "chevron.up", props.previous)}
        {previewButton("下一条", "chevron.down", props.next)}
        {editable ? previewButton("编辑", "pencil", () => props.edit(editable), { key: "e", modifiers: ["command"] }) : null}
        {content && typeof content !== "string" ? previewButton(
          actualSize ? "适合窗口" : "实际大小", actualSize ? "minus.magnifyingglass" : "plus.magnifyingglass",
          () => setActualSize(value => !value),
        ) : null}
        {previewButton("复制", "doc.on.doc", props.copy)}
      </HStack>
      <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        {content === undefined ? <ProgressView /> : typeof content === "string" ? (
          <ScrollView>
            <Text font={16} textSelection multilineTextAlignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
              {content}
            </Text>
          </ScrollView>
        ) : actualSize ? (
          <ScrollView axes="all"><Image image={content} /></ScrollView>
        ) : (
          <Image image={content} resizable scaleToFit interpolation="high" />
        )}
      </VStack>
    </VStack>
  )
}

export function MacMenuTextEditor(props: {
  item: ClipItem
  focus?: () => void
  finish: (saved?: ClipItem) => void
}) {
  const { item } = props
  const draft = useRef(item.content)
  const [controller] = useState(() => {
    const editor = new EditorController({ content: item.content, ext: "txt" })
    // The controller's content mirror can lag behind the last keystroke.
    editor.onContentChanged = text => { draft.current = text }
    return editor
  })
  useEffect(() => {
    let active = true
    // Wait for the embedded editor to be ready instead of delaying by a fixed interval.
    controller.getSelectedText().then(selection => {
      if (!active || selection || draft.current !== item.content) return
      controller.scrollToPosition(0)
      props.focus?.()
    }).catch(error => {
      if (active) console.warn("[CAIS] 编辑器自动聚焦失败", error)
    })
    return () => {
      active = false
      controller.dispose()
    }
  }, [controller])
  const saving = useObservable(false)
  const [error, setError] = useState("")

  async function save() {
    if (saving.value) return
    const text = draft.current
    if (text === item.content) {
      props.finish()
      return
    }
    saving.setValue(true)
    try {
      const current = await getClipById(item.id)
      if (!current) throw new Error("条目已不存在")
      if (current.content !== item.content || current.kind !== item.kind || isFieldFavorite(current)) {
        throw new Error("条目已更改，请重新打开后编辑")
      }
      props.finish(await editClipContent(current, text))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "保存失败")
      saving.setValue(false)
    }
  }

  return (
    <VStack spacing={12} padding={12} frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
      background="systemBackground" disabled={saving.value}>
      <HStack alignment="center" spacing={8}>
        {previewButton("取消编辑", "xmark", props.finish, "cancelAction")}
        <Text font="headline" lineLimit={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>{item.title}</Text>
        {previewButton("保存", "checkmark", save, { key: "s", modifiers: ["command"] })}
      </HStack>
      <Editor controller={controller} scriptName="CAIS" frame={{ maxWidth: "infinity", maxHeight: "infinity" }} />
      {error ? <Text font="caption" foregroundStyle="systemRed">{error}</Text> : null}
    </VStack>
  )
}

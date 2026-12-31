import {
  Button,
  Device,
  Markdown,
  NavigationStack,
  Path,
  Script,
  ScrollView,
  useEffect,
  useState,
  type MarkdownProps,
  type PresentationDetent,
} from "scripting"
import { requestMacAccess } from "../macos/access"

type MarkdownReleaseNotesSheetConfig = {
  markdownFile?: string
  storageKey?: string
  title?: string
  theme?: MarkdownProps["theme"]
  detents?: PresentationDetent[]
}

const DEFAULT_CHANGELOG_FILE = "changelog.md"
const DEFAULT_STORAGE_KEY = "translator:release-notes:last-seen-hash"

function normalizeMarkdownContent(content: string) {
  return content.replace(/\r\n/g, "\n").trim()
}

function hashString(value: string) {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16)
}

function storage() {
  return (globalThis as any).Storage
}

function readLastSeenHash(key: string) {
  return String(storage()?.get?.(key) ?? "").trim()
}

function writeLastSeenHash(key: string, value: string) {
  storage()?.set?.(key, value)
}

export function TranslatorReleaseNotesSheet(props: {
  content: string
  title?: string
  theme?: MarkdownProps["theme"]
  detents?: PresentationDetent[]
  onClose: () => void
}) {
  const isMac = Device.isMac
  const useGlassPresentation = !isMac && Number.parseInt(Device.systemVersion, 10) >= 26

  return (
    <NavigationStack presentationBackground={useGlassPresentation ? "clear" : undefined}>
      <ScrollView
        background="clear"
        scrollContentBackground="hidden"
        navigationTitle={props.title ?? "更新内容"}
        navigationBarTitleDisplayMode="inline"
        toolbar={isMac ? {
          confirmationAction: <Button title="完成" keyboardShortcut="defaultAction" action={props.onClose} />,
        } : undefined}
        frame={isMac ? { width: 480, height: 420 } : undefined}
        toolbarBackgroundVisibility={isMac ? undefined : "hidden"}
        presentationBackground={useGlassPresentation ? "clear" : undefined}
        presentationDragIndicator={isMac ? undefined : "visible"}
        presentationDetents={isMac ? undefined : props.detents ?? ["medium", "large"]}
        padding={{ top: 24, leading: 18, bottom: 18, trailing: 18 }}
      >
        <Markdown
          content={props.content}
          theme={props.theme ?? "basic"}
          useDefaultHighlighterTheme
          scrollable={false}
          background="clear"
        />
      </ScrollView>
    </NavigationStack>
  )
}

export function useTranslatorReleaseNotesSheet(
  config: MarkdownReleaseNotesSheetConfig = {}
) {
  const markdownFile = config.markdownFile ?? DEFAULT_CHANGELOG_FILE
  const storageKey = config.storageKey ?? DEFAULT_STORAGE_KEY

  const [content, setContent] = useState("")
  const [contentHash, setContentHash] = useState("")
  const [isPresented, setIsPresented] = useState(false)

  useEffect(() => {
    let cancelled = false

    async function loadReleaseNotes() {
      if (Device.isMac) {
        const grants = await requestMacAccess({ fileSystem: "读取 Translator 的更新说明。" })
        if (cancelled || !grants.includes("fileSystem")) return
      }
      const filePath = Path.join(Script.directory, markdownFile)
      const exists = await FileManager.exists(filePath)
      if (!exists || cancelled) return

      const rawContent = await FileManager.readAsString(filePath)
      if (cancelled) return

      const normalizedContent = normalizeMarkdownContent(rawContent)
      if (!normalizedContent) return

      const nextHash = hashString(normalizedContent)
      const lastSeenHash = readLastSeenHash(storageKey)
      if (lastSeenHash === nextHash) return

      setContent(normalizedContent)
      setContentHash(nextHash)
      setIsPresented(true)
    }

    void loadReleaseNotes().catch(() => {
      if (!cancelled) console.warn("[Translator] 无法读取更新说明。")
    })

    return () => {
      cancelled = true
    }
  }, [markdownFile, storageKey])

  function setPresented(nextPresented: boolean) {
    if (!nextPresented && contentHash) {
      writeLastSeenHash(storageKey, contentHash)
    }
    setIsPresented(nextPresented)
  }

  return {
    isPresented,
    onChanged: setPresented,
    content: (
      <TranslatorReleaseNotesSheet
        content={content}
        title={config.title}
        theme={config.theme}
        detents={config.detents}
        onClose={() => setPresented(false)}
      />
    ),
  }
}

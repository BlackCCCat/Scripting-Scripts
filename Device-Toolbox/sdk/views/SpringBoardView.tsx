import { AppPickerButton } from "./AppPicker"
import { tr } from "../../core/i18n";
import {
  HStack,
  Image,
  Text,
  VStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import { describeError } from "../../core/debug"
import {
  fetchAppIconPng,
  fetchWallpaperPreview,
  readSpringBoardOverview,
  type SpringBoardOverview,
} from "../remote/springboard"
import type { DeviceSession } from "rsd-sdk"
import { formatServiceBytes } from "./format"
import { TaskStatusSection } from "./TaskStatus"
import {
  BentoCard,
  DividerLine,
  KeyValueRow,
  MUTED,
  PageCanvas,
  SecondaryButton,
  SectionHeader,
  barButton,
  hapticError,
  hapticSuccess,
} from "./design"

interface SpringBoardViewProps {
  session: DeviceSession
}

interface ImagePreviewState {
  label: string
  bytes: Uint8Array
  uiImage: UIImage | null
}

function buildUiImage(bytes: Uint8Array): UIImage | null {
  try {
    const data = Data.fromUint8Array(bytes)
    return data ? UIImage.fromData(data) : null
  } catch {
    return null
  }
}

export function SpringBoardView({ session }: SpringBoardViewProps) {
  const [overview, setOverview] = useState<SpringBoardOverview | null>(null)
  const [bundleId, setBundleId] = useState("")
  const [preview, setPreview] = useState<ImagePreviewState | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)

  async function loadOverview() {
    setIsLoading(true)
    setError(null)
    try {
      const next = await readSpringBoardOverview(session)
      if (!mountedRef.current) return
      setOverview(next)
    } catch (err) {
      if (!mountedRef.current) return
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setIsLoading(false)
    }
  }

  useEffect(() => {
    mountedRef.current = true
    void loadOverview()
    return () => {
      mountedRef.current = false
    }
  }, [session])

  async function runFetchIcon(bundleId: string) {
    if (busyAction) return
    setBundleId(bundleId)
    setBusyAction("icon")
    setPreview(null)
    setError(null)
    try {
      const bytes = await fetchAppIconPng(session, bundleId)
      if (!mountedRef.current) return
      if (!bytes?.length) {
        hapticError()
        setError(tr("未找到 {0} 的图标数据。", bundleId.trim()))
        return
      }
      setPreview({
        label: tr("应用图标 · {0}", bundleId.trim()),
        bytes,
        uiImage: buildUiImage(bytes),
      })
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusyAction(null)
    }
  }

  async function runFetchWallpaper(target: "homescreen" | "lockscreen") {
    if (busyAction) return
    setBusyAction(target)
    setError(null)
    try {
      const bytes = await fetchWallpaperPreview(session, target)
      if (!mountedRef.current) return
      setPreview({
        label: target === "homescreen" ? tr("主屏幕壁纸预览") : tr("锁屏壁纸预览"),
        bytes,
        uiImage: buildUiImage(bytes),
      })
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusyAction(null)
    }
  }

  async function openQuickLook() {
    if (!preview?.uiImage) return
    await QuickLook.previewImage(preview.uiImage)
  }

  return (
    <PageCanvas
      pageTitle={tr("桌面与图标")}
      onRefresh={loadOverview}
      trailingAction={barButton(tr("刷新"), "arrow.clockwise", () => { void loadOverview() })}
    >
      <TaskStatusSection
        isLoading={isLoading}
        loadingText={tr("正在读取 SpringBoard 状态…")}
        error={error}
        onRetry={() => { void loadOverview() }}
      />

      <SectionHeader title={tr("获取应用图标")} />
      <AppPickerButton primary session={session} selectedId={bundleId}
        isBusy={busyAction === "icon"} isDisabled={Boolean(busyAction)}
        onPick={id => { void runFetchIcon(id) }} />

      <SectionHeader title={tr("壁纸预览图")} />
      <HStack spacing={10}>
        <SecondaryButton
          title={tr("主屏幕壁纸")}
          systemImage="photo"
          isBusy={busyAction === "homescreen"}
          isDisabled={Boolean(busyAction)}
          action={() => { void runFetchWallpaper("homescreen") }}
        />
        <SecondaryButton
          title={tr("锁屏壁纸")}
          systemImage="lock.rectangle"
          isBusy={busyAction === "lockscreen"}
          isDisabled={Boolean(busyAction)}
          action={() => { void runFetchWallpaper("lockscreen") }}
        />
      </HStack>

      {preview ? (
        <BentoCard spacing={12}>
          <HStack spacing={8}>
            <Text font="headline" frame={{ maxWidth: "infinity", alignment: "leading" }} lineLimit={1}>
              {preview.label}
            </Text>
            <Text font="caption" foregroundStyle={MUTED} monospacedDigit>
              {formatServiceBytes(preview.bytes.length)}
            </Text>
          </HStack>
          <DividerLine />
          {preview.uiImage ? (
            <VStack spacing={10} frame={{ maxWidth: "infinity" }}>
              <Image
                image={preview.uiImage}
                resizable
                scaleToFit
                frame={{ maxWidth: "infinity", maxHeight: 280 }}
              />
              <SecondaryButton
                title={tr("全屏预览")}
                systemImage="arrow.up.left.and.arrow.down.right"
                action={() => { void openQuickLook() }}
              />
            </VStack>
          ) : (
            <Text font="footnote" foregroundStyle={MUTED}>
              {tr("收到图片（{0}），但无法解码预览。", formatServiceBytes(preview.bytes.length))}</Text>
          )}
        </BentoCard>
      ) : null}
      {overview ? (
        <BentoCard spacing={10}>
          <KeyValueRow label={tr("当前屏幕方向")} value={overview.orientationLabel} showDivider />
          <KeyValueRow label={tr("桌面页数（含 Dock）")} value={tr("{0} 页", overview.iconPages)} showDivider={overview.metrics.length > 0} />
          {overview.metrics.map((row, idx, list) => (
            <KeyValueRow
              key={row.key}
              label={row.key}
              value={row.value}
              monospaced
              showDivider={idx < list.length - 1}
            />
          ))}
        </BentoCard>
      ) : null}
    </PageCanvas>
  )
}

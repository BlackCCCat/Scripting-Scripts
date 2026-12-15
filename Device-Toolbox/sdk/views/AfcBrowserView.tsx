import { tr } from "../../core/i18n";
import { HStack, Spacer, Text, useEffect, useState } from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { describeError } from "../../core/debug"
import {
  listAfcDirectory,
  runAfcSelfCheck,
  type AfcEntryItem,
  type AfcSelfCheckResult,
} from "../remote/afc"
import { AfcWorkspacePanel } from "./AfcActionsPanel"
import { TaskStatusSection } from "./TaskStatus"
import {
  BentoCard,
  CompactButton,
  INK,
  MUTED,
  PageCanvas,
  StatusPill,
  barButton,
  hapticError,
  hapticSuccess,
} from "./design"

interface AfcBrowserViewProps {
  session: DeviceSession
}

function parentDirOf(path: string): string {
  if (path === "/" || !path) return "/"
  const idx = path.lastIndexOf("/")
  return idx <= 0 ? "/" : path.slice(0, idx)
}

export function AfcBrowserView({ session }: AfcBrowserViewProps) {
  const [cwd, setCwd] = useState("/")
  const [entries, setEntries] = useState<AfcEntryItem[]>([])
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selfCheck, setSelfCheck] = useState<AfcSelfCheckResult | null>(null)
  const [isChecking, setIsChecking] = useState(false)

  const loadDir = async (dir: string) => {
    setIsLoading(true)
    setError(null)
    try {
      const items = await listAfcDirectory(session, dir)
      setCwd(dir)
      setEntries(items)
    } catch (err) {
      setError(describeError(err))
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void loadDir("/")
  }, [session])

  const handleSelfCheck = async () => {
    if (isChecking) return
    setIsChecking(true)
    setError(null)
    try {
      const result = await runAfcSelfCheck(session)
      hapticSuccess()
      setSelfCheck(result)
      await loadDir(cwd)
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setIsChecking(false)
    }
  }

  return (
    <PageCanvas
      pageTitle={tr("AFC 文件管理")}
      onRefresh={() => loadDir(cwd)}
      trailingAction={cwd !== "/"
        ? barButton(tr("上一级"), "arrow.up", () => { void loadDir(parentDirOf(cwd)) })
        : barButton(tr("刷新"), "arrow.clockwise", () => { void loadDir(cwd) })}
    >
      <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
        {cwd !== "/" ? (
          <CompactButton
            title={tr("返回根目录")}
            systemImage="house"
            tone="neutral"
            action={() => { void loadDir("/") }}
          />
        ) : (
          <Text font="subheadline" fontWeight="semibold" foregroundStyle={INK}>{tr("媒体共享目录")}</Text>
        )}
        <Spacer />
        <CompactButton
          title={isChecking ? tr("自检中…") : tr("读写自检")}
          systemImage="checkmark.shield"
          tone="blue"
          isDisabled={isChecking}
          action={() => { void handleSelfCheck() }}
        />
      </HStack>

      {selfCheck ? (
        <BentoCard contentPadding={14} spacing={6}>
          <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
            <StatusPill text={tr("上次读写自检")} tone="green" />
            <Spacer />
            <Text font="caption" monospacedDigit foregroundStyle={MUTED} textSelection>
              {selfCheck.bytes} B · {selfCheck.durationMs} ms
            </Text>
          </HStack>
          <Text font="caption" monospaced foregroundStyle={MUTED} lineLimit={2} truncationMode="middle" textSelection>
            {selfCheck.remotePath}
          </Text>
        </BentoCard>
      ) : null}

      <TaskStatusSection
        isLoading={isLoading}
        loadingText={tr("正在读取目录…")}
        error={error}
        onRetry={() => { void loadDir(cwd) }}
      />

      <AfcWorkspacePanel
        session={session}
        target={{ kind: "afc" }}
        cwd={cwd}
        entries={entries}
        isLoading={isLoading}
        onNavigateDir={next => { void loadDir(next) }}
        onRefresh={() => { void loadDir(cwd) }}
        onError={setError}
      />
    </PageCanvas>
  )
}

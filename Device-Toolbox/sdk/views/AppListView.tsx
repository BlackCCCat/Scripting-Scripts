import type { AppLookupScope } from "../remote/apps"
import { useAppRows } from "../../pages/useAppRows"
import { AppRowIcon, useAppIcons } from "./AppRowIcon"
import { isScriptingItself } from "../../kit/apps"
import { tr } from "../../core/i18n";
import {
  Button,
  HStack,
  LazyVStack,
  Image,
  ProgressView,
  Spacer,
  Text,
  TextField,
  VStack,
  ZStack,
  useEffect,
  useMemo,
  useState,
} from "scripting"
import type { DeviceSession } from "rsd-sdk"
import { describeError } from "../../core/debug"
import {
  installIpaPackage,
  lookupApps,
  uninstallAppById,
  type AppInstallStage,
  type DetailedAppEntry,
} from "../remote/installer"
import { TaskStatusSection } from "./TaskStatus"
import {
  ACCENT,
  BentoCard,
  CompactButton,
  DividerLine,
  GaugeBar,
  INK,
  MUTED,
  PageCanvas,
  SegmentedPills,
  StatusPill,
  SunkenSlot,
  hapticError,
  hapticSuccess,
  hapticTap,
  toneColor,
} from "./design"

interface AppListViewProps {
  session: DeviceSession
  onOpenContainer: (bundleId: string) => void
}

export function AppListView({ session, onOpenContainer }: AppListViewProps) {
  const [scope, setScope] = useState<AppLookupScope>("User")
  const icons = useAppIcons(session)
  const [apps, setApps] = useState<DetailedAppEntry[]>([])
  const [query, setQuery] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [installProgress, setInstallProgress] = useState<AppInstallStage | null>(null)
  const [actionNote, setActionNote] = useState<string | null>(null)
  const [isMutating, setIsMutating] = useState(false)

  const load = async (targetScope = scope) => {
    setIsLoading(true)
    setError(null)
    try {
      const items = await lookupApps(session, targetScope)
      setApps(items)
    } catch (err) {
      setError(describeError(err))
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void load(scope)
  }, [session, scope])

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return apps
    return apps.filter(
      app =>
        app.name.toLowerCase().includes(q) ||
        app.bundleId.toLowerCase().includes(q) ||
        app.signerIdentity.toLowerCase().includes(q),
    )
  }, [apps, query])

  const list = useAppRows(filteredApps, `${scope}:${query}`)

  const handleInstallIpa = async () => {
    if (isMutating) return
    try {
      const picked = await DocumentPicker.pickFiles({ allowsMultipleSelection: false })
      if (!picked || picked.length === 0) return

      setIsMutating(true)
      setError(null)
      setActionNote(null)
      setInstallProgress({ phase: "prepare", percent: 3, detail: tr("准备安装…") })
      const result = await installIpaPackage(session, {
        pickedPath: picked[0],
        onProgress: setInstallProgress,
      })
      hapticSuccess()
      setActionNote(tr("安装成功：{0}", result.packageName))
      await load(scope)
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setIsMutating(false)
    }
  }

  const handleUninstall = async (app: DetailedAppEntry) => {
    if (isMutating || app.applicationType === "System" || isScriptingItself(app)) return
    const ok = await Dialog.confirm({
      title: tr("卸载 {0}", app.name),
      message: tr("将从设备永久卸载 {0} 并清除其应用数据。", app.bundleId),
      confirmLabel: tr("卸载"),
      cancelLabel: tr("取消"),
    })
    if (!ok) return

    setIsMutating(true)
    setError(null)
    setActionNote(null)
    try {
      await uninstallAppById(session, app.bundleId, progress => {
        setInstallProgress({
          phase: "install",
          percent: progress.percent ?? 50,
          detail: tr("卸载中：{0}", progress.status),
        })
      })
      hapticSuccess()
      setActionNote(tr("已卸载：{0} ({1})", app.name, app.bundleId))
      setInstallProgress(null)
      await load(scope)
    } catch (err) {
      hapticError()
      setError(describeError(err))
    } finally {
      setIsMutating(false)
    }
  }

  const handleAppActions = async (app: DetailedAppEntry) => {
    const actions: Array<{ label: string; destructive?: boolean }> = []
    actions.push({ label: tr("在 HouseArrest 中打开容器") })
    actions.push({ label: tr("复制 Bundle ID") })
    if (app.applicationType !== "System" && !isScriptingItself(app)) {
      actions.push({ label: tr("卸载应用"), destructive: true })
    }

    const choice = await Dialog.actionSheet({
      title: app.name,
      message: tr("{0}\n版本 {1}{2} · 签名 {3}", app.bundleId, app.version, app.build ? ` (${app.build})` : "", app.signerIdentity),
      actions,
    })
    if (choice === null) return

    const pickedLabel = actions[choice]?.label
    if (pickedLabel === tr("在 HouseArrest 中打开容器")) {
      onOpenContainer(app.bundleId)
    } else if (pickedLabel === tr("复制 Bundle ID")) {
      await Pasteboard.setString(app.bundleId)
      hapticSuccess()
      setActionNote(tr("已复制 {0}", app.bundleId))
    } else if (pickedLabel === tr("卸载应用")) {
      await handleUninstall(app)
    }
  }

  return (
    <PageCanvas
      pageTitle={tr("应用安装与管理")}
      onRefresh={() => load(scope)}

    >
      <BentoCard contentPadding={14} spacing={10}>
        <SegmentedPills<AppLookupScope>
          options={[
            { label: tr("用户应用"), value: "User" },
            { label: tr("系统应用"), value: "System" },
            { label: tr("全部"), value: "Any" },
          ]}
          value={scope}
          onChanged={setScope}
          tone="blue"
          isDisabled={isLoading || isMutating}
        />

        <SunkenSlot contentPadding={5} spacing={0}>
          <HStack spacing={8} frame={{ maxWidth: "infinity", minHeight: 36 }} padding={{ leading: 7 }}>
            <Image systemName="magnifyingglass" font={14} foregroundStyle={MUTED} />
            <TextField
              title={tr("搜索应用")}
              prompt={tr("应用名、Bundle ID 或签名者")}
              value={query}
              onChanged={setQuery}
              autocorrectionDisabled
              textInputAutocapitalization="never"
              font="subheadline"
              foregroundStyle={INK}
            />
            {query ? (
              <Button
                action={() => setQuery("")}
                buttonStyle="plain"
                accessibilityLabel={tr("清空搜索")}
              >
                <ZStack frame={{ width: 36, height: 36 }} contentShape="rect">
                  <Image systemName="xmark.circle.fill" font={15} foregroundStyle={MUTED} />
                </ZStack>
              </Button>
            ) : null}
          </HStack>
        </SunkenSlot>

        <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
          {apps.length > 0 ? (
            <Text font="footnote" monospacedDigit foregroundStyle={MUTED}>
              {query.trim() ? tr("匹配 {0} 个应用", filteredApps.length) : tr("共 {0} 个应用", apps.length)}
            </Text>
          ) : null}
          <Spacer />
          <CompactButton
            title={isMutating ? tr("处理中…") : tr("安装本地 IPA")}
            systemImage="square.and.arrow.down"
            tone="blue"
            isDisabled={isMutating}
            action={() => { void handleInstallIpa() }}
          />
        </HStack>

        {installProgress ? (
          <VStack spacing={6} frame={{ maxWidth: "infinity" }}>
            <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
              {installProgress.phase !== "done" ? (
                <ProgressView progressViewStyle="circular" controlSize="small" />
              ) : null}
              <Text
                font="caption" fontWeight="medium" foregroundStyle={ACCENT}
                frame={{ maxWidth: "infinity", alignment: "leading" }}
              >
                {installProgress.detail}
              </Text>
              <Text font="caption" monospacedDigit foregroundStyle={MUTED} layoutPriority={1}>
                {installProgress.percent}%
              </Text>
            </HStack>
            <GaugeBar percent={installProgress.percent} tone={installProgress.phase === "done" ? "green" : "blue"} />
          </VStack>
        ) : null}

        {actionNote ? (
          <Text font="caption" foregroundStyle={toneColor("green")} lineLimit={2} truncationMode="middle">
            {actionNote}
          </Text>
        ) : null}
      </BentoCard>

      <TaskStatusSection
        isLoading={isLoading}
        loadingText={tr("正在读取应用列表…")}
        error={error}
        onRetry={() => { void load(scope) }}
      />

      {filteredApps.length === 0 && !isLoading && !error ? (
        <Text font="footnote" foregroundStyle={MUTED} frame={{ maxWidth: "infinity", minHeight: 56 }}>
          {query.trim() ? tr("未找到匹配的应用") : tr("此分类暂无应用")}
        </Text>
      ) : null}

      {filteredApps.length > 0 ? (
        <BentoCard contentPadding={14} spacing={0}>
          <LazyVStack spacing={0}>
            {list.rows.map((app, idx) => (
              <VStack key={app.bundleId} onAppear={list.onAppear(idx)} spacing={0} frame={{ maxWidth: "infinity" }}>
                <Button
                  action={() => {
                    hapticTap()
                    void handleAppActions(app)
                  }}
                  buttonStyle="plain"
                >
                  <HStack
                    spacing={10}
                    padding={{ vertical: 10, horizontal: 2 }}
                    frame={{ maxWidth: "infinity", alignment: "leading" }}
                    contentShape="rect"
                  >
                    <AppRowIcon icons={icons} id={app.bundleId} />
                    <VStack alignment="leading" spacing={4} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      <Text
                        font="subheadline" fontWeight="semibold" foregroundStyle={INK}
                        lineLimit={2} truncationMode="middle" multilineTextAlignment="leading"
                      >
                        {app.name}
                      </Text>
                      <HStack spacing={8} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                        <Text
                          font="caption" monospaced foregroundStyle={MUTED}
                          lineLimit={1} truncationMode="middle"
                          frame={{ maxWidth: "infinity", alignment: "leading" }}
                        >
                          {app.bundleId}
                        </Text>
                        <HStack spacing={0} frame={{ maxWidth: 90, alignment: "trailing" }} layoutPriority={1}>
                          <StatusPill
                            text={`v${app.version}`}
                            tone={app.applicationType === "System" ? "neutral" : "blue"}
                          />
                        </HStack>
                      </HStack>
                    </VStack>
                    <Image systemName="ellipsis.circle" font={18} foregroundStyle={ACCENT} layoutPriority={1} />
                  </HStack>
                </Button>
                {idx < filteredApps.length - 1 ? <DividerLine /> : null}
              </VStack>
            ))}
          </LazyVStack>
        </BentoCard>
      ) : null}
    </PageCanvas>
  )
}

import { useAppRows } from "../../pages/useAppRows"
import { AppRowIcon, useAppIcons } from "./AppRowIcon"
import { AppPickerButton } from "./AppPicker"
import { tr } from "../../core/i18n";
import {
  HStack,
  LazyVStack,
  Spacer,
  Text,
  VStack,
  useEffect,
  useRef,
  useState,
} from "scripting"
import { describeError } from "../../core/debug"
import {
  launchCoreDeviceApp,
  listCoreDeviceApps,
  listCoreDeviceProcesses,
  pingCoreDeviceXpc,
  readCoreDeviceOverview,
  terminateCoreDeviceProcess,
  type CoreDeviceAppItem,
  type CoreDeviceOverview,
  type CoreDevicePingResult,
  type CoreDeviceProcessItem,
} from "../remote/coreDevice"
import { api } from "../runtime"
import type { DeviceSession } from "rsd-sdk"
import {
  BentoCard,
  CompactButton,
  DividerLine,
  INK,
  InputFieldSlot,
  KeyValueRow,
  MUTED,
  PageCanvas,
  PrimaryButton,
  SecondaryButton,
  SectionHeader,
  SegmentedPills,
  StatusPill,
  barButton,
  hapticError,
  hapticSuccess,
  toneColor,
} from "./design"

interface CoreDeviceViewProps {
  session: DeviceSession
}

type CoreDeviceTab = "info" | "apps" | "ping"

export function CoreDeviceView({ session }: CoreDeviceViewProps) {
  const [tab, setTab] = useState<CoreDeviceTab>("info")
  const [overview, setOverview] = useState<CoreDeviceOverview | null>(null)
  const icons = useAppIcons(session)
  const [apps, setApps] = useState<CoreDeviceAppItem[]>([])
  const appList = useAppRows(apps)
  const [appsMode, setAppsMode] = useState<string>("")
  const [processes, setProcesses] = useState<CoreDeviceProcessItem[]>([])
  const [launchId, setLaunchId] = useState("")
  const [pingResult, setPingResult] = useState<CoreDevicePingResult | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)

  async function loadOverview() {
    setBusy("overview")
    setError(null)
    try {
      const next = await readCoreDeviceOverview(session)
      if (!mountedRef.current) return
      setOverview(next)
    } catch (err) {
      if (!mountedRef.current) return
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  useEffect(() => {
    mountedRef.current = true
    void loadOverview()
    return () => { mountedRef.current = false }
  }, [session])

  async function handleListApps() {
    if (busy) return
    setBusy("apps")
    setError(null)
    setNote(null)
    try {
      const res = await listCoreDeviceApps(session)
      if (!mountedRef.current) return
      setApps(res.apps)
      setAppsMode(res.mode)
      setNote(tr("通过 {0} 获取到 {1} 个应用", res.mode, res.apps.length))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handleListProcesses() {
    if (busy) return
    setBusy("procs")
    setError(null)
    setNote(null)
    try {
      const list = await listCoreDeviceProcesses(session)
      if (!mountedRef.current) return
      setProcesses(list)
      setNote(tr("CoreDevice 进程数：{0}", list.length))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handleLaunch() {
    if (busy) return
    setBusy("launch")
    setError(null)
    setNote(null)
    try {
      await launchCoreDeviceApp(session, launchId)
      if (!mountedRef.current) return
      setNote(tr("已通过 CoreDevice 启动 {0}", launchId.trim()))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handleTerminate(proc: CoreDeviceProcessItem) {
    const ok = await Dialog.confirm({
      title: tr("终止 CoreDevice 进程"),
      message: tr("确认终止 {0} (PID {1})？", proc.executableName, proc.pid),
      confirmLabel: tr("终止"),
      cancelLabel: tr("取消"),
    })
    if (!ok || busy) return
    setBusy(`kill-${proc.pid}`)
    setError(null)
    try {
      await terminateCoreDeviceProcess(session, proc.pid)
      if (!mountedRef.current) return
      setProcesses(prev => prev.filter(p => p.pid !== proc.pid))
      setNote(tr("已终止 PID {0}", proc.pid))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handlePing(serviceName: string) {
    if (busy) return
    setBusy("ping")
    setError(null)
    setNote(null)
    try {
      const res = await pingCoreDeviceXpc(session, serviceName)
      if (!mountedRef.current) return
      setPingResult(res)
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  return (
    <PageCanvas
      pageTitle="CoreDevice XPC"
      onRefresh={loadOverview}
      trailingAction={barButton(tr("刷新"), "arrow.clockwise", () => { void loadOverview() })}
    >
      <SegmentedPills<CoreDeviceTab>
        options={[
          { label: tr("设备信息"), value: "info" },
          { label: tr("应用与进程"), value: "apps" },
          { label: tr("XPC 延迟"), value: "ping" },
        ]}
        value={tab}
        onChanged={next => {
          setError(null)
          setTab(next)
        }}
      />

      {error ? (
        <BentoCard tone="red" spacing={6}>
          <Text font="footnote" foregroundStyle={toneColor("red")} textSelection>{error}</Text>
        </BentoCard>
      ) : null}

      {note ? (
        <BentoCard tone="green" spacing={6}>
          <Text font="footnote" foregroundStyle={toneColor("green")}>{note}</Text>
        </BentoCard>
      ) : null}

      {tab === "info" && overview ? (
        <>
          <BentoCard spacing={8}>
            <HStack>
              <Text font="headline">{tr("服务广播状态")}</Text>
              <Spacer />
              <StatusPill
                text={overview.hasAppService || overview.hasDeviceInfo ? tr("已就绪") : tr("未广播（需 DDI）")}
                tone={overview.hasAppService || overview.hasDeviceInfo ? "green" : "orange"}
                showDot
              />
            </HStack>
            <DividerLine />
            <KeyValueRow label="coredevice.deviceinfo" value={overview.hasDeviceInfo ? tr("已就绪") : tr("未广播（需 DDI）")} showDivider />
            <KeyValueRow label="coredevice.appservice" value={overview.hasAppService ? tr("已就绪") : tr("未广播（需 DDI）")} />
          </BentoCard>

          {overview.warnings.length > 0 ? (
            <BentoCard tone="orange" spacing={4}>
              {overview.warnings.map((w, i) => (
                <Text key={`${i}:${w.slice(0, 12)}`} font="caption" foregroundStyle={toneColor("orange")}>{w}</Text>
              ))}
            </BentoCard>
          ) : null}

          {overview.deviceRows.length > 0 ? (
            <BentoCard spacing={8}>
              <SectionHeader title={tr("设备信息")} />
              {overview.deviceRows.map((row, idx, list) => (
                <KeyValueRow key={row.key} label={row.key} value={row.value} showDivider={idx < list.length - 1} />
              ))}
            </BentoCard>
          ) : null}

          {overview.lockRows.length > 0 ? (
            <BentoCard spacing={8}>
              <SectionHeader title={tr("锁定状态")} />
              {overview.lockRows.map((row, idx, list) => (
                <KeyValueRow key={row.key} label={row.key} value={row.value} showDivider={idx < list.length - 1} />
              ))}
            </BentoCard>
          ) : null}
        </>
      ) : null}

      {tab === "apps" ? (
        <>
          <BentoCard spacing={10}>
            <AppPickerButton session={session} selectedId={launchId} isDisabled={Boolean(busy)} onPick={setLaunchId} />
            <InputFieldSlot label={tr("启动应用 Bundle ID")} value={launchId} onChanged={setLaunchId} monospaced />
            <HStack spacing={10}>
              <PrimaryButton
                title={tr("拉取应用列表")}
                systemImage="square.stack.3d.up"
                isBusy={busy === "apps"}
                isDisabled={Boolean(busy)}
                action={() => { void handleListApps() }}
              />
              <SecondaryButton
                title={tr("拉取进程")}
                systemImage="list.bullet"
                isBusy={busy === "procs"}
                isDisabled={Boolean(busy)}
                action={() => { void handleListProcesses() }}
              />
            </HStack>
            <SecondaryButton
              title={tr("CoreDevice 启动应用")}
              systemImage="play.fill"
              isBusy={busy === "launch"}
              isDisabled={Boolean(busy) || !launchId.trim()}
              action={() => { void handleLaunch() }}
            />
          </BentoCard>

          {apps.length > 0 ? (
            <BentoCard spacing={6}>
              <SectionHeader title={tr("应用列表")} trailing={`${appsMode} · ${apps.length}`} />
              <LazyVStack spacing={6}>
                {appList.rows.map((app, idx) => (
                  <VStack key={app.bundleIdentifier} onAppear={appList.onAppear(idx)} alignment="leading" spacing={2}>
                    {idx > 0 ? <DividerLine /> : null}
                    <HStack spacing={12} frame={{ minHeight: 52 }}>
                      <AppRowIcon icons={icons} id={app.bundleIdentifier} />
                      <VStack alignment="leading" spacing={3}>
                        <Text font="footnote" fontWeight="medium" foregroundStyle={INK}>{app.name}</Text>
                        <Text font="caption" monospaced foregroundStyle={MUTED}>
                          {`${app.bundleIdentifier}${app.version ? ` (${app.version})` : ""}`}
                        </Text>
                      </VStack>
                    </HStack>
                  </VStack>
                ))}
              </LazyVStack>
            </BentoCard>
          ) : null}

          {processes.length > 0 ? (
            <BentoCard spacing={6}>
              <SectionHeader title={tr("CoreDevice 进程")} trailing={`${processes.length}`} />
              <LazyVStack spacing={6}>
                {processes.map((proc, idx) => (
                  <VStack key={String(proc.pid)} spacing={0}>
                    {idx > 0 ? <DividerLine /> : null}
                    <HStack spacing={8} padding={{ vertical: 6 }}>
                      <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                        <Text font="footnote" fontWeight="medium" foregroundStyle={INK} lineLimit={1}>{proc.executableName}</Text>
                        <Text font="caption" monospacedDigit foregroundStyle={MUTED}>{`PID ${proc.pid}`}</Text>
                      </VStack>
                      <CompactButton title={tr("终止")} tone="red" action={() => { void handleTerminate(proc) }} />
                    </HStack>
                  </VStack>
                ))}
              </LazyVStack>
            </BentoCard>
          ) : null}
        </>
      ) : null}

      {tab === "ping" ? (
        <>
          <HStack spacing={10}>
            <PrimaryButton
              title={tr("测试应用服务")}
              systemImage="antenna.radiowaves.left.and.right"
              isBusy={busy === "ping"}
              isDisabled={Boolean(busy)}
              action={() => { void handlePing(api.SERVICES.coreDeviceAppService) }}
            />
            <SecondaryButton
              title={tr("测试设备信息服务")}
              systemImage="info.circle"
              isBusy={busy === "ping"}
              isDisabled={Boolean(busy)}
              action={() => { void handlePing(api.SERVICES.coreDeviceInfo) }}
            />
          </HStack>

          {pingResult ? (
            <BentoCard spacing={8}>
              <KeyValueRow label={tr("目标服务")} value={pingResult.serviceName} monospaced showDivider />
              <KeyValueRow label={tr("HTTP/2 往返时间")} value={`${pingResult.rttMs} ms`} />
            </BentoCard>
          ) : null}
        </>
      ) : null}
    </PageCanvas>
  )
}

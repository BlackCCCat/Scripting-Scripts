import { AppPickerButton } from "./AppPicker"
import { tr } from "../../core/i18n";
import {
  HStack,
  LazyVStack,
  Image,
  Spacer,
  Text,
  VStack,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "scripting"
import { describeError } from "../../core/debug"
import {
  applySimulatedLocation,
  captureDeviceScreenshot,
  killDvtProcess,
  launchDvtApp,
  listDvtProcesses,
  readDiagnosticsExtras,
  resetSimulatedLocation,
  runDevicePowerAction,
  type DiagnosticsExtrasSnapshot,
  type DvtProcessItem,
} from "../remote/dvtLab"
import type { DeviceSession } from "rsd-sdk"
import { formatServiceBytes } from "./format"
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
  hapticError,
  hapticSuccess,
  toneColor,
} from "./design"

interface DvtLabViewProps {
  session: DeviceSession
}

type DvtTab = "screenshot" | "location" | "process" | "diag"

export function DvtLabView({ session }: DvtLabViewProps) {
  const [tab, setTab] = useState<DvtTab>("screenshot")
  const [busy, setBusy] = useState<string | null>(null)
  const [statusNote, setStatusNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)

  // Screenshot
  const [shotInfo, setShotInfo] = useState<{ bytes: number; ms: number; uiImage: UIImage | null } | null>(null)

  // Location
  const [latText, setLatText] = useState("")
  const [lonText, setLonText] = useState("")

  // Processes
  const [processes, setProcesses] = useState<DvtProcessItem[]>([])
  const [procQuery, setProcQuery] = useState("")
  const [launchBundleId, setLaunchBundleId] = useState("")

  // Diagnostics extras
  const [diagExtras, setDiagExtras] = useState<DiagnosticsExtrasSnapshot | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [session])

  const filteredProcesses = useMemo(() => {
    const q = procQuery.trim().toLowerCase()
    return q
      ? processes.filter(p => p.name.toLowerCase().includes(q) || p.realAppName.toLowerCase().includes(q) || String(p.pid).includes(q))
      : processes
  }, [processes, procQuery])

  async function handleTakeScreenshot() {
    if (busy) return
    setBusy("shot")
    setError(null)
    setStatusNote(null)
    try {
      const res = await captureDeviceScreenshot(session)
      if (!mountedRef.current) return
      let uiImage: UIImage | null = null
      try {
        const data = Data.fromUint8Array(res.bytes)
        uiImage = data ? UIImage.fromData(data) : null
      } catch {
        uiImage = null
      }
      setShotInfo({ bytes: res.bytes.length, ms: res.durationMs, uiImage })
      setStatusNote(tr("截图完成：{0} · {1} ms", formatServiceBytes(res.bytes.length), res.durationMs))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function pickLocation() {
    if (busy) return
    setBusy("map")
    setError(null)
    try {
      const point = await Location.pickFromMap()
      if (!mountedRef.current || !point) return
      setLatText(String(point.latitude))
      setLonText(String(point.longitude))
    } catch (err) {
      if (mountedRef.current) setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handleSetLocation() {
    if (busy || !latText.trim() || !lonText.trim()) return
    setBusy("loc-set")
    setError(null)
    setStatusNote(null)
    try {
      const lat = Number(latText)
      const lon = Number(lonText)
      await applySimulatedLocation(session, lat, lon)
      if (!mountedRef.current) return
      setStatusNote(tr("已设置虚拟定位：({0}, {1})", lat, lon))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handleClearLocation() {
    if (busy) return
    setBusy("loc-clear")
    setError(null)
    setStatusNote(null)
    try {
      await resetSimulatedLocation(session)
      if (!mountedRef.current) return
      setStatusNote(tr("已清除虚拟定位，恢复设备真实 GPS。"))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handleLoadProcesses() {
    if (busy) return
    setBusy("proc-list")
    setError(null)
    setStatusNote(null)
    try {
      const items = await listDvtProcesses(session)
      if (!mountedRef.current) return
      setProcesses(items)
      setStatusNote(tr("共读取 {0} 个运行进程", items.length))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handleLaunchApp() {
    if (busy) return
    setBusy("proc-launch")
    setError(null)
    setStatusNote(null)
    try {
      const pid = await launchDvtApp(session, launchBundleId)
      if (!mountedRef.current) return
      setStatusNote(tr("已启动 {0}（PID {1}）", launchBundleId.trim(), pid))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handleKillPid(item: DvtProcessItem) {
    const ok = await Dialog.confirm({
      title: tr("结束进程"),
      message: tr("确认向进程 {0} (PID {1}) 发送 SIGKILL？", item.name || item.pid, item.pid),
      confirmLabel: tr("结束"),
      cancelLabel: tr("取消"),
    })
    if (!ok || busy) return
    setBusy(`kill-${item.pid}`)
    setError(null)
    try {
      await killDvtProcess(session, item.pid)
      if (!mountedRef.current) return
      setProcesses(prev => prev.filter(p => p.pid !== item.pid))
      setStatusNote(tr("已结束进程 PID {0}", item.pid))
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handleReadDiagExtras() {
    if (busy) return
    setBusy("diag-read")
    setError(null)
    try {
      const next = await readDiagnosticsExtras(session)
      if (!mountedRef.current) return
      setDiagExtras(next)
      hapticSuccess()
    } catch (err) {
      if (!mountedRef.current) return
      hapticError()
      setError(describeError(err))
    } finally {
      if (mountedRef.current) setBusy(null)
    }
  }

  async function handlePowerAction(action: "sleep" | "restart") {
    const label = action === "sleep" ? tr("休眠锁屏") : tr("重启设备")
    const ok = await Dialog.confirm({
      title: tr("确认{0}", label),
      message: action === "restart" ? tr("设备将立即重启并断开当前隧道，是否继续？") : tr("设备将立即进入休眠，是否继续？"),
      confirmLabel: label,
      cancelLabel: tr("取消"),
    })
    if (!ok || busy) return
    setBusy(`power-${action}`)
    setError(null)
    try {
      await runDevicePowerAction(session, action)
      if (!mountedRef.current) return
      setStatusNote(tr("已发送{0}指令", label))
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
      pageTitle={tr("DVT 仪器箱")}
    >
      <SegmentedPills<DvtTab>
        forceSegments
        options={[
          { label: tr("截图"), value: "screenshot" },
          { label: tr("定位"), value: "location" },
          { label: tr("进程"), value: "process" },
          { label: tr("硬件扩展"), value: "diag" },
        ]}
        value={tab}
        onChanged={next => {
          setError(null)
          setStatusNote(null)
          setTab(next)
        }}
      />

      {error ? (
        <BentoCard tone="red" spacing={6}>
          <Text font="footnote" foregroundStyle={toneColor("red")} textSelection>{error}</Text>
        </BentoCard>
      ) : null}

      {statusNote ? (
        <BentoCard tone="green" spacing={6}>
          <Text font="footnote" foregroundStyle={toneColor("green")}>{statusNote}</Text>
        </BentoCard>
      ) : null}

      {tab === "screenshot" ? (
        <>
          <PrimaryButton
            title={tr("截取设备当前屏幕")}
            systemImage="camera.viewfinder"
            isBusy={busy === "shot"}
            isDisabled={Boolean(busy)}
            action={() => { void handleTakeScreenshot() }}
          />
          {shotInfo ? (
            <BentoCard spacing={10}>
              <HStack>
                <Text font="headline">{tr("设备截图")}</Text>
                <Spacer />
                <Text font="caption" foregroundStyle={MUTED} monospacedDigit>
                  {`${formatServiceBytes(shotInfo.bytes)} · ${shotInfo.ms} ms`}
                </Text>
              </HStack>
              {shotInfo.uiImage ? (
                <>
                  <Image
                    image={shotInfo.uiImage}
                    resizable
                    scaleToFit
                    frame={{ maxWidth: "infinity", maxHeight: 360 }}
                  />
                  <SecondaryButton
                    title={tr("全屏查看截图")}
                    systemImage="arrow.up.left.and.arrow.down.right"
                    action={() => { if (shotInfo.uiImage) void QuickLook.previewImage(shotInfo.uiImage) }}
                  />
                </>
              ) : null}
            </BentoCard>
          ) : null}
        </>
      ) : null}

      {tab === "location" ? (
        <BentoCard spacing={12}>
          <HStack spacing={8}>
            <InputFieldSlot label={tr("纬度 (Lat)")} value={latText} onChanged={setLatText} keyboardType="numbersAndPunctuation" monospaced />
            <InputFieldSlot label={tr("经度 (Lon)")} value={lonText} onChanged={setLonText} keyboardType="numbersAndPunctuation" monospaced />
          </HStack>
          <SecondaryButton title={tr("从地图选取")} systemImage="map" isDisabled={Boolean(busy)}
            action={() => { void pickLocation() }} />
          <HStack spacing={10}>
            <PrimaryButton
              title={tr("应用模拟定位")}
              systemImage="location.fill"
              isBusy={busy === "loc-set"}
              isDisabled={Boolean(busy) || !latText.trim() || !lonText.trim()}
              action={() => { void handleSetLocation() }}
            />
            <SecondaryButton
              title={tr("恢复真实定位")}
              systemImage="location.slash"
              isBusy={busy === "loc-clear"}
              isDisabled={Boolean(busy)}
              action={() => { void handleClearLocation() }}
            />
          </HStack>
        </BentoCard>
      ) : null}

      {tab === "process" ? (
        <>
          <BentoCard spacing={10}>
            <AppPickerButton session={session} selectedId={launchBundleId} isDisabled={Boolean(busy)} onPick={setLaunchBundleId} />
            <InputFieldSlot label={tr("启动应用 Bundle ID")} value={launchBundleId} onChanged={setLaunchBundleId} monospaced />
            <HStack spacing={10}>
              <PrimaryButton
                title={tr("启动应用")}
                systemImage="play.circle"
                isBusy={busy === "proc-launch"}
                isDisabled={Boolean(busy) || !launchBundleId.trim()}
                action={() => { void handleLaunchApp() }}
              />
              <SecondaryButton
                title={tr("拉取进程列表")}
                systemImage="arrow.clockwise"
                isBusy={busy === "proc-list"}
                isDisabled={Boolean(busy)}
                action={() => { void handleLoadProcesses() }}
              />
            </HStack>
          </BentoCard>

          <BentoCard spacing={8}>
            <InputFieldSlot label={tr("搜索进程名或 PID")} value={procQuery} onChanged={setProcQuery} placeholder={tr("过滤进程")} />
            <LazyVStack spacing={8}>
              {filteredProcesses.length > 0 ? filteredProcesses.map((item, idx) => (
                <VStack key={String(item.pid)} spacing={0}>
                  {idx > 0 ? <DividerLine /> : null}
                  <HStack spacing={8} padding={{ vertical: 8 }}>
                    <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                      <Text font="footnote" fontWeight="medium" foregroundStyle={INK} lineLimit={1}>
                        {item.name || item.realAppName || `PID ${item.pid}`}
                      </Text>
                      <Text font="caption" monospacedDigit foregroundStyle={MUTED}>
                        {`PID ${item.pid}${item.isApplication ? " · App" : ""}`}
                      </Text>
                    </VStack>
                    <CompactButton title={tr("结束")} tone="red" action={() => { void handleKillPid(item) }} />
                  </HStack>
                </VStack>
              )) : (
                <Text font="footnote" foregroundStyle={MUTED}>{tr("点击“拉取进程列表”查看当前运行进程（需开发者模式与 DDI）。")}</Text>
              )}
            </LazyVStack>
          </BentoCard>
        </>
      ) : null}

      {tab === "diag" ? (
        <>
          <PrimaryButton
            title={tr("读取 Wi-Fi / GasGauge / MobileGestalt")}
            systemImage="stethoscope"
            isBusy={busy === "diag-read"}
            isDisabled={Boolean(busy)}
            action={() => { void handleReadDiagExtras() }}
          />
          {diagExtras ? (
            <>
              {diagExtras.mobileGestaltNote ? (
                <BentoCard tone="orange" spacing={4}>
                  <SectionHeader title="MobileGestalt" />
                  <Text font="footnote" foregroundStyle={toneColor("orange")}>{diagExtras.mobileGestaltNote}</Text>
                </BentoCard>
              ) : null}
              {diagExtras.mobileGestaltRows.length > 0 ? (
                <BentoCard spacing={8}>
                  <SectionHeader title="MobileGestalt" />
                  {diagExtras.mobileGestaltRows.map((row, idx, list) => (
                    <KeyValueRow key={row.key} label={row.key} value={row.value} showDivider={idx < list.length - 1} />
                  ))}
                </BentoCard>
              ) : null}
              {diagExtras.wifiRows.length > 0 ? (
                <BentoCard spacing={8}>
                  <SectionHeader title="Wi-Fi IORegistry" />
                  {diagExtras.wifiRows.map((row, idx, list) => (
                    <KeyValueRow key={row.key} label={row.key} value={row.value} monospaced showDivider={idx < list.length - 1} />
                  ))}
                </BentoCard>
              ) : null}
              {diagExtras.gasGaugeRows.length > 0 ? (
                <BentoCard spacing={8}>
                  <SectionHeader title={tr("GasGauge 原始字段")} />
                  {diagExtras.gasGaugeRows.map((row, idx, list) => (
                    <KeyValueRow key={row.key} label={row.key} value={row.value} monospaced showDivider={idx < list.length - 1} />
                  ))}
                </BentoCard>
              ) : null}
            </>
          ) : null}
          <SectionHeader title={tr("电源控制")} />
          <HStack spacing={10}>
            <SecondaryButton
              title={tr("休眠锁屏")}
              systemImage="moon.zzz"
              isBusy={busy === "power-sleep"}
              isDisabled={Boolean(busy)}
              action={() => { void handlePowerAction("sleep") }}
            />
            <SecondaryButton
              title={tr("重启设备")}
              systemImage="restart.circle"
              tone="red"
              isBusy={busy === "power-restart"}
              isDisabled={Boolean(busy)}
              action={() => { void handlePowerAction("restart") }}
            />
          </HStack>
        </>
      ) : null}
    </PageCanvas>
  )
}

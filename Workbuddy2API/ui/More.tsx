import { Button, DisclosureGroup, HStack, Image, Label, Link, List, NavigationLink, Picker, ProgressView, Rectangle, Section, Text, TextField, Toggle, VStack, useEffect, useState } from "scripting"
import { isLanguagePreference, languagePreference, localizedAlert, localizedConfirm, localizeMessage, setLanguagePreference, t } from "../local/localization"
import { useLanguage } from "./useLanguage"
import { Script } from "scripting"
import { accountRotationEnabled, accounts, addressHost, credentialStorageCounts, credentialSyncEnabled, fixedAccountUid, hiddenModelIds, listenPort, modelCatalog, modelCatalogNeedsRefresh, serviceIdleMinutes, serviceIdleOptions, setAccountRotationEnabled, setAddressHost, setCredentialSyncEnabled, setFixedAccountUid, setListenPort, setModelHidden, setServiceIdleMinutes, type ModelEntry } from "../local/store"
import { clearDiagnosticRun, diagnosticDisplayLine, diagnosticFailure, diagnosticFieldsText, diagnosticLocalTime, diagnosticOutcomeName, diagnosticSnapshot, diagnosticStageName, diagnosticsEnabled, exportDiagnosticFile, readDiagnosticLog, setDiagnosticsEnabled, subscribeDiagnostics, type DiagnosticRequest } from "../local/diagnostics"
import { claimGift, giftStatus, refreshBalance, refreshModelCatalog, vouchers, type GiftStatus, type Voucher } from "../local/upstream"
import { changeGatewayKeepAliveMode, gatewayState, refreshServiceActivityLanguage, serviceAddress, serviceDefaultHost, setLanEnabled, startGateway, stopExternalGateway, stopGateway, subscribeGateway } from "../local/gateway"
import { accent, alertError, Busy, Failure, heroSurface, Hint, PageBackdrop, pageMargins, StatusDot, SymbolTile } from "./Shared"

export function MorePage({ onAccountsChanged }: { onAccountsChanged: () => void }) {
  useLanguage()
  const [state, setState] = useState(gatewayState)
  const [busy, setBusy] = useState(false)
  const [host, setHost] = useState(() => addressHost(""))
  const [portText, setPortText] = useState(() => String(listenPort()))
  const [idleMinutes, setIdleMinutes] = useState(serviceIdleMinutes)
  const [rotation, setRotation] = useState(accountRotationEnabled)
  const [fixedUid, setFixedUid] = useState(fixedAccountUid)
  const [logging, setLogging] = useState(diagnosticsEnabled)
  const [syncing, setSyncing] = useState(false)
  const [cloudProgress, setCloudProgress] = useState<{ completed: number; total: number; phase: string } | null>(null)
  const [cloudSync, setCloudSync] = useState(credentialSyncEnabled)
  useEffect(() => subscribeGateway(() => setState(gatewayState())), [])
  const autoHost = serviceDefaultHost
  async function toggle() {
    if (busy) return
    setBusy(true)
    try {
      if (gatewayState().running) await stopGateway()
      else if (gatewayState().external) await stopExternalGateway()
      else await startGateway()
      setState(gatewayState())
    }
    catch (error) { setState(gatewayState()); await alertError(error) }
    finally { if (Script.supportsMinimization()) Script.enableMinimize(gatewayState().running); setBusy(false) }
  }
  async function changeLan(value: boolean) {
    if (busy) return
    setBusy(true)
    try {
      const wasRunning = gatewayState().running
      if (wasRunning) await stopGateway()
      setLanEnabled(value)
      if (wasRunning) await startGateway()
      setState(gatewayState())
    } catch (error) { setState(gatewayState()); await alertError(error) }
    finally { if (Script.supportsMinimization()) Script.enableMinimize(gatewayState().running); setBusy(false) }
  }
  async function changeKeepAlive(value: string) {
    if (busy || (value !== "location" && value !== "audio")) return
    setBusy(true)
    try { await changeGatewayKeepAliveMode(value) }
    catch (error) { await alertError(error) }
    finally { setBusy(false) }
  }
  async function saveEndpoint() {
    if (busy) return
    setBusy(true)
    try {
      const port = Number(portText.trim())
      if (!/^\d+$/.test(portText.trim()) || port < 1 || port > 65535) throw new Error("端口必须是 1-65535 的整数")
      setAddressHost(host)
      setListenPort(port)
      if (gatewayState().running && gatewayState().port !== port) { await stopGateway(); await startGateway() }
      setState(gatewayState())
    } catch (error) { setState(gatewayState()); await alertError(error) }
    finally { if (Script.supportsMinimization()) Script.enableMinimize(gatewayState().running); setBusy(false) }
  }
  async function copyAddress() {
    try {
      const url = serviceAddress()
      await Pasteboard.setString(url)
      await localizedAlert({ title: "已复制", message: url })
    } catch (error) { await alertError(error) }
  }
  async function changeRotation(value: boolean) {
    try {
      if (!value && !fixedUid) {
        const first = accounts().find(account => account.enabled !== false) ?? accounts()[0]
        if (!first) throw new Error("请先添加账号")
        setFixedAccountUid(first.uid)
        setFixedUid(first.uid)
      }
      setAccountRotationEnabled(value)
      setRotation(value)
    } catch (error) { await alertError(error) }
  }
  async function changeCloudSync(value: boolean) {
    if (syncing) return
    setSyncing(true)
    const before = credentialSyncEnabled()
    const accountCount = accounts().length
    try {
      await setCredentialSyncEnabled(value, (completed, total, phase) => setCloudProgress({ completed, total, phase }))
    } catch (error) { await alertError(error) }
    finally {
      setCloudSync(credentialSyncEnabled())
      if (credentialSyncEnabled() !== before || accounts().length !== accountCount) onAccountsChanged()
      setCloudProgress(null)
      setSyncing(false)
    }
  }
  const accountChoices = accounts()
  const storedCredentials = !syncing ? credentialStorageCounts() : null
  const endpointChanged = host !== addressHost("") || portText !== String(listenPort())
  return <List navigationTitle={t("更多")} navigationBarTitleDisplayMode="large" listStyle="insetGroup"
    scrollContentBackground="hidden" background={<PageBackdrop />} contentMargins={pageMargins}>
    <Section title={t("设置")}>
      <Picker title={t("语言")} systemImage="globe" pickerStyle="menu" value={languagePreference()}
        onChanged={(value: string) => {
          if (!isLanguagePreference(value) || value === languagePreference()) return
          try {
            setLanguagePreference(value)
            void refreshServiceActivityLanguage().catch(alertError)
          } catch (error) { void alertError(error) }
        }}>
        <Text tag="system">{t("跟随系统")}</Text>
        <Text tag="zh-Hans">简体中文</Text>
        <Text tag="zh-Hant">繁體中文</Text>
      </Picker>
    </Section>
    <Section>
      <NavigationLink destination={<AboutPage />} listRowBackground={<Rectangle fill={heroSurface} />}>
        <HStack spacing={12} padding={{ vertical: 5 }}>
          <SymbolTile symbol="slider.horizontal.3" />
          <VStack alignment="leading" spacing={4}>
            <Text font="headline">WorkBuddy2API</Text>
            <Hint>{t("开源与关于")}</Hint>
          </VStack>
        </HStack>
      </NavigationLink>
    </Section>
    <Section title={t("本机 API 服务")}>
      <Toggle value={state.running || state.external} disabled={busy} tint={accent} onChanged={() => void toggle()}>
        <HStack spacing={10}>
          <Image systemName="server.rack" foregroundStyle={accent} />
          <VStack alignment="leading" spacing={3}>
            <Text>HTTP API</Text>
            <HStack spacing={5}>
              <StatusDot color={state.running || state.external ? "systemGreen" : "systemGray"} />
              <Hint>{busy ? t("正在处理…") : state.running ? t("运行中") : state.external ? t("后台实例运行中") : t("已停止")}</Hint>
            </HStack>
          </VStack>
        </HStack>
      </Toggle>
      <HStack spacing={8}>
        <Text font="subheadline" fontDesign="monospaced" lineLimit={1} truncationMode="middle"
          frame={{ maxWidth: "infinity", alignment: "leading" }}>{serviceAddress()}</Text>
        <Button title={t("复制地址")} systemImage="doc.on.doc" labelStyle="iconOnly" buttonStyle="borderless"
          disabled={endpointChanged} action={() => void copyAddress()} />
      </HStack>
      <Picker title={t("保活方式")} systemImage="location" pickerStyle="menu" value={state.keepAliveMode} disabled={busy}
        onChanged={(value: string) => void changeKeepAlive(value)}>
        <Text tag="location">{t("定位")}</Text>
        <Text tag="audio">{t("音频")}</Text>
      </Picker>
      <Picker title={t("空闲停服并退出")} systemImage="timer" pickerStyle="menu" value={idleMinutes} disabled={busy}
        onChanged={(minutes: number) => { try { setServiceIdleMinutes(minutes); setIdleMinutes(minutes) } catch (error) { void alertError(error) } }}>
        {serviceIdleOptions.map(minutes => <Text key={minutes} tag={minutes}>{minutes ? t`${minutes} 分钟` : t("不自动关闭")}</Text>)}
      </Picker>
      <Toggle title={t("局域网访问")} systemImage="wifi" value={state.lan} disabled={busy} tint={accent} onChanged={value => void changeLan(value)} />
      <Toggle title={t("账号轮询")} systemImage="arrow.triangle.2.circlepath" value={rotation} disabled={!accountChoices.length}
        tint={accent} onChanged={value => void changeRotation(value)} />
      {!rotation && !!accountChoices.length && <Picker title={t("固定账号")} pickerStyle="navigationLink" value={fixedUid}
        onChanged={(uid: string) => { try { setFixedAccountUid(uid); setFixedUid(uid) } catch (error) { void alertError(error) } }}>
        {!!fixedUid && !accountChoices.some(item => item.uid === fixedUid) && <Text tag={fixedUid}>{t("原账号已移除")}</Text>}
        {accountChoices.map(item => <Text key={item.uid} tag={item.uid}>{item.nickname || item.uid}</Text>)}
      </Picker>}
      {!rotation && !accountChoices.length && <Hint>{t("请先添加账号，再选择固定账号。")}</Hint>}
      <DisclosureGroup title={t("连接设置")}>
        <HStack spacing={10}>
          <Text>{t("主机名或 IP")}</Text>
        <TextField title={t("主机名或 IP")} labelsHidden prompt={t(autoHost())} value={host} onChanged={setHost} />
        </HStack>
        <HStack spacing={10}>
          <Text>{t("端口")}</Text>
          <TextField title={t("端口")} labelsHidden value={portText} keyboardType="numberPad" onChanged={setPortText} />
        </HStack>
        {endpointChanged && <Button title={t("保存地址和端口")} systemImage="checkmark" buttonStyle="borderless"
          disabled={busy} action={() => void saveEndpoint()} />}
        <Hint>{t("留空使用当前网络地址。主机名用于生成连接地址，更改端口会重启运行中的服务。")}</Hint>
        <Hint>{t("客户端的 Base URL 在地址后加 /v1。API Key 可留空。")}</Hint>
        {state.running && <Hint>{state.activityActive ? t("实时活动已开启") : t("实时活动未显示")}</Hint>}
      </DisclosureGroup>
      {state.running && Script.supportsMinimization() && <Button title={t("收起界面，保持服务")} systemImage="rectangle.compress.vertical"
        action={() => { void Script.minimize() }} />}
      {!!state.backgroundIssue && <Text foregroundStyle="systemOrange">{`${state.running ? t("后台保活不可用") : t("后台保活停止失败")}：${localizeMessage(state.backgroundIssue)}`}</Text>}
      {!!state.activityIssue && <Text foregroundStyle="systemOrange">{localizeMessage(state.activityIssue)}</Text>}
      {!!state.lastError && <Text foregroundStyle="systemRed">{localizeMessage(state.lastError)}</Text>}
      {state.lan && <Hint>{t("局域网使用明文 HTTP 且无鉴权，请仅在可信网络中开启。")}</Hint>}
    </Section>
    <Section title={t("模型与诊断")}>
      <NavigationLink destination={<ModelsPage />}><Label title={t("模型列表")} systemImage="square.stack.3d.up" /></NavigationLink>
      <NavigationLink destination={<LogsPage />}><Label title={t("请求诊断日志")} systemImage="text.alignleft" /></NavigationLink>
      <Toggle title={t("记录请求日志")} systemImage="waveform.path.ecg" value={logging} tint={accent} onChanged={value => {
        try { setDiagnosticsEnabled(value); setLogging(value) } catch (error) { void alertError(error) }
      }} />
    </Section>
    <Section title={t("账号与资源")}>
      <Toggle title={t("iCloud 同步登录信息")} systemImage="icloud" value={cloudSync} disabled={syncing} tint={accent}
        onChanged={value => void changeCloudSync(value)} />
      {syncing && cloudProgress && <VStack alignment="leading" spacing={6}>
        <ProgressView value={cloudProgress.completed} total={cloudProgress.total} progressViewStyle="linear" tint={accent} />
        <Hint>{t(cloudProgress.phase)}</Hint>
      </VStack>}
      {!syncing && <Hint>{storedCredentials === null ? t("钥匙串数量暂不可读取")
        : t`本机 ${storedCredentials.local} 个 · iCloud ${storedCredentials.cloud} 个`}</Hint>}
      <NavigationLink destination={<GiftPage />}><Label title={t("礼包")} systemImage="gift" /></NavigationLink>
      <NavigationLink destination={<VouchersPage />}><Label title={t("券码")} systemImage="ticket" /></NavigationLink>
      <HStack spacing={8}><Label title={t("补偿")} systemImage="arrow.uturn.backward.circle" /><Hint>{t("活动已结束")}</Hint></HStack>
    </Section>
  </List>
}

function AboutPage() {
  useLanguage()
  return <List navigationTitle={t("开源与关于")}>
    <Section title={t("项目")}><Text>WorkBuddy2API for Scripting</Text><Hint>{t("界面参考 wb2api-ios，账号协议参考 workbuddy2api-panel。感谢 WorkBuddy-Daily 和 magpie-workbuddy-tasks 提供的参考，以及各项目的作者和维护者。")}</Hint></Section>
    <Section title={t("原项目")}>
      <Link url="https://github.com/chenyynx/wb2api-ios"><HStack spacing={9}><Image systemName="iphone" foregroundStyle="systemBlue" /><Text>{t("wb2api-ios · iOS 原项目")}</Text></HStack></Link>
      <Link url="https://github.com/misakano7545/workbuddy2api-panel"><HStack spacing={9}><Image systemName="server.rack" foregroundStyle="systemGreen" /><Text>{t("workbuddy2api-panel · 上游后端")}</Text></HStack></Link>
      <Link url="https://github.com/L0NE-6/WorkBuddy-Daily"><HStack spacing={9}><Image systemName="checklist" foregroundStyle="systemOrange" /><Text>{t("WorkBuddy-Daily · 任务自动化参考")}</Text></HStack></Link>
      <Link url="https://github.com/jichie/magpie-workbuddy-tasks"><HStack spacing={9}><Image systemName="checkmark.square" foregroundStyle="systemPurple" /><Text>{t("magpie-workbuddy-tasks · 成长任务参考")}</Text></HStack></Link>
    </Section>
    <Section title={t("同步参考")}>
      <Hint>{t("iOS 界面最初参考 42cd9651。iOS 与后端提交于 2026-10-31 核对；WorkBuddy-Daily 于 2026-11-01 核对，magpie-workbuddy-tasks 于 2026-11-17 核对。本脚本仅同步适用功能。")}</Hint>
      <Link url="https://github.com/chenyynx/wb2api-ios/commit/5c809a055d9a417370843abf8aa855c7eb755b97"><HStack spacing={9}><Image systemName="arrow.triangle.2.circlepath" foregroundStyle="systemBlue" /><Text>{t("iOS 最新提交 · 5c809a055d9a")}</Text></HStack></Link>
      <Link url="https://github.com/misakano7545/workbuddy2api-panel/commit/8ab87d4e5178318fcbee9f611c48d3316749edc2"><HStack spacing={9}><Image systemName="arrow.triangle.2.circlepath" foregroundStyle="systemGreen" /><Text>{t("后端最新提交 · 8ab87d4e5178")}</Text></HStack></Link>
      <Link url="https://github.com/L0NE-6/WorkBuddy-Daily/commit/c442bab4d356e3450433df83de9c2dabe3248239"><HStack spacing={9}><Image systemName="arrow.triangle.2.circlepath" foregroundStyle="systemOrange" /><Text>{t("任务最新提交 · c442bab4d356")}</Text></HStack></Link>
      <Link url="https://github.com/jichie/magpie-workbuddy-tasks/commit/0474b8c9105cba4bf341dbfd2b9c8c08fa240b17"><HStack spacing={9}><Image systemName="arrow.triangle.2.circlepath" foregroundStyle="systemPurple" /><Text>{t("magpie 任务参考 · 0474b8c9105c")}</Text></HStack></Link>
    </Section>
  </List>
}

function lastAccount(request: DiagnosticRequest): string {
  const fields = request.events.findLast(event => event.stage === "route.selected")?.fields
  if (!fields?.account) return ""
  const site = typeof fields.site === "string" ? t(fields.site) : ""
  const account = fields.account === "已删除账号" ? t("已删除账号") : fields.account
  return fields.uidSuffix ? t`${account} · ${site} · UID 尾号 ${fields.uidSuffix}` : t`UID 尾号 ${account}`
}

function DiagnosticDetailPage({ id }: { id: string }) {
  useLanguage()
  const [request, setRequest] = useState(() => diagnosticSnapshot()?.requests.find(item => item.id === id))
  useEffect(() => subscribeDiagnostics(() => setRequest(diagnosticSnapshot()?.requests.find(item => item.id === id))), [id])
  if (!request) return <List navigationTitle={t`请求 ${id}`}><Section><Hint>{t("这条记录已被清理或由新的服务运行替换")}</Hint></Section></List>
  return <List navigationTitle={t`请求 ${request.id}`}>
    <Section title={t("请求")}><Text>{`${request.method ?? t("未知")} ${t(request.path ?? "未识别路径")}`}</Text>
      {!!request.model && <Text>{t`模型：${t(request.model)}`}</Text>}
      {!!lastAccount(request) && <Text>{t`最后尝试账号：${lastAccount(request)}`}</Text>}
      <Hint>{`${diagnosticLocalTime(request.at)} · ${request.stream ? t("流式") : t("非流式")} · ${diagnosticOutcomeName(request.outcome)} · ${((request.events.at(-1)?.at ?? Date.now()) - request.at)} ms${request.status ? ` · HTTP ${request.status}` : ""}`}</Hint>
      {!!diagnosticFailure(request) && <Text foregroundStyle="systemRed">{diagnosticFailure(request)}</Text>}
    </Section>
    <Section title={t("过程")}>
      {request.events.map((event, index) => <VStack key={`${event.at}:${index}`} alignment="leading" spacing={3}>
        <Text>{diagnosticStageName(event.stage)}</Text>
        <Hint>{`${diagnosticLocalTime(event.at).slice(11, 19)} · +${event.at - request.at} ms`}</Hint>
        {!!event.fields && <Text font="caption" foregroundStyle="secondaryLabel">{diagnosticFieldsText(event.fields)}</Text>}
      </VStack>)}
      {!!request.droppedEvents && <Hint>{t`已省略 ${request.droppedEvents} 条较早的过程记录`}</Hint>}
    </Section>
  </List>
}

function DiagnosticLogTextPage() {
  useLanguage()
  const [lines, setLines] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  async function load() {
    setLoading(true)
    try {
      const content = await readDiagnosticLog()
      setLines(content.trimEnd().split("\n").filter(Boolean))
      setError("")
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setLoading(false) }
  }
  useEffect(() => { void load() }, [])
  return <List navigationTitle={t("查看完整日志")} toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" disabled={loading} action={() => void load()} /> }}>
    {loading && <Section><Hint>{t("正在读取日志…")}</Hint></Section>}
    {!!error && <Section><Failure error={error} /></Section>}
    {!loading && !error && <>
      <Section title={t`完整日志 · ${lines.length} 行`}>
        {!lines.length && <Hint>{t("当前没有日志内容")}</Hint>}
        {lines.map((line, index) => <Text key={index} font="caption2" fontDesign="monospaced" foregroundStyle="label">{diagnosticDisplayLine(line)}</Text>)}
      </Section>
    </>}
  </List>
}

function LogsPage() {
  useLanguage()
  const [run, setRun] = useState(diagnosticSnapshot)
  const [busy, setBusy] = useState(false)
  useEffect(() => subscribeDiagnostics(() => setRun(diagnosticSnapshot())), [])
  async function clear() {
    if (!await localizedConfirm({ title: "清理请求日志", message: "清理当前日志？服务运行时的新请求仍会继续记录。", confirmLabel: "清理", cancelLabel: "取消" })) return
    try { await clearDiagnosticRun(); setRun(diagnosticSnapshot()) }
    catch (error) { await alertError(error) }
  }
  async function exportLog() {
    if (!diagnosticSnapshot() || busy) return
    setBusy(true)
    let path: string | null = null
    try {
      path = await exportDiagnosticFile()
      await ShareSheet.present([path])
    } catch (error) { await alertError(error) }
    finally { if (path) try { await FileManager.remove(path) } catch { }; setBusy(false) }
  }
  return <List navigationTitle={t("请求诊断日志")} toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" action={() => setRun(diagnosticSnapshot())} /> }}>
    <Section title={t("本次服务")}>
      {!run && <Hint>{t("暂无日志。开启 HTTP 服务后开始记录；下次启动会替换上一份。")}</Hint>}
      {!!run && <>
        <Text>{t`${diagnosticLocalTime(run.startedAt)} 启动 · ${run.endedAt ? t("已关闭") : t("运行中或上次异常结束")}`}</Text>
        <Hint>{t`${run.lan ? t("局域网") : t("本机")} · 端口 ${run.port} · ${run.requests.length} 条请求${run.droppedRequests ? t` · 已裁掉较早的 ${run.droppedRequests} 条` : ""}`}</Hint>
        {run.saveFailed && <Text foregroundStyle="systemOrange">{t("部分日志未能写入设备存储")}</Text>}
      </>}
      <Hint>{t("按请求查看连接、账号换号、思考生成、写出和断开阶段。页面显示最近 200 条请求、每条最多 80 个事件；导出的文本日志包含本次运行全部已记录事件。")}</Hint>
    </Section>
    {!!run && <Section title={t("操作")}>
      <NavigationLink destination={<DiagnosticLogTextPage />}><HStack spacing={10}><Image systemName="doc.text" /><Text>{t("查看日志")}</Text></HStack></NavigationLink>
      <Button title={t("导出完整日志")} systemImage="square.and.arrow.up" disabled={busy} action={() => void exportLog()} />
      <Button title={t("清理日志")} systemImage="trash" disabled={busy} action={() => void clear()} />
    </Section>}
    {!!run?.requests.length && <Section title={t("请求记录")}>
      {[...run.requests].reverse().map(request => <NavigationLink key={request.id} destination={<DiagnosticDetailPage id={request.id} />}>
        <HStack spacing={10}>
          <Image systemName={request.outcome === "ok" ? "checkmark.circle.fill" : request.outcome ? "exclamationmark.circle.fill" : "clock"} foregroundStyle={request.outcome === "ok" ? "systemGreen" : request.outcome === "error" ? "systemRed" : "systemOrange"} />
          <VStack alignment="leading" spacing={2} frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Text lineLimit={1}>{request.model ? t(request.model) : `${request.method ?? t("连接")} ${t(request.path ?? "")}`}</Text>
            <Hint>{`${request.stream ? t("流式") : t("非流式")} · ${diagnosticOutcomeName(request.outcome)} · ${((request.events.at(-1)?.at ?? Date.now()) - request.at)} ms · ${diagnosticLocalTime(request.at).slice(11, 19)}`}</Hint>
            {!!lastAccount(request) && <Hint>{t`账号：${lastAccount(request)}`}</Hint>}
            {!!diagnosticFailure(request) && <Text font="caption" foregroundStyle="systemRed" lineLimit={2}>{diagnosticFailure(request)}</Text>}
          </VStack>
        </HStack>
      </NavigationLink>)}
    </Section>}
  </List>
}

function GiftPage() {
  useLanguage()
  const [items, setItems] = useState<Record<string, GiftStatus>>({})
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  async function refresh() {
    if (busy) return
    setBusy(true); setLoading(true); setError("")
    const next: Record<string, GiftStatus> = {}, failures: string[] = []
    for (const account of accounts().filter(item => !item.enterpriseId)) {
      try { next[account.uid] = await giftStatus(account.uid) }
      catch (cause) { failures.push(`${account.nickname}：${cause instanceof Error ? cause.message : String(cause)}`) }
    }
    setItems(next); setError(failures.join("\n")); setLoading(false); setBusy(false)
  }
  async function claim(uid: string) {
    if (busy) return
    setBusy(true); setError("")
    try {
      const amount = await claimGift(uid)
      setItems(previous => ({ ...previous, [uid]: { ...previous[uid], claimed: true } }))
      let message = `已领取 ${amount} 积分`
      try { await refreshBalance(uid) } catch { message += "；余额刷新失败，可在账号页重试" }
      await localizedAlert({ message })
    }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  useEffect(() => { void refresh() }, [])
  return <List navigationTitle={t("礼包")} toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" disabled={busy || loading} action={() => void refresh()} /> }}>
    {!!error && <Failure error={error} />}
    {!accounts().length && <Hint>{t("请先添加账号")}</Hint>}
    {accounts().filter(item => !item.enterpriseId).map(account => <Section key={account.uid} title={account.nickname || account.uid}>
      {loading && <Busy text={t("正在查询礼包状态…")} />}
      {!items[account.uid] && !loading && <Hint>{t("暂未取得礼包状态")}</Hint>}
      {!!items[account.uid] && <Text>{!items[account.uid].active ? t("当前没有活动") : items[account.uid].claimed ? t("已领取") : items[account.uid].creditNum > 0 ? t`待领取 ${items[account.uid].creditNum} 积分` : t("暂无可领取积分")}</Text>}
      {!!items[account.uid]?.endTime && <Hint>{t`截止 ${items[account.uid].endTime}`}</Hint>}
      {items[account.uid]?.active && !items[account.uid].claimed && items[account.uid].creditNum > 0 && <Button title={t("领取礼包")} systemImage="gift.fill" disabled={busy} action={() => void claim(account.uid)} />}
    </Section>)}
    <Section><Hint>{t("领取前会重新查询上游状态；礼包活动以账号实际返回为准。")}</Hint></Section>
  </List>
}

function VouchersPage() {
  useLanguage()
  const [items, setItems] = useState<Array<{ uid: string; nickname: string; voucher: Voucher }>>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function refresh() {
    if (busy) return
    setBusy(true); setError("")
    const next: Array<{ uid: string; nickname: string; voucher: Voucher }> = [], failures: string[] = []
    for (const account of accounts().filter(item => item.site === "cn" && !item.enterpriseId)) {
      try { for (const voucher of await vouchers(account.uid)) next.push({ uid: account.uid, nickname: account.nickname, voucher }) }
      catch (cause) { failures.push(`${account.nickname}：${cause instanceof Error ? cause.message : String(cause)}`) }
    }
    setItems(next); setError(failures.join("\n")); setBusy(false)
  }
  useEffect(() => { void refresh() }, [])
  return <List navigationTitle={t("券码")} toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" disabled={busy} action={() => void refresh()} /> }}>
    {busy && <Busy />}{!!error && <Failure error={error} />}
    {!busy && !items.length && !error && <Hint>{t("暂无历史券码")}</Hint>}
    {items.map(item => <Section key={`${item.uid}:${item.voucher.code}`} title={item.voucher.prizeName}>
      <Text>{item.voucher.code}</Text><Hint>{`${item.nickname}${item.voucher.validTo ? t` · 有效期至 ${item.voucher.validTo}` : ""}`}</Hint>
      <Button title={t("复制券码")} systemImage="doc.on.doc" action={() => { void Pasteboard.setString(item.voucher.code).catch(alertError) }} />
    </Section>)}
    <Section><Hint>{t("开学季活动已结束；这里只查询此前获得的第三方券码。")}</Hint></Section>
  </List>
}

function ModelsPage() {
  useLanguage()
  const [entries, setEntries] = useState<ModelEntry[]>(() => modelCatalogNeedsRefresh() ? [] : modelCatalog())
  const [hidden, setHidden] = useState<string[]>(hiddenModelIds)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  async function refresh() {
    if (busy) return
    setBusy(true); setError("")
    try { setEntries(await refreshModelCatalog()); setHidden(hiddenModelIds()) }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) }
    finally { setBusy(false) }
  }
  useEffect(() => { if (modelCatalogNeedsRefresh()) void refresh() }, [])
  function flip(id: string, visible: boolean) {
    setModelHidden(id, !visible)
    setHidden(hiddenModelIds())
  }
  const groups = [{ realm: "cn" as const, title: "Workbuddy" }, { realm: "global" as const, title: "Workbuddy AI" }]
  return <List navigationTitle={t("模型列表")} toolbar={{ topBarTrailing: <Button title={t("刷新")} systemImage="arrow.clockwise" disabled={busy} action={() => void refresh()} /> }}>
    {(busy || !!error) && <Section>{busy && <Busy text={t("正在从上游获取模型…")} />}{!!error && <Failure error={error} retry={() => void refresh()} />}</Section>}
    {groups.map(group => {
      const hasAccount = accounts().some(item => (item.site === "cn" ? "cn" : "global") === group.realm)
      const groupEntries = hasAccount ? entries.filter(item => item.realm === group.realm) : []
      const enabled = groupEntries.filter(item => !hidden.includes(`${group.realm}:${item.id}`)).length
      return <Section key={group.realm} title={t`${group.title}（已启用 ${enabled} / ${groupEntries.length}）`}>
        {!hasAccount && <Hint>{group.realm === "cn" ? t("添加国内账号后获取模型") : t("添加国际或旧国际账号后获取模型")}</Hint>}
        {hasAccount && !busy && !groupEntries.length && <Hint>{t("暂无模型，点右上角刷新重试。")}</Hint>}
        {groupEntries.map(entry => <Toggle key={`${entry.realm}:${entry.id}`} title={entry.id} value={!hidden.includes(`${entry.realm}:${entry.id}`)} onChanged={value => flip(`${entry.realm}:${entry.id}`, value)} />)}
      </Section>
    })}
    <Section><Hint>{t("开关只影响 /v1/models 展示，不代表账号一定有该模型的使用权限。")}</Hint></Section>
  </List>
}

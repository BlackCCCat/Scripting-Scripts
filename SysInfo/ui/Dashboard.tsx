import {
  Button,
  Divider,
  HStack,
  Image,
  LazyVGrid,
  Menu,
  NavigationStack,
  Picker,
  ProgressView,
  RoundedRectangle,
  ScrollView,
  Spacer,
  Text,
  VStack,
  useEffect,
  useMemo,
  useState,
} from "scripting"
import { Monitor, refreshIntervals, State } from "../monitor"
import { about, bytes, Card, thermal, uptime } from "./cards"
import { Trend } from "./Trend"
import {
  cardIndex,
  compactHeader,
  controlInputs,
  headerInputs,
  layoutInputs,
  sameInputs,
  tileInputs,
} from "./updates"

export function useSnapshot(monitor: Monitor, inputs?: (state: State) => unknown[]) {
  const [state, setState] = useState(monitor.state)
  useEffect(() => {
    if (!inputs) return monitor.subscribe(setState)
    let previous = inputs(state)
    return monitor.subscribe((next) => {
      const current = inputs(next)
      if (sameInputs(previous, current)) return
      previous = current
      setState(next)
    })
  }, [monitor, inputs])
  return state
}

export function Details({ monitor, id, close }: { monitor: Monitor; id: string; close: () => void }) {
  const state = useSnapshot(monitor)
  const [seconds, setSeconds] = useState(60)
  const card = id === "about" ? about(state) : cardIndex(state).get(id)
  if (!card) return <Text>设备已断开</Text>
  const hasTrend = !!card.chart && state.history.some((p) => p[card.chart!] != null)
  const details = card.rows()
  const breakdown = id === "cpu" ? details.filter(([key]) => ["用户", "系统", "空闲"].includes(key)) : []
  const rows = details.filter((row) => !breakdown.includes(row))
  return (
    <VStack alignment="leading" spacing={12} padding={18} frame={{ width: 400 }}>
      <HStack>
        <Image systemName={card.icon} foregroundStyle={card.color} font={18} />
        <Text font={17} fontWeight="semibold">
          {card.title}
          {id === "about" ? "" : "详情"}
        </Text>
        <Spacer />
        <Button buttonStyle="plain" action={close} accessibilityLabel="关闭详情">
          <Image
            systemName="xmark.circle.fill"
            font={19}
            foregroundStyle="secondaryLabel"
            frame={{ width: 24, height: 24 }}
          />
        </Button>
      </HStack>
      <HStack>
        <Text font={27} fontWeight="semibold" monospacedDigit lineLimit={1} minScaleFactor={0.6}>
          {card.value}
        </Text>
        <Spacer minLength={5} />
        {hasTrend ? (
          <Picker
            title="时间范围"
            labelsHidden
            pickerStyle="segmented"
            frame={{ width: 146 }}
            value={seconds}
            onChanged={setSeconds}
          >
            <Text tag={60}>1 分钟</Text>
            <Text tag={300}>5 分钟</Text>
          </Picker>
        ) : null}
      </HStack>
      {hasTrend ? (
        <VStack spacing={4}>
          <Trend card={card} history={state.history} seconds={seconds} large />
          <HStack font="caption" foregroundStyle="secondaryLabel">
            <Text>{seconds} 秒前</Text>
            <Spacer />
            {card.secondary ? (
              <Text foregroundStyle="systemBlue">{id === "net" ? "上传" : id === "io" ? "写入" : "GPU"}</Text>
            ) : null}
            <Spacer />
            <Text>{state.paused ? "已暂停" : "现在"}</Text>
          </HStack>
        </VStack>
      ) : null}
      {breakdown.length ? (
        <HStack spacing={10}>
          {breakdown.map(([label, value], i) => (
            <VStack key={label} alignment="leading" frame={{ maxWidth: "infinity" }} spacing={4}>
              <HStack spacing={5}>
                <Image
                  systemName="circle.fill"
                  font={8}
                  foregroundStyle={i === 0 ? "systemBlue" : i === 1 ? "systemCyan" : "systemGray"}
                />
                <Text foregroundStyle="secondaryLabel">{label}</Text>
              </HStack>
              <Text font={20} fontWeight="semibold" monospacedDigit>
                {value}
              </Text>
            </VStack>
          ))}
        </HStack>
      ) : null}
      <Divider />
      <ScrollView frame={{ height: Math.min(248, Math.max(66, rows.length * 32)) }}>
        <VStack spacing={0}>
          {rows.map(([label, value], index) => (
            <HStack key={index} spacing={12} frame={{ maxWidth: "infinity", minHeight: 32 }}>
              <Text foregroundStyle="secondaryLabel" font={13}>
                {label}
              </Text>
              <Spacer minLength={4} />
              <Text font={13} monospacedDigit multilineTextAlignment="trailing">
                {value}
              </Text>
            </HStack>
          ))}
        </VStack>
      </ScrollView>
      {state.blocked || card.value === "—" ? (
        <Text font="caption" foregroundStyle="secondaryLabel">
          {state.blocked
            ? "请检查脚本权限后重试"
            : state.history.length < 2
              ? "正在等待采样"
              : "系统未提供可用读数，请检查设备支持情况或脚本权限。"}
        </Text>
      ) : null}
    </VStack>
  )
}

export function renderVisual(card: Card, state: State) {
  if (card.id === "process" && state.processes?.cpu.length) {
    return (
      <HStack spacing={4}>
        {state.processes.cpu.slice(0, 5).map((row) => (
          <VStack key={row.pid} spacing={2} frame={{ maxWidth: "infinity" }}>
            <Text font={11} foregroundStyle={card.color} lineLimit={1} minScaleFactor={0.65}>
              {Math.round(row.cpu)}%
            </Text>
            <Text font={10} foregroundStyle="secondaryLabel" lineLimit={1}>
              {row.name}
            </Text>
          </VStack>
        ))}
      </HStack>
    )
  }
  if (card.chart) return <Trend history={state.history} card={card} />
  if (card.fraction != null)
    return (
      <ProgressView
        progressViewStyle="linear"
        value={Math.max(0, Math.min(1, card.fraction))}
        total={1}
        tint={card.color}
      />
    )
  if (card.id === "cores" && state.readings?.total) {
    return (
      <HStack spacing={3} alignment="bottom">
        {state.readings.cores.map((core, i) => (
          <RoundedRectangle
            key={i}
            cornerRadius={2}
            fill={core ? card.color : "systemFill"}
            frame={{ maxWidth: "infinity", height: Math.max(2, (core?.busy ?? 0) * 0.32) }}
          />
        ))}
      </HStack>
    )
  }
  return (
    <Image
      systemName={card.symbol ?? card.icon}
      font={26}
      foregroundStyle={card.color}
      opacity={0.7}
      frame={{ maxWidth: "infinity" }}
    />
  )
}

function TileBody({ monitor, id }: { monitor: Monitor; id: string }) {
  const inputs = useMemo(() => (snapshot: State) => tileInputs(snapshot, id), [id])
  const state = useSnapshot(monitor, inputs)
  const card = cardIndex(state).get(id)
  if (!card) return null
  return (
    <VStack alignment="leading" spacing={5}>
      <Text font={25} monospacedDigit fontWeight="semibold" lineLimit={1} minScaleFactor={0.65}>
        {card.value}
      </Text>
      <HStack frame={{ maxWidth: "infinity", height: 35 }} allowsHitTesting={false}>
        {renderVisual(card, state)}
      </HStack>
      <HStack font={12} foregroundStyle="secondaryLabel" spacing={4}>
        <Text lineLimit={1} minScaleFactor={0.8}>
          {card.left}
        </Text>
        <Spacer minLength={0} />
        <Text lineLimit={1} minScaleFactor={0.75}>
          {card.right}
        </Text>
      </HStack>
    </VStack>
  )
}

function Tile({ card, monitor }: { card: Card; monitor: Monitor }) {
  const [hover, setHover] = useState(false)
  const [open, setOpen] = useState(false)
  return (
    <Button
      buttonStyle="plain"
      action={() => setOpen(true)}
      onHover={setHover}
      popover={
        open
          ? {
              arrowEdge: card.id === "cpu" ? "leading" : undefined,
              isPresented: open,
              onChanged: setOpen,
              content: <Details id={card.id} monitor={monitor} close={() => setOpen(false)} />,
            }
          : undefined
      }
    >
      <VStack
        alignment="leading"
        spacing={5}
        padding={{ horizontal: 14, vertical: 11 }}
        frame={{ maxWidth: "infinity", height: 144 }}
        background={{ light: "#FFFFFF", dark: "#2C2C2E" }}
        clipShape={{ type: "rect", cornerRadius: 15 }}
        overlay={
          <RoundedRectangle
            cornerRadius={15}
            stroke={{
              shapeStyle: open || hover ? card.color : "separator",
              strokeStyle: { lineWidth: open ? 1.6 : 0.7 },
            }}
            opacity={open || hover ? 1 : 0.45}
          />
        }
        contentShape="rect"
      >
        <HStack spacing={7}>
          <Image systemName={card.icon} font={15} foregroundStyle={card.color} />
          <Text font={14} fontWeight="semibold">
            {card.title}
          </Text>
          <Spacer />
          <Image systemName="chevron.right" font={11} foregroundStyle="secondaryLabel" />
        </HStack>
        <TileBody monitor={monitor} id={card.id} />
      </VStack>
    </Button>
  )
}

export function Header({ monitor, onSelect }: { monitor: Monitor; onSelect?: () => void }) {
  const state = useSnapshot(monitor, headerInputs)
  const [open, setOpen] = useState(false)
  const d = state.device
  const info = state.inventory
  const warning = Object.keys(state.errors)
  const status = state.blocked ? "采集受限" : state.paused ? "已暂停" : !state.sample ? "读取中" : "实时更新"
  const compact = onSelect != null || compactHeader()
  const imageSize = onSelect ? 42 : 78
  return (
    <Button
      buttonStyle="plain"
      action={onSelect ?? (() => setOpen(true))}
      popover={
        open
          ? {
              isPresented: open,
              onChanged: setOpen,
              content: <Details monitor={monitor} id="about" close={() => setOpen(false)} />,
            }
          : undefined
      }
    >
      <HStack spacing={onSelect ? 8 : 12} contentShape="rect">
        {state.icon ? (
          <Image image={state.icon} resizable frame={{ width: imageSize, height: imageSize }} />
        ) : (
          <Image
            systemName="desktopcomputer"
            foregroundStyle="secondaryLabel"
            font={onSelect ? 24 : 36}
            frame={{ width: onSelect ? imageSize : 70, height: imageSize }}
          />
        )}
        <VStack alignment="leading" spacing={5}>
          <HStack spacing={10}>
            <Text font={onSelect ? 16 : 23} fontWeight="bold" lineLimit={1} minScaleFactor={0.75}>
              {info?.model ?? d.model}
            </Text>
            <HStack spacing={6}>
              <Image
                systemName="circle.fill"
                font={8}
                foregroundStyle={
                  warning.length
                    ? "systemOrange"
                    : state.paused || !state.sample
                      ? "systemGray"
                      : "systemGreen"
                }
              />
              <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>
                {status}
              </Text>
            </HStack>
          </HStack>
          <Text foregroundStyle="secondaryLabel" font={onSelect ? 11 : 14}>
            {[info?.chip, bytes(d.ram), "macOS " + d.os].filter(Boolean).join("  ·  ")}
          </Text>
        </VStack>
        <Spacer minLength={0} />
        {!compact ? (
          <VStack alignment="trailing" spacing={6} foregroundStyle="secondaryLabel">
            <HStack>
              <Image systemName="clock" />
              <Text>已运行 {uptime(state)}</Text>
            </HStack>
            <HStack>
              <Image
                systemName="thermometer.medium"
                foregroundStyle={d.thermal === "nominal" ? "systemGreen" : "systemOrange"}
              />
              <Text>热状态{thermal[d.thermal]}</Text>
            </HStack>
          </VStack>
        ) : null}
      </HStack>
    </Button>
  )
}

export function SamplingWarning({ monitor, state }: { monitor: Monitor; state: State }) {
  const warning = Object.keys(state.errors)
  if (!warning.length) return null
  return (
    <HStack>
      <Image systemName="exclamationmark.triangle" foregroundStyle="systemOrange" />
      <Text font="caption">
        {state.blocked ? state.errors["采集"] : warning.join("、") + " 暂不可用，点按设备查看原因"}
      </Text>
      <Spacer />
      <Button title="重试" action={() => monitor.retry()} />
    </HStack>
  )
}

export function Dashboard({ monitor, homeTab = false }: { monitor: Monitor; homeTab?: boolean }) {
  const state = useSnapshot(monitor, layoutInputs)
  useEffect(() => {
    monitor.start()
    return () => monitor.stop()
  }, [monitor])
  return (
    <NavigationStack
      background={homeTab ? "systemBackground" : { light: "#F1F3F7", dark: "systemGroupedBackground" }}
    >
      <ScrollView navigationTitle="SysInfo" toolbar={{ topBarTrailing: <Controls monitor={monitor} /> }}>
        <VStack spacing={11} padding={{ horizontal: 18, top: 4, bottom: 18 }}>
          <Header monitor={monitor} />
          <SamplingWarning monitor={monitor} state={state} />
          <LazyVGrid columns={[{ size: { type: "adaptive", min: 208 }, spacing: 12 }]} spacing={12}>
            {Array.from(cardIndex(state).values()).map((card) => (
              <Tile key={card.id} card={card} monitor={monitor} />
            ))}
          </LazyVGrid>
        </VStack>
      </ScrollView>
    </NavigationStack>
  )
}

export function Controls({ monitor }: { monitor: Monitor }) {
  const state = useSnapshot(monitor, controlInputs)
  return (
    <HStack spacing={12}>
      <Button
        title={state.paused ? "继续" : "暂停"}
        systemImage={state.paused ? "play.fill" : "pause.fill"}
        accessibilityLabel={state.paused ? "继续" : "暂停"}
        labelStyle="iconOnly"
        action={() => monitor.configure(monitor.state.seconds, !monitor.state.paused)}
      />
      <Menu label={<Image systemName="slider.horizontal.3" />} accessibilityLabel="刷新设置">
        {/* macOS can hide menu images, so include the selection in the title. */}
        {refreshIntervals.map((n) => (
          <Button
            key={n}
            title={"每 " + n + " 秒刷新" + (n === state.seconds ? "  ✓" : "")}
            action={() => monitor.configure(n, monitor.state.paused)}
          />
        ))}
        <Divider />
        <Button title="重新读取全部信息" systemImage="arrow.clockwise" action={() => monitor.retry()} />
      </Menu>
    </HStack>
  )
}

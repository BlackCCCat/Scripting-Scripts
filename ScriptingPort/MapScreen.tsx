import {
  AppEvents, Button, GeometryReader, HStack, Image, LiveActivity, Map, MapReader, Marker, Menu, Navigation, Picker, ProgressView, Script, ScrollView,
  Section, Spacer, Text, TextField, VStack, ZStack, useEffect, useObservable,
  useRef, useState, type MapSelectionValue, type MapStyleSpec,
} from "scripting"
import { errorMessage } from "./errors"
import { ConnectionView } from "./ConnectionView"
import { endActivitiesFor, lastActivityRestore, restoreFromActivity, syncActivity } from "./activityState"
import { ConnectionIcon, SlideControl, type PendingSlide } from "./CardControls"
import { markLocationRestored, updateCurrentLocation } from "./currentLocation"
import { GlassLoading, HUDButton, glassSurface, hasGlass, rounded } from "./glass"
import { ManualPlaceView, PlaceLabel, PlacesLibrary } from "./PlaceViews"
import { addRecent, formatPoint, fromGPS, importPoint, loadFavorites, parsePoint, pointTitle, samePoint, sharingURL, storeFavorites } from "./locations"
import { createMapPicks } from "./mapPicks"
import { locationIcon, poiIcon, matchingPlaceIcon } from "./mapIcons"
import { trackHeight } from "./slideGesture"
import {
  type Config, type Device as TeleportDevice, type Mode, type Point, type Session, type TeleportConnection,
  configError, currentPhone, deviceArgs, favorites, findSession, loadConfig, modes, openTeleport,
  readSessions, readStatus, rememberPhone, sameDeviceID, saveConfig, savedModes, setArgs, targetDevice,
} from "./teleport"

const layers = [
  { id: "standard", name: "标准地图", icon: "map" },
  { id: "imagery", name: "卫星影像", icon: "globe.americas" },
  { id: "hybrid", name: "混合地图", icon: "square.2.layers.3d" },
] as const
type Layer = typeof layers[number]["id"]
type Command = "connect" | "status" | "set" | "clear"
const mapInset = 16
const cardInset = 10
const cardMaxWidth = 460

function cameraAt(point: Point) {
  return MapCameraPosition.region({
    center: { latitude: point.latitude, longitude: point.longitude },
    span: { latitudeDelta: 0.014, longitudeDelta: 0.014 },
  })
}

function afterRender(action: () => void) {
  const timer = setTimeout(action, 0)
  return () => clearTimeout(timer)
}

export function MapScreen({ shared }: { shared?: Point }) {
  const dismiss = Navigation.useDismiss()
  const camera = useObservable<MapCameraPosition>(() => shared ? cameraAt(shared) : MapCameraPosition.automatic())
  const mapSelection = useObservable<MapSelectionValue | null>(null)
  const [config, setConfig] = useState(loadConfig)
  const [point, setPoint] = useState<Point | undefined>(shared)
  const [resolvingIcon, setResolvingIcon] = useState(false)
  const [active, setActive] = useState<Point | undefined>(undefined)
  const [localFavorites, setLocalFavorites] = useState(loadFavorites)
  const [layer, setLayer] = useState<Layer>(() => {
    const saved = Storage.get<Layer>("scriptingPort.map.layer")
    return layers.some(item => item.id === saved) ? saved! : "standard"
  })
  const [info, setInfo] = useState("")
  const [error, setError] = useState("")
  const [loading, setLoading] = useState("")
  const [working, setWorking] = useState(false)
  const [slidePending, setSlidePending] = useState<PendingSlide | undefined>(undefined)
  const [locating, setLocating] = useState(false)
  const [restoreToken, setRestoreToken] = useState(() => {
    const requested = Script.queryParameters.restoreSimulation
    return typeof requested === "string" ? requested : ""
  })
  const [query, setQuery] = useState("")
  const [searchResults, setSearchResults] = useState<Point[]>([])
  const [searching, setSearching] = useState(false)
  const [searchKey, setSearchKey] = useState(0)
  const running = useRef(false)
  const macClient = useRef<{ config: Config; pending: Promise<TeleportConnection> } | null>(null)
  const resolvedDevice = useRef<{ client: TeleportConnection; device: TeleportDevice; until: number } | null>(null)
  const locatingNow = useRef(false)
  const locateAfterPending = useRef(false)
  const userSelected = useRef(!!shared)
  const activeDeviceID = useRef("")
  const observedActivityRestore = useRef(Date.now())
  const selectionID = useRef(0)
  const [mapPicks] = useState(() => createMapPicks((next, isFeature) => {
    if (!isFeature && mapSelection.value?.type === "feature") return
    choose(next, false, "map")
  }))
  const searchID = useRef(0)
  const [keyboardVisible, setKeyboardVisible] = useState(() => typeof Keyboard !== "undefined" && Keyboard.visible)
  const configured = !configError(config)
  const connections = savedModes(config)
  const connectionText = info || (configured ? modes[config.mode] : "尚未连接 Mac")
  const glass = hasGlass()
  const starred = point ? localFavorites.find(item => samePoint(item, point)) : undefined
  const differentPoint = !!(active && point && !samePoint(active, point))

  useEffect(() => {
    if (typeof Keyboard === "undefined") return
    let cancel: (() => void) | undefined
    const onVisibilityChange = (visible: boolean) => {
      cancel?.()
      cancel = afterRender(() => setKeyboardVisible(visible))
    }
    Keyboard.addVisibilityListener(onVisibilityChange)
    return () => {
      cancel?.()
      Keyboard.removeVisibilityListener(onVisibilityChange)
    }
  }, [])

  function choose(next: Point, recenter = true, lookup: boolean | "map" = true, automatic = false) {
    if (!automatic) userSelected.current = true
    mapPicks.cancel()
    const selection = ++selectionID.current
    const needsIcon = lookup === "map" && !next.icon
    setResolvingIcon(needsIcon)
    setPoint(next)
    if (recenter) {
      if (mapSelection.value !== null) mapSelection.setValue(null)
      camera.setValue(cameraAt(next))
    }
    if (!lookup || (next.address && !needsIcon)) return
    const ref = next.gps ?? next
    const current = () => selection === selectionID.current
    void (async () => {
      const places = await Location.reverseGeocode({ latitude: ref.latitude, longitude: ref.longitude }).catch(() => null)
      if (!current()) return
      const place = places?.[0]
      const parts = [place?.locality, place?.subLocality, place?.thoroughfare, place?.subThoroughfare].filter(Boolean)
      const address = next.address || [...new Set(parts)].join(" ") || place?.name
      const details = { ...next, name: next.name || place?.name, address }
      if (address || details.name) setPoint(details)
      if (!needsIcon) return
      const names = next.name ? [next.name] : [...(place?.areasOfInterest ?? []), place?.name]
      const match = await matchingPlaceIcon(next, names, current)
      if (current() && match) setPoint({ ...details, ...match })
    })().catch(() => {}).finally(() => {
      if (needsIcon && current()) setResolvingIcon(false)
    })
  }

  function invalidateMapPick() {
    mapPicks.cancel()
    selectionID.current++
    setResolvingIcon(false)
  }

  function receiveMapPick(next: Point, isFeature: boolean) {
    // A duplicate tap callback must not cancel metadata for a native feature.
    if (isFeature || mapSelection.value?.type !== "feature") {
      userSelected.current = true
      selectionID.current++
    }
    mapPicks.receive(next, isFeature)
  }

  function pickFeature(selection: Extract<MapSelectionValue, { type: "feature" }>) {
    receiveMapPick({
      ...selection.coordinate,
      name: selection.title ?? undefined,
      icon: poiIcon(selection.pointOfInterestCategory) ??
        (selection.kind === "physicalFeature" ? "mountain.2.fill" : selection.kind === "territory" ? "map.fill" : undefined),
    }, true)
  }

  useEffect(() => {
    const onSelection = (selection: MapSelectionValue | null) => {
      if (selection?.type === "feature") pickFeature(selection)
    }
    mapSelection.subscribe(onSelection)
    return () => {
      mapPicks.cancel()
      selectionID.current++
      mapSelection.unsubscribe(onSelection)
    }
  }, [mapSelection])

  function resetConnectionState(next: Config) {
    setConfig(next)
    resolvedDevice.current = null
    setActive(undefined)
    activeDeviceID.current = ""
    setInfo("")
    setError("")
  }

  async function settings() {
    const next = await Navigation.present<Config | undefined>(<ConnectionView initial={config} />)
    if (next) resetConnectionState(next)
  }

  function changeConnection(mode: Mode) {
    if (mode === config.mode || running.current) return
    const next = { ...config, mode }
    try {
      saveConfig(next, "")
      resetConnectionState(next)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function closeMac() {
    const existing = macClient.current
    macClient.current = null
    resolvedDevice.current = null
    if (existing) await existing.pending.then(client => client.close()).catch(() => {})
  }

  async function connectedMac(): Promise<TeleportConnection> {
    let existing = macClient.current
    if (existing?.config === config) {
      const client = await existing.pending
      if (client.connected) return client
    }

    existing = macClient.current
    const pending = (async () => {
      if (existing) await existing.pending.then(client => client.close()).catch(() => {})
      return openTeleport(config)
    })()
    const entry = { config, pending }
    macClient.current = entry
    try {
      return await pending
    } catch (cause) {
      if (macClient.current === entry) macClient.current = null
      throw cause
    }
  }

  async function perform(label: string, action: () => Promise<void>) {
    if (running.current) return
    running.current = true
    setWorking(true)
    setLoading(label)
    setError("")
    try {
      await action()
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      running.current = false
      setWorking(false)
      setLoading("")
    }
  }

  function showSession(session: Session | undefined, name: string, adoptPosition: boolean): Point | undefined {
    const display = session && session.latitude === session.sim_latitude && session.longitude === session.sim_longitude
      ? fromGPS(session.latitude, session.longitude, session.name)
      : session
    setActive(display)
    activeDeviceID.current = session?.udid ?? ""
    setInfo(name + (session ? " · 正在模拟" : " · 已就绪"))
    if (adoptPosition && display && !userSelected.current) choose(display, true, false, true)
    return display
  }

  function operate(command: Command, quiet = false) {
    if (running.current) return
    const label = { connect: "正在检测设备连接", status: "正在读取模拟会话", set: "正在设定模拟位置", clear: "正在恢复定位" }
    const changingLocation = command === "set" || command === "clear"
    if (quiet) setInfo("正在检查连接")
    return perform(quiet || changingLocation ? "" : label[command], async () => {
      if (changingLocation) {
        setSlidePending({
          title: command === "set" && active ? "正在更新位置" : label[command],
          targetActive: command === "set",
        })
      }
      try {
        const client = await connectedMac()
        const run = client.run
        const self = currentPhone()
        const sessions = command === "status" ? await readSessions(run) : []
        const known = findSession(sessions, config.deviceId || self?.savedID)
        if (known) showSession(known, known.device_name || "本机 iPhone", quiet)
        const cached = resolvedDevice.current
        let device: TeleportDevice
        try {
          device = changingLocation && cached?.client === client && cached.until > Date.now()
            ? cached.device : await targetDevice(run, config, self)
        } catch (cause) {
          if (command === "status" && known) return
          throw cause
        }
        resolvedDevice.current = { client, device, until: Date.now() + 15_000 }
        const args = deviceArgs(config, device)
        const confirmed = command !== "status" || !device.endpoint
        switch (command) {
          case "connect":
            await run(["connect", "--json", ...args])
            setInfo(device.name + " · 已连接")
            break
          case "status": {
            const session = findSession(sessions, device.id)
            const display = showSession(session, device.name, quiet && session !== known)
            if (session && display) await syncActivity(config, device, session, display).catch(console.warn)
            if (!session) await endActivitiesFor(device, sessions.length === 0).catch(console.warn)
            break
          }
          case "set":
            if (!point) throw new Error("请先在地图上选择位置。")
            await run(setArgs(config, device, point))
            setActive(point)
            activeDeviceID.current = device.id
            addRecent(point)
            setInfo(device.name + " · 已发送模拟位置")
            try {
              const session = await readStatus(run, device)
              if (session) await syncActivity(config, device, session, point)
            } catch (cause) {
              console.warn("无法更新实时活动", cause)
            }
            break
          case "clear": {
            const requestedAt = Date.now()
            await run(["clear", ...args])
            invalidateMapPick()
            markLocationRestored(active, requestedAt)
            setActive(undefined)
            activeDeviceID.current = ""
            setInfo(device.name + " · 已发送恢复请求")
            void locate(true, true)
            await endActivitiesFor(device)
            break
          }
        }
        if (confirmed) rememberPhone(config, self, device)
      } catch (cause) {
        resolvedDevice.current = null
        if (quiet) setInfo("连接待检查")
        throw cause
      } finally {
        if (changingLocation) setSlidePending(undefined)
      }
    })
  }

  useEffect(() => {
    if (configured && !restoreToken) return afterRender(() => { void operate("status", true) })
  }, [config])

  useEffect(() => () => {
    void closeMac()
  }, [])

  const recheckActivityRestore = useRef(() => {})
  recheckActivityRestore.current = () => {
    const restored = lastActivityRestore()
    if (restored && restored.time > observedActivityRestore.current && !running.current &&
      sameDeviceID(restored.deviceID, activeDeviceID.current)) {
      observedActivityRestore.current = restored.time
      invalidateMapPick()
      void locate(true, true)
      void operate("status", true)
    }
  }
  useEffect(() => {
    if (Device.isMac) return
    let cancelCheck: (() => void) | undefined
    const onActivityChange = () => {
      cancelCheck?.()
      cancelCheck = afterRender(() => recheckActivityRestore.current())
    }
    const onForeground = (phase: string) => { if (phase === "active") onActivityChange() }
    AppEvents.scenePhase.addListener(onForeground)
    LiveActivity.addActivityUpdateListener(onActivityChange)
    return () => {
      cancelCheck?.()
      AppEvents.scenePhase.removeListener(onForeground)
      LiveActivity.removeActivityUpdateListener(onActivityChange)
    }
  }, [])
  useEffect(() => {
    if (!working) return afterRender(() => recheckActivityRestore.current())
  }, [working])

  useEffect(() => {
    const cancelLocation = !shared && !restoreToken ? afterRender(() => { void locate(false, true) }) : undefined
    let cancelResume: (() => void) | undefined
    const unsubscribe = Script.onResume(event => {
      const value = event.queryParameters?.restoreSimulation
      if (typeof value === "string" && value) {
        cancelResume?.()
        cancelResume = afterRender(() => setRestoreToken(value))
      }
    })
    return () => {
      cancelLocation?.()
      cancelResume?.()
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (!restoreToken || working) return
    return afterRender(() => {
      if (running.current) return
      setRestoreToken("")
      void perform("正在恢复定位", async () => {
        await closeMac()
        const restored = await restoreFromActivity(restoreToken)
        invalidateMapPick()
        if (!activeDeviceID.current || sameDeviceID(restored.id, activeDeviceID.current)) {
          setActive(undefined)
          activeDeviceID.current = ""
        }
        setInfo(restored.name + " · 已发送恢复请求")
        void locate(true, true)
      })
    })
  }, [restoreToken, working])

  async function search() {
    const text = query.trim()
    if (!text) return
    const id = ++searchID.current
    setSearching(true)
    setSearchResults([])
    setError("")
    try {
      const parsed = parsePoint(text)
      const results = parsed ? [parsed] : /^https?:\/\//i.test(text)
        ? [await importPoint(text)]
        : (await MapSearch.locate({ query: text, region: camera.value.region ?? undefined })).map(item => ({
          latitude: item.coordinate.latitude, longitude: item.coordinate.longitude,
          name: item.name ?? undefined, address: item.formattedAddress ?? undefined, icon: poiIcon(item.pointOfInterestCategory),
        }))
      if (id !== searchID.current) return
      setSearchResults(results.slice(0, 8))
      if (!results.length) setError("没有找到匹配的地点。")
    } catch (cause) {
      if (id === searchID.current) setError(errorMessage(cause))
    } finally {
      if (id === searchID.current) setSearching(false)
    }
  }

  function updateQuery(value: string) {
    searchID.current++
    setSearching(false)
    setQuery(value)
    setSearchResults([])
  }

  function closeSearch() {
    updateQuery("")
    setSearchKey(key => key + 1)
  }

  async function locate(afterRestore = false, automatic = false) {
    if (!automatic) userSelected.current = true
    if (locatingNow.current) {
      if (afterRestore) locateAfterPending.current = true
      return
    }
    locatingNow.current = true
    setLocating(true)
    let selected = selectionID.current
    try {
      await updateCurrentLocation((next, recenter) => {
        if (selected !== selectionID.current) return
        choose({ ...next, icon: "location.fill" }, recenter, true, automatic)
        selected = selectionID.current
        setLocating(false)
      }, afterRestore)
    } catch (cause) {
      if (selected === selectionID.current) setError(errorMessage(cause))
    } finally {
      locatingNow.current = false
      setLocating(false)
      if (locateAfterPending.current) {
        locateAfterPending.current = false
        void locate(true, true)
      }
    }
  }

  async function showManual() {
    const result = await Navigation.present<Point | undefined>(<ManualPlaceView selected={point} />)
    if (result) choose(result)
  }

  async function showLibrary() {
    const place = await Navigation.present<Point | undefined>(
      <PlacesLibrary onFavoritesChanged={setLocalFavorites} macFavorites={configured ? async () => favorites((await connectedMac()).run) : undefined} />,
    )
    if (place) choose(place)
  }

  function toggleFavorite() {
    if (!point) return
    try {
      const next = starred ? localFavorites.filter(item => item.id !== starred.id)
        : [{ ...point, id: UUID.string() }, ...localFavorites]
      storeFavorites(next)
      setLocalFavorites(next)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  function mapAction(action: () => Promise<unknown>) {
    void action().catch(cause => setError(errorMessage(cause)))
  }

  const mapStyle: MapStyleSpec = { style: layer }
  const title = point ? pointTitle(point) : "轻点地图选点"
  const selectedIcon = locationIcon(point)
  const feature = mapSelection.value
  const nativeHighlight = point && feature?.type === "feature" && samePoint(point, feature.coordinate)
  const selectedTint = active && point && samePoint(active, point) ? "systemGreen" : "systemRed"
  return <GeometryReader>{geometry => {
    const width = geometry.size.width
    const cardWidth = Math.min(cardMaxWidth, width - mapInset * 2)
    const slideWidth = Math.max(trackHeight, Math.floor(cardWidth - cardInset * 2))
    const connectionPickerStyle = connections.length === 3 && width < 400 ? "menu" : "segmented"
    return <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }} interactiveDismissDisabled={working}>
      <MapReader ignoresSafeArea={{ regions: "container", edges: "all" }}>
        {proxy => (
          <Map cameraPosition={camera} selection={mapSelection} mapStyle={mapStyle}
            featureSelectionAccessory={null}
            frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
            onTapGesture={{ coordinateSpace: "local", perform: location => {
              const coordinate = proxy.convertPoint(location, "local")
              if (coordinate) receiveMapPick(coordinate, false)
            } }}>
            {active && (!point || !samePoint(active, point)) ? <Marker title="模拟位置" coordinate={active}
              systemImage={locationIcon(active)} tint="systemGreen" /> : null}
            {point && !nativeHighlight && !resolvingIcon ? <Marker title={title} coordinate={point}
              systemImage={selectedIcon} tint={selectedTint} /> : null}
          </Map>
        )}
      </MapReader>

      <VStack spacing={10} padding={{ top: 8, horizontal: mapInset, bottom: 10 }}
        frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack spacing={8}>
          <HUDButton title="关闭" icon="xmark" tint="systemRed" disabled={working} action={() => dismiss()} />
          <HStack spacing={8} padding={{ horizontal: 12, vertical: 8 }} frame={{ minHeight: 44, maxWidth: "infinity" }}
            {...glassSurface("capsule")}>
            <Image systemName="magnifyingglass" foregroundStyle="systemBlue" />
            <TextField key={searchKey} title="" prompt="搜索地点或地图链接" accessibilityLabel="搜索地点"
              value={query} onChanged={updateQuery} onSubmit={() => void search()} submitLabel="search" autocorrectionDisabled textInputAutocapitalization="never" />
            {searching ? <ProgressView controlSize="small" /> : query.trim() ?
              <Button title="" systemImage="xmark.circle.fill" accessibilityLabel="清除搜索" buttonStyle="plain" action={closeSearch} /> : null}
          </HStack>
          <Menu label={<ZStack frame={{ width: 44, height: 44 }} {...glassSurface("circle")}>
            <Image systemName="gearshape" font="callout" foregroundStyle="label" />
          </ZStack>} accessibilityLabel="连接设置" disabled={working}>
            <Button title="连接设置" systemImage="gearshape" action={() => void settings()} />
            <Button title="检测连接" systemImage="network" disabled={!configured} action={() => void operate("connect")} />
            <Button title="读取会话" systemImage="arrow.clockwise" disabled={!configured} action={() => void operate("status")} />
            {configured && differentPoint ? <Button title="更新模拟位置" systemImage="location.fill"
              action={() => void operate("set")} /> : null}
            {configured ? <Button title={active ? "恢复定位" : "尝试恢复定位"} systemImage="location.slash"
              action={() => void operate("clear")} /> : null}
          </Menu>
        </HStack>

        {searchResults.length ? <ScrollView frame={{ maxHeight: 224 }} {...glassSurface(rounded(20))}>
          <VStack spacing={2} padding={8}>
            {searchResults.map((result, i) => (
              <Button key={i} buttonStyle="plain" action={() => { closeSearch(); choose(result) }}>
                <HStack padding={{ horizontal: 8, vertical: 6 }} frame={{ maxWidth: "infinity", alignment: "leading" }}>
                  <PlaceLabel point={result} icon="mappin.circle" />
                </HStack>
              </Button>
            ))}
          </VStack>
        </ScrollView> : null}

        <Spacer minLength={0} />

        {!keyboardVisible ? (
          <HStack>
            <Spacer />
            <VStack spacing={10}>
              <HUDButton title="地点收藏" icon="bookmark.fill" tint="systemBlue" action={() => void showLibrary()} />
              <Menu label={<ZStack frame={{ width: 44, height: 44 }} {...glassSurface("circle")}>
                <Image systemName="map.fill" font="callout" foregroundStyle="label" />
              </ZStack>} accessibilityLabel="地图图层和选点">
                <Section header={<Text>地图图层</Text>}>
                  {layers.map(item => <Button key={item.id} title={item.name} systemImage={item.id === layer ? "checkmark" : item.icon}
                    action={() => { setLayer(item.id); Storage.set("scriptingPort.map.layer", item.id) }} />)}
                </Section>
                <Section header={<Text>选点</Text>}>
                  <Button title="坐标与链接导入" systemImage="number" action={() => void showManual()} />
                  {active ? <Button title="定位到模拟点" systemImage="scope" action={() => choose(active, true, false)} /> : null}
                </Section>
              </Menu>
              <HUDButton title="定位到当前位置" icon="location.fill" tint="systemBlue" loading={locating}
                action={() => void locate()} />
            </VStack>
          </HStack>
        ) : error ? <Button title="查看搜索错误" systemImage="exclamationmark.circle" buttonStyle="bordered"
          action={() => void Dialog.alert({ title: "搜索地点", message: error })} /> : null}

        <VStack alignment="leading" spacing={8} padding={{ horizontal: cardInset, vertical: 12 }}
          layoutPriority={1}
          fixedSize={{ horizontal: false, vertical: true }}
          frame={{ maxWidth: cardMaxWidth }} {...glassSurface(rounded(24))}>
          {!keyboardVisible ? <HStack spacing={7}>
            <ZStack frame={{ width: 34, height: 34 }} background={{ style: "rgba(10,132,255,0.15)", shape: rounded(10) }}>
              {resolvingIcon && !point?.icon ? <ProgressView controlSize="small" /> :
                <Image key={selectedIcon} systemName={selectedIcon} foregroundStyle="systemBlue" font="subheadline" />}
            </ZStack>
            <VStack alignment="leading" spacing={2}>
              <Text font="subheadline" fontWeight="semibold" lineLimit={1}>{title}</Text>
              <HStack spacing={4}>
                {configured ? <ConnectionIcon mode={config.mode} /> : null}
                <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>
                  {point && (point.name || point.address) ? (point.address !== title && point.address) || formatPoint(point) : connectionText}
                </Text>
              </HStack>
            </VStack>
            <Spacer minLength={0} />
            {!configured ? <Button title="连接 Mac" systemImage="network"
              buttonStyle={glass ? "glass" : "bordered"} action={() => void settings()} /> : null}
            {point && configured ? <>
              <Button title="" systemImage={starred ? "star.fill" : "star"} accessibilityLabel={starred ? "取消收藏" : "收藏地点"}
                buttonStyle="borderless" foregroundStyle={starred ? "systemOrange" : "systemBlue"}
                frame={{ minWidth: 32, minHeight: 44 }} action={toggleFavorite} />
              <Menu title="" systemImage="square.and.arrow.up" accessibilityLabel="分享或复制地点">
                <Button title="分享地图位置" systemImage="square.and.arrow.up" action={() => mapAction(() => ShareSheet.present([sharingURL(point)]))} />
                <Button title="复制经纬度" systemImage="doc.on.doc" action={() => mapAction(() => Pasteboard.setString(formatPoint(point)))} />
              </Menu>
            </> : null}
            {error ? <Button title="" systemImage="exclamationmark.circle" foregroundStyle="systemRed" accessibilityLabel="查看错误"
              frame={{ minWidth: 32, minHeight: 44 }} action={() => void Dialog.alert({ title: "ScriptingPort", message: error })} /> : null}
          </HStack> : null}

          {!keyboardVisible && connections.length > 1 ? (
            <Picker pickerStyle={connectionPickerStyle} title="" accessibilityLabel="连接方式" value={config.mode} disabled={working}
              onChanged={(value: string) => {
                const selected = connections.find(mode => mode === value)
                if (selected) changeConnection(selected)
              }}>
              {connections.map(mode => <Text key={mode} tag={mode}>{modes[mode]}</Text>)}
            </Picker>
          ) : null}

          <SlideControl width={slideWidth} active={!!active} refresh={differentPoint} pending={slidePending}
            disabled={!configured || working || !point && !active}
            disabledTitle={!configured ? "请先连接 Mac" : working ? "正在检查会话" : "请先选点"}
            action={command => operate(command === "restore" ? "clear" : "set")} />
        </VStack>
      </VStack>

      {loading ? <GlassLoading title={loading} /> : null}
    </ZStack>
  }}</GeometryReader>
}

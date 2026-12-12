import { Button, Form, Image, List, Navigation, NavigationStack, Picker, ProgressView, Section, Text, TextField,
  VStack, HStack, useRef, useState } from "scripting"
import { errorMessage } from "./errors"
import { GlassLoading } from "./glass"
import { formatPoint, fromGPS, importPoint, loadFavorites, loadRecents, pointTitle, storeFavorites, type Favorite } from "./locations"
import { isCoordinate, type Point } from "./teleport"

export function ManualPlaceView({ selected }: { selected?: Point }) {
  const dismiss = Navigation.useDismiss()
  const [lat, setLat] = useState(selected ? String(selected.latitude.toFixed(6)) : "")
  const [lon, setLon] = useState(selected ? String(selected.longitude.toFixed(6)) : "")
  const [datum, setDatum] = useState("map")
  const [shared, setShared] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const running = useRef(false)

  function choose() {
    const point = { latitude: Number(lat), longitude: Number(lon) }
    if (!lat.trim() || !lon.trim() || !isCoordinate(point)) {
      setError("纬度范围为 −90 至 90，经度范围为 −180 至 180。")
      return
    }
    dismiss(datum === "gps" ? fromGPS(point.latitude, point.longitude) : point)
  }

  async function openImport(clipboard: boolean) {
    if (running.current) return
    running.current = true
    setError("")
    setBusy(true)
    try {
      const raw = clipboard ? (await Pasteboard.getURL() || await Pasteboard.getString() || "") : shared
      dismiss(await importPoint(raw))
    } catch (cause) {
      setError(errorMessage(cause))
    } finally {
      running.current = false
      setBusy(false)
    }
  }

  return (
    <NavigationStack>
      <Form navigationTitle="坐标与导入" navigationBarTitleDisplayMode="inline"
        interactiveDismissDisabled={busy} disabled={busy}
        overlay={busy ? <GlassLoading title="正在解析地点" /> : undefined}
        toolbar={{ cancellationAction: <Button title="取消" action={() => dismiss()} /> }}>
        <Section header={<Text>输入经纬度</Text>}>
          <TextField title="纬度" prompt="纬度" accessibilityLabel="纬度" value={lat} onChanged={setLat} keyboardType="numbersAndPunctuation" />
          <TextField title="经度" prompt="经度" accessibilityLabel="经度" value={lon} onChanged={setLon} keyboardType="numbersAndPunctuation" />
          <Picker title="坐标系" value={datum} onChanged={(value: string) => setDatum(value)}>
            <Text tag="map">地图坐标</Text>
            <Text tag="gps">WGS‑84</Text>
          </Picker>
          <Button title="在地图上选择" systemImage="mappin.and.ellipse" action={choose} />
        </Section>
        <Section header={<Text>导入地图位置</Text>}>
          <TextField title="" prompt="地图链接或经纬度" accessibilityLabel="地图链接或经纬度"
            value={shared} onChanged={setShared} autocorrectionDisabled textInputAutocapitalization="never" />
          <Button title="解析输入内容" systemImage="link" disabled={!shared.trim()} action={() => void openImport(false)} />
          <Button title="从剪贴板导入" systemImage="doc.on.clipboard" action={() => void openImport(true)} />
        </Section>
        {error ? <Text foregroundStyle="systemRed" font="footnote">{error}</Text> : null}
      </Form>
    </NavigationStack>
  )
}

export function PlacesLibrary({ onFavoritesChanged, macFavorites }: {
  onFavoritesChanged: (favorites: Favorite[]) => void
  macFavorites?: () => Promise<Point[]>
}) {
  const dismiss = Navigation.useDismiss()
  const [local, setLocal] = useState(loadFavorites)
  const [recents] = useState(loadRecents)
  const [remote, setRemote] = useState<Point[] | undefined>(undefined)
  const [error, setError] = useState("")
  const [macError, setMacError] = useState("")
  const [busy, setBusy] = useState(!!macFavorites)
  const running = useRef(false)
  const visible = useRef(false)

  function update(points: Favorite[]) {
    try {
      storeFavorites(points)
      setLocal(points)
      onFavoritesChanged(points)
    } catch (cause) {
      setError(errorMessage(cause))
    }
  }

  async function rename(point: Favorite) {
    const name = await Dialog.prompt({ title: "重命名收藏", defaultValue: point.name || "" })
    if (name?.trim()) update(local.map(item => item.id === point.id ? { ...item, name: name.trim() } : item))
  }

  async function readMac() {
    if (!macFavorites || running.current) return
    running.current = true
    setBusy(true)
    setMacError("")
    try {
      const points = await macFavorites()
      if (visible.current) setRemote(points)
    } catch (cause) {
      if (visible.current) setMacError(errorMessage(cause))
    } finally {
      running.current = false
      if (visible.current) setBusy(false)
    }
  }

  return (
    <NavigationStack>
      <List navigationTitle="地点收藏" navigationBarTitleDisplayMode="inline"
        onAppear={() => { visible.current = true; void readMac() }}
        onDisappear={() => { visible.current = false }}
        toolbar={{ cancellationAction: <Button title="关闭" action={() => dismiss()} /> }}>
        <Section header={<Text>本机收藏</Text>}>
          {local.length === 0 ? <Text foregroundStyle="secondaryLabel">点地图卡片上的星标收藏地点。</Text> : null}
          {local.map(place => (
            <Button key={place.id} action={() => dismiss(place)} trailingSwipeActions={{
              allowsFullSwipe: false,
              actions: [
                <Button title="删除" role="destructive" action={() => update(local.filter(item => item.id !== place.id))} />,
                <Button title="重命名" tint="systemBlue" action={() => void rename(place)} />,
              ],
            }}><PlaceLabel point={place} icon="star" /></Button>
          ))}
        </Section>
        {macFavorites ? <Section header={<Text>Mac 的 Teleport 收藏</Text>}>
          {busy ? <HStack spacing={8}>
            <ProgressView controlSize="small" />
            <Text foregroundStyle="secondaryLabel">正在读取 Mac 收藏</Text>
          </HStack> : <Button title={macError ? "重新读取 Mac 收藏" : "刷新 Mac 收藏"}
            systemImage="arrow.clockwise" action={() => void readMac()} />}
          {macError ? <Text font="footnote" foregroundStyle="systemRed">{macError}</Text> : null}
          {!busy && !macError && remote?.length === 0 ? <Text foregroundStyle="secondaryLabel">Mac 上还没有收藏地点。</Text> : null}
          {remote?.map((place, index) => <Button key={index} action={() => dismiss(place)}>
            <PlaceLabel point={place} icon="desktopcomputer" />
          </Button>)}
        </Section> : null}
        {recents.length ? <Section header={<Text>最近模拟</Text>}>
          {recents.map((place, index) => <Button key={index} action={() => dismiss(place)}>
            <PlaceLabel point={place} icon="clock" />
          </Button>)}
        </Section> : null}
        {error ? <Text font="footnote" foregroundStyle="systemRed">{error}</Text> : null}
      </List>
    </NavigationStack>
  )
}

export function PlaceLabel({ point, icon }: { point: Point; icon: string }) {
  return (
    <HStack spacing={10}>
      <Image systemName={icon} foregroundStyle="systemBlue" />
      <VStack alignment="leading" spacing={2}>
        <Text foregroundStyle="label" lineLimit={1}>{pointTitle(point)}</Text>
        <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>{point.address || formatPoint(point)}</Text>
      </VStack>
    </HStack>
  )
}

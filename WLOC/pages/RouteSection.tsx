import {
  Button, HStack, Image, Menu, Navigation, Picker, Section, Spacer, Text, VStack,
  useEffect, useRef, useState,
} from "scripting";
import { modeInfo, type MovementSelection } from "../core/movement";
import {
  currentPoint, distanceText, endpoints, pathPreview, planRoad, point, roadKey, routeDistance, validPoint,
  type Endpoint, type RouteDraft, type RoutePoint, type RoutePreview,
} from "../core/route";
import type { Coordinate, FavoriteLocation } from "../types";
import { formatLatLng } from "../utils/coords";
import { buttonSurface } from "./CardGlass";
import { SearchPage } from "./SearchPage";

export interface RouteEditor {
  draft: Observable<RouteDraft>;
  preview: Observable<RoutePreview | null>;
  selected: RoutePoint | null;
  active: () => Coordinate | null;
  favorites: FavoriteLocation[];
  globalEndpoint: string;
  onPreview: (preview: RoutePreview, choice: MovementSelection) => void;
  onStart: (path: Coordinate[], choice: MovementSelection, title: string) => void;
}

interface Props {
  editor: RouteEditor;
  choice: MovementSelection;
  busy: boolean;
  run: (task: () => Promise<void>, label: string, errorTitle?: string) => Promise<void>;
  dismiss: () => void;
}

function duration(metres: number, choice: MovementSelection) {
  const seconds = metres / choice.speed.metresPerSecond;
  if (seconds < 60) return `约 ${Math.max(1, Math.round(seconds))} 秒`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `约 ${minutes} 分钟`;
  return `约 ${Math.floor(minutes / 60)} 小时${minutes % 60 ? " " + minutes % 60 + " 分钟" : ""}`;
}

export function RouteSection({ editor, choice, busy, run, dismiss }: Props) {
  const draft = editor.draft.value;
  const preview = editor.preview.value;
  const direct = draft.kind === "direct";
  const [origin, setOrigin] = useState<RoutePoint | null>(null);
  const [locationFailed, setLocationFailed] = useState(false);
  const [planning, setPlanning] = useState(false);
  const alive = useRef(true);
  const start = draft.start ?? origin;
  const end = draft.end ?? editor.selected;
  const distance = routeDistance(start, end);
  const tooClose = distance !== null && distance < 1;
  const canStart = !busy && distance !== null && !tooClose;
  const mode = modeInfo(choice.mode);
  const key = start && end && !direct ? roadKey(start, end, choice.mode) : null;
  const latestKey = useRef(key);
  latestKey.current = key;
  const plan = key && preview?.roadKey === key ? preview : null;
  const chosen = plan?.lines[plan.index];
  const summary = `${mode.label} · ${(choice.speed.metresPerSecond * 3.6).toFixed(1)} km/h`;

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // 自动起点在打开面板时取一次快照。手动选点优先，移动中的心跳不会改写已选路线。
  useEffect(() => {
    if (draft.start) return;
    const active = editor.active();
    if (active) {
      setOrigin(point(active, "当前模拟位置"));
      return;
    }
    let cancelled = false;
    setLocationFailed(false);
    void currentPoint().then(
      p => { if (!cancelled) setOrigin(p); },
      () => { if (!cancelled) setLocationFailed(true); },
    );
    return () => { cancelled = true; };
  }, [draft.start]);

  function change(patch: Partial<RouteDraft>) {
    if (!alive.current) return;
    editor.draft.setValue({ ...editor.draft.value, ...patch });
    if (editor.preview.value?.roadKey) editor.preview.setValue(null);
  }

  function select(which: Endpoint, p: RoutePoint) {
    if (!validPoint(p)) {
      void Dialog.alert({ title: "坐标无效", message: "请重新选择位置。" });
      return;
    }
    change({ [which]: p });
  }

  async function pickMap(which: Endpoint) {
    try {
      const picked = await Location.pickFromMap();
      if (picked) select(which, point(picked, "地图选点"));
    } catch {
      throw new Error("无法打开系统地图选点，请使用主地图选点、收藏或搜索。");
    }
  }

  async function search(which: Endpoint) {
    await Navigation.present({
      element: <SearchPage globalEndpoint={editor.globalEndpoint}
        onPick={(coord, name) => select(which, point(coord, name || "搜索结果"))} />,
    });
  }

  async function locate(which: Endpoint) {
    const active = editor.active();
    if (active) select(which, point(active, "模拟位置快照"));
    else {
      try {
        select(which, point(await currentPoint(), "定位快照"));
      } catch {
        throw new Error("未能获取当前位置，请检查定位权限，或从地图、搜索和收藏中选择。");
      }
    }
  }

  function row(which: Endpoint, value: RoutePoint | null) {
    const first = which === "start";
    const title = first ? "起点" : "终点";
    const missing = first ? (locationFailed ? "定位失败，点此选择" : "定位中，可手动选择") : "请选择终点";
    return (
      <Menu disabled={busy} label={
        <HStack spacing={9} frame={{ maxWidth: "infinity", minHeight: 50 }} contentShape="rect">
          <Image systemName={first ? "circle.inset.filled" : "mappin.circle.fill"}
            foregroundStyle={first ? "systemGreen" : "systemRed"} font="body" />
          <Text font="subheadline" foregroundStyle="secondaryLabel">{title}</Text>
          <VStack spacing={3} alignment="leading" frame={{ maxWidth: "infinity", alignment: "leading" }}>
            <Text font="subheadline" fontWeight="medium" lineLimit={1} foregroundStyle={value ? "label" : "systemBlue"}>
              {value?.name || missing}
            </Text>
            {value ? (
              <Text font="caption2" monospacedDigit foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.78}>
                {formatLatLng(value.latitude, value.longitude)}
              </Text>
            ) : null}
          </VStack>
          <Image systemName="chevron.up.chevron.down" font="caption" foregroundStyle="systemBlue"
            frame={{ width: 30, height: 30 }} {...buttonSurface("circle")} />
        </HStack>
      }>
        <Button title="使用主地图选点" systemImage="mappin" disabled={!editor.selected}
          action={() => { if (editor.selected) select(which, editor.selected); }} />
        <Button title={editor.active() ? "使用当前模拟位置" : "使用当前真实位置"} systemImage="location"
          action={() => void run(() => locate(which), "正在定位…")} />
        <Button title="在地图上选择" systemImage="map" action={() => void run(() => pickMap(which), "地图选点…")} />
        <Button title="搜索地点" systemImage="magnifyingglass" action={() => void run(() => search(which), "搜索地点…")} />
        <Menu title="从收藏夹选择" systemImage="star" disabled={!editor.favorites.length}>
          {editor.favorites.map(f => <Button key={f.id} title={f.name} action={() => select(which, point(f, f.name))} />)}
        </Menu>
        {draft[which] ? <Button title={first ? "恢复自动起点" : "跟随主地图选点"} systemImage="arrow.counterclockwise"
          action={() => { if (first) setOrigin(null); change({ [which]: null }); }} /> : null}
      </Menu>
    );
  }

  function freezeStart(p: RoutePoint) {
    return draft.start ?? point(p, p.name === "当前模拟位置" ? "模拟位置快照" : "定位快照");
  }

  async function calculate() {
    if (!start || !end || !key || !canStart) return;
    if (preview?.roadKey) editor.preview.setValue(null);
    setPlanning(true);
    try {
      const result = await planRoad(start, end, choice.mode);
      if (!alive.current || latestKey.current !== key) return;
      // 用户可能收起面板查看路线，重新打开时保留本次规划的起点。
      if (!draft.start) change({ start: freezeStart(start) });
      editor.onPreview(result, choice);
    } finally {
      if (alive.current) setPlanning(false);
    }
  }

  function swap() {
    if (!start || !end) return;
    change({ start: end, end: freezeStart(start) });
  }

  function launch() {
    if (!start || !end || !canStart) return;
    if (direct) {
      const { source, destination } = endpoints(start, end);
      const coordinates = [source, destination];
      editor.onPreview(pathPreview(coordinates, distance), choice);
      editor.onStart(coordinates, choice, "直线移动");
    } else if (chosen) {
      editor.onStart(chosen.coordinates, choice, chosen.name?.trim() || "沿路线移动");
    } else return;
    dismiss();
  }

  return (
    <Section header={
      <HStack>
        <Text>移动路线</Text>
        <Spacer />
        <Text>{summary}</Text>
      </HStack>
    } footer={
      <Text foregroundStyle="secondaryLabel">
        {direct ? "沿两点连线移动，不跟随道路。预计用时按单程计算。" :
          mode.transportType === "automobile" ? "按驾车道路规划。预计用时按所选速度计算。" :
          "步行、跑步和骑行均按步行道路规划。预计用时按所选速度计算。"}
      </Text>
    }>
      <Picker title="路线模式" pickerStyle="segmented" value={draft.kind} disabled={busy}
        onChanged={(kind: string) => change({ kind: kind === "direct" ? "direct" : "road" })}>
        <Text tag="road">沿路移动</Text>
        <Text tag="direct">直线移动</Text>
      </Picker>
      {row("start", start)}
      {row("end", end)}
      <HStack spacing={6}>
        <VStack alignment="leading" spacing={3}>
          <Text font="subheadline" foregroundStyle="label">
            {`直线距离  ${distance === null ? "—" : distanceText(distance)}`}
          </Text>
          {direct && distance !== null && !tooClose ? (
            <Text font="caption" foregroundStyle="secondaryLabel">{duration(distance, choice)}</Text>
          ) : null}
        </VStack>
        <Spacer minLength={0} />
        <Button action={swap}
          disabled={busy || !start || !end} buttonStyle="plain">
          <HStack spacing={4} padding={{ horizontal: 11, vertical: 8 }} contentShape="rect"
            foregroundStyle="systemBlue" {...buttonSurface("capsule")}>
            <Image systemName="arrow.up.arrow.down" font="caption" />
            <Text font="footnote" fontWeight="medium">交换起终点</Text>
          </HStack>
        </Button>
      </HStack>
      {!start && locationFailed ? (
        <Text font="footnote" foregroundStyle="systemOrange">未获取到当前位置。点「起点」手动选点或重试定位。</Text>
      ) : null}
      {tooClose ? (
        <Text font="footnote" foregroundStyle="systemOrange">起终点重合或相距不足 1 米，请点上方的起点或终点重新选择。</Text>
      ) : null}
      {!direct ? (
        <Button title={planning ? "规划中…" : plan ? "重新规划" : "规划路线"}
          systemImage="point.topleft.down.to.point.bottomright.curvepath"
          disabled={!canStart}
          action={() => void run(calculate, "正在规划路线…", "路线规划失败")} />
      ) : null}
      {plan?.lines.map((line, index) => (
        <Button key={index} disabled={busy} action={() => editor.preview.setValue({ ...plan, index })}>
          <HStack spacing={10} frame={{ maxWidth: "infinity" }} contentShape="rect">
            <Image systemName={index === plan.index ? "checkmark.circle.fill" : "circle"}
              foregroundStyle={index === plan.index ? "systemBlue" : "secondaryLabel"} />
            <VStack alignment="leading" spacing={2}>
              <Text foregroundStyle="label">{line.name?.trim() || `方案 ${index + 1}`}</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                {`${distanceText(line.distance)} · ${duration(line.distance, choice)}`}
              </Text>
            </VStack>
            <Spacer />
          </HStack>
        </Button>
      ))}
      {direct || chosen ? (
        <Button action={launch} buttonStyle="plain" disabled={!canStart}>
          <HStack spacing={6} frame={{ maxWidth: "infinity", minHeight: 46 }}
            foregroundStyle="white" contentShape="rect" {...buttonSurface("capsule", "systemBlue")}>
            <Image systemName="play.fill" font="subheadline" />
            <Text font="subheadline" fontWeight="semibold">{direct ? "开始直线移动" : "沿这条路线移动"}</Text>
          </HStack>
        </Button>
      ) : null}
    </Section>
  );
}

import {
  Button, Capsule, Circle, Divider, HStack, Image, ProgressView, Spacer, Text, VStack,
  useState, type Color,
} from "scripting";
import type { Coordinate, SessionState } from "../types";
import type { DriftFix } from "../core/drift";
import { modeInfo, type WalkState } from "../core/movement";
import type { MovementSelection } from "./MovementPanel";
import { DriftCoordinates, TargetCoordinates } from "./CoordinateRows";
import { buttonSurface, cardPhase, cardSurface, phases, type MovementKind } from "./CardGlass";

interface CardProps {
  title: string;
  selected: Coordinate | null;
  target: Coordinate | null;
  favorite: boolean;
  session: SessionState;
  reconnecting: boolean;
  message: string;
  drift: Observable<DriftFix | null>;
  radius: number;
  movement: MovementKind;
  selection: MovementSelection;
  progress: Observable<WalkState | null>;
  paused: boolean;
  drawing: boolean;
  onFeedback: (text: string) => void;
  onConnection: () => void;
  onFavorites: () => void;
  onToggleFavorite: () => void;
  onPick: () => void;
  onMovement: () => void;
  onPause: () => void;
  onReverse: () => void;
  onFinish: () => void;
  onStart: () => void;
  onUpdate: () => void;
  onRestore: () => void;
  onCancel: () => void;
}

const primaryTint: Color = "systemBlue";
const restoreTint: Color = "rgba(255,59,48,0.12)";

function Action({ title, icon, action, primary, warning, small, disabled }: {
  title: string;
  icon: string;
  action: () => void;
  primary?: boolean;
  warning?: boolean;
  small?: boolean;
  disabled?: boolean;
}) {
  const tint = disabled ? "systemGray" : primary ? primaryTint : warning ? restoreTint : undefined;
  return (
    <Button action={action} disabled={disabled} buttonStyle="plain" accessibilityLabel={title}>
      <HStack spacing={5} padding={{ horizontal: small ? 5 : 8 }}
        frame={{ maxWidth: "infinity", minHeight: small ? 40 : 48 }}
        foregroundStyle={primary ? "white" : warning ? "systemRed" : "label"}
        contentShape="rect" {...buttonSurface("capsule", tint)}>
        {disabled ? <ProgressView progressViewStyle="circular" tint="white" controlSize="small" /> : (
          <Image systemName={icon} font={small ? "footnote" : "subheadline"} contentTransition="symbolEffect" />
        )}
        <Text font={small ? "footnote" : "subheadline"} fontWeight="semibold" lineLimit={1} minScaleFactor={0.74}>
          {title}
        </Text>
      </HStack>
    </Button>
  );
}

function SessionActions({ card }: { card: CardProps }) {
  const connecting = card.session === "connecting";
  return (
    <HStack key={card.session === "active" ? "active" : "start"} spacing={10} frame={{ maxWidth: "infinity" }}
      transition={Transition.asymmetric(
        Transition.opacity().animation(Animation.easeOut(0.17).delay(0.12)),
        Transition.opacity().animation(Animation.easeIn(0.12)),
      )}>
      {card.session === "active" ? (
        <>
          <Action primary title="更新坐标" icon="arrow.triangle.2.circlepath" action={card.onUpdate} />
          <Action warning title="恢复真实位置" icon="location.slash" action={card.onRestore} />
        </>
      ) : (
        <>
          <Action primary disabled={connecting} title={connecting ? "连接中…" : "开始位置模拟"}
            icon="location.fill" action={card.onStart} />
          {connecting && card.reconnecting ? <Action title="取消" icon="xmark" action={card.onCancel} /> : null}
        </>
      )}
    </HStack>
  );
}

function Header({ card, phase }: { card: CardProps; phase: keyof typeof phases }) {
  const { color, title } = phases[phase];
  return (
    <HStack spacing={8} frame={{ maxWidth: "infinity" }}>
      <VStack alignment="leading" spacing={1} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        <Text font="title3" fontWeight="bold" foregroundStyle="label" lineLimit={1} minScaleFactor={0.8}>
          {card.title || (card.selected ? "地图选点" : "选择位置")}
        </Text>
        <HStack spacing={6}>
          <Circle fill={color} frame={{ width: 7, height: 7 }} />
          <Text font="caption" fontWeight="medium" foregroundStyle={color} lineLimit={1}>
            {card.reconnecting ? "重连中" : title}
          </Text>
          <Button action={card.onConnection} buttonStyle="plain" accessibilityLabel="Loopback 连接状态">
            <HStack spacing={2} padding={{ horizontal: 7, vertical: 4 }} contentShape="rect"
              foregroundStyle="secondaryLabel" {...buttonSurface("capsule")}>
              <Text font="caption" lineLimit={1}>Loopback</Text>
              <Image systemName="chevron.right" font="caption2" />
            </HStack>
          </Button>
        </HStack>
      </VStack>
      <Button action={card.onFavorites} buttonStyle="plain" accessibilityLabel="收藏夹">
        <Image systemName="list.star" font="headline" foregroundStyle="systemBlue"
          frame={{ width: 40, height: 40 }} contentShape="rect" {...buttonSurface("circle")} />
      </Button>
      <Button action={card.onToggleFavorite} buttonStyle="plain" disabled={!card.selected}
        accessibilityLabel={card.favorite ? "取消收藏" : "收藏当前选点"}>
        <Image systemName={card.favorite ? "star.fill" : "star"} font="headline"
          foregroundStyle={card.favorite ? "systemOrange" : "systemBlue"}
          symbolEffect={{ effect: "bounce", value: card.favorite }}
          frame={{ width: 40, height: 40 }} contentShape="rect"
          {...buttonSurface("circle", card.favorite ? "rgba(255,159,10,0.15)" : undefined)} />
      </Button>
    </HStack>
  );
}

function distance(metres: number) {
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(2)} km`;
}

// 只订阅推进器快照。暂停、反向与往返的进度都由原有 PathWalker 决定。
function MovementControls({ card }: { card: CardProps }) {
  const mode = modeInfo(card.selection.mode);
  const speed = `${mode.label} · ${(card.selection.speed.metresPerSecond * 3.6).toFixed(1)} km/h`;
  const route = card.movement === "route" ? card.progress.value : null;
  if (route) {
    const fraction = route.total > 0 ? Math.min(1, route.travelled / route.total) : 0;
    return (
      <VStack spacing={7} transition={Transition.opacity()}>
        <HStack spacing={5}>
          <Button action={card.onMovement} buttonStyle="plain">
            <HStack spacing={4} padding={{ horizontal: 8, vertical: 5 }} contentShape="rect"
              foregroundStyle="systemBlue" {...buttonSurface("capsule")}>
              <Image systemName={mode.systemImage} font="footnote" />
              <Text font="footnote" fontWeight="medium" lineLimit={1} minScaleFactor={0.75}>{speed}</Text>
              <Image systemName="chevron.right" font="caption2" />
            </HStack>
          </Button>
          <Spacer minLength={0} />
          <Text font="caption" foregroundStyle="secondaryLabel" monospacedDigit lineLimit={1} minScaleFactor={0.72}>
            {`${route.leg ? "第 " + (route.leg + 1) + " 趟 · " : ""}${distance(route.travelled)} / ${distance(route.total)}`}
          </Text>
        </HStack>
        <ProgressView progressViewStyle="linear" value={fraction} total={1}
          tint={card.paused ? "systemOrange" : "systemBlue"}
          animation={{ animation: Animation.linear(0.38), value: fraction }} />
        <HStack spacing={8}>
          <Action small title={card.paused ? "继续" : "暂停"} icon={card.paused ? "play.fill" : "pause.fill"} action={card.onPause} />
          <Action small title="反向" icon="arrow.uturn.backward" action={card.onReverse} />
          <Action small warning title="停止" icon="stop.fill" action={card.onFinish} />
        </HStack>
      </VStack>
    );
  }
  const joystick = card.movement === "joystick";
  return (
    <HStack spacing={8}>
      <Button buttonStyle="plain" action={card.onMovement}>
        <HStack spacing={6} padding={{ horizontal: 11 }} frame={{ maxWidth: "infinity", minHeight: 44 }}
          contentShape="rect" {...buttonSurface({ type: "rect", cornerRadius: 16 })}>
          <Image systemName={mode.systemImage} foregroundStyle="systemBlue" font="body" />
          <Text font="subheadline" foregroundStyle="label" fontWeight="medium">{joystick ? "摇杆" : "移动模拟"}</Text>
          <Spacer minLength={0} />
          <Text font="footnote" foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.75}>{speed}</Text>
          <Image systemName="chevron.right" foregroundStyle="secondaryLabel" font="caption" />
        </HStack>
      </Button>
      {joystick ? (
        <Button action={card.onFinish} buttonStyle="plain" accessibilityLabel="停止摇杆">
          <Image systemName="stop.fill" font="subheadline" foregroundStyle="systemRed"
            frame={{ width: 44, height: 44 }} contentShape="rect" {...buttonSurface("circle", restoreTint)} />
        </Button>
      ) : null}
    </HStack>
  );
}

export function LocationCard(card: CardProps) {
  // 绘制和摇杆独立记住展开选择，退出后回到原来的卡片高度。
  const [folded, setFolded] = useState(false);
  const [compact, setCompact] = useState(true);
  const needsMap = card.drawing || card.movement === "joystick";
  const collapsed = needsMap ? compact : folded;
  const setCollapsed = needsMap ? setCompact : setFolded;
  const phase = cardPhase(card.session, card.movement, card.paused);
  const showDrift = card.session === "active" && card.radius > 0;
  return (
    <VStack spacing={0} {...cardSurface}
      animation={{ animation: Animation.spring({ duration: 0.4, bounce: 0.1 }), value: `${phase}/${collapsed}/${showDrift}` }}>
      <VStack spacing={0} padding={{ leading: 16, trailing: 16, bottom: 15 }}
        frame={{ maxWidth: "infinity" }} background={phases[phase].background}>
        <Button action={() => setCollapsed(!collapsed)} buttonStyle="plain"
          accessibilityLabel={collapsed ? "展开位置卡片" : "收起位置卡片"}>
          <HStack frame={{ maxWidth: "infinity", height: 24 }} contentShape="rect"
            onDragGesture={{
              minDistance: 12,
              coordinateSpace: "global",
              onEnded: ({ translation }) => {
                if (Math.abs(translation.height) >= 12) setCollapsed(translation.height > 0);
              },
            }}>
            <Capsule fill="tertiaryLabel" frame={{ width: 36, height: 4 }} />
          </HStack>
        </Button>
        <VStack spacing={10} frame={{ maxWidth: "infinity" }}>
          <Header card={card} phase={phase} />
          {!collapsed ? (
            <VStack spacing={9} transition={Transition.opacity()}>
              <Divider />
              <TargetCoordinates selected={card.selected} target={card.session === "active" ? card.target : null}
                onFeedback={card.onFeedback} onPick={card.onPick} />
              {showDrift ? <DriftCoordinates driftFix={card.drift} onFeedback={card.onFeedback} /> : null}
              <MovementControls card={card} />
            </VStack>
          ) : null}
          {card.message ? (
            <Text font="caption" foregroundStyle="secondaryLabel" frame={{ maxWidth: "infinity", alignment: "leading" }}>
              {card.message}
            </Text>
          ) : null}
          <SessionActions card={card} />
        </VStack>
      </VStack>
    </VStack>
  );
}

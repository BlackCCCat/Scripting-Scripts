import {
  Button,
  HStack,
  Image,
  LazyVGrid,
  Navigation,
  ScrollView,
  Spacer,
  Text,
  VStack,
  useEffect,
  useMemo,
  useState,
} from "scripting"
import type { Monitor, State } from "../monitor"
import { Controls, Details, Header, SamplingWarning, renderVisual, useSnapshot } from "./Dashboard"
import { cardIndex, layoutInputs, tileInputs } from "./updates"

function MenuTile({ monitor, id, select }: { monitor: Monitor; id: string; select: () => void }) {
  const inputs = useMemo(() => (state: State) => tileInputs(state, id), [id])
  const state = useSnapshot(monitor, inputs)
  const card = cardIndex(state).get(id)
  if (!card) return null
  const visual = card.chart || card.fraction != null || id === "cores"
  return (
    <Button buttonStyle="bordered" action={select}>
      <VStack alignment="leading" spacing={3} frame={{ maxWidth: "infinity", height: 62 }}>
        <HStack spacing={6}>
          <VStack alignment="leading" spacing={2}>
            <HStack spacing={5}>
              <Image systemName={card.icon} foregroundStyle={card.color} font={12} />
              <Text font={12} fontWeight="medium" lineLimit={1}>
                {card.title}
              </Text>
            </HStack>
            <Text font={18} fontWeight="semibold" monospacedDigit lineLimit={1} minScaleFactor={0.65}>
              {card.value}
            </Text>
          </VStack>
          <Spacer minLength={0} />
          {visual ? (
            <HStack frame={{ width: 62, height: 33 }} allowsHitTesting={false}>
              {renderVisual(card, state)}
            </HStack>
          ) : (
            <Image systemName="chevron.right" font={11} foregroundStyle="secondaryLabel" />
          )}
        </HStack>
        <HStack font={11} foregroundStyle="secondaryLabel" spacing={3}>
          <Text lineLimit={1} minScaleFactor={0.8}>
            {card.left}
          </Text>
          <Spacer minLength={0} />
          <Text lineLimit={1} minScaleFactor={0.75}>
            {card.right}
          </Text>
        </HStack>
      </VStack>
    </Button>
  )
}

export function MenuDashboard({ monitor }: { monitor: Monitor }) {
  const state = useSnapshot(monitor, layoutInputs)
  const dismiss = Navigation.useDismiss()
  const [detail, setDetail] = useState<string | null>(null)
  useEffect(() => {
    monitor.start()
    return () => monitor.stop()
  }, [monitor])
  const index = cardIndex(state)
  // Keep details inside the transient menu so an outside click closes the entire session.
  const showDetail = detail && (detail === "about" || index.has(detail))
  return (
    <VStack spacing={8} padding={10}>
      <HStack spacing={8} menuIndicator="hidden">
        <Header monitor={monitor} onSelect={() => setDetail("about")} />
        <Controls monitor={monitor} />
        <Button buttonStyle="plain" accessibilityLabel="收起 SysInfo" action={() => dismiss()}>
          <Image
            systemName="xmark.circle.fill"
            font={16}
            foregroundStyle="secondaryLabel"
            frame={{ width: 22, height: 22 }}
          />
        </Button>
      </HStack>
      <SamplingWarning state={state} monitor={monitor} />
      {showDetail ? (
        <ScrollView>
          <Details key={detail} monitor={monitor} id={detail} close={() => setDetail(null)} />
        </ScrollView>
      ) : (
        <ScrollView>
          <LazyVGrid
            columns={[{ size: { type: "flexible" }, spacing: 7 }, { size: { type: "flexible" } }]}
            spacing={7}
          >
            {Array.from(index.keys()).map((id) => (
              <MenuTile key={id} monitor={monitor} id={id} select={() => setDetail(id)} />
            ))}
          </LazyVGrid>
        </ScrollView>
      )}
    </VStack>
  )
}

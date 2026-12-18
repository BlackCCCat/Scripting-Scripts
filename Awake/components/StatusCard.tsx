import {
  type LinearGradient,
  VStack,
  HStack,
  Spacer,
  ZStack,
  Image,
  Text,
  Circle,
  useState,
  useEffect,
} from 'scripting'
import type { State } from '../shared/types'
import { round } from '../shared/theme'
export default function StatusCard({
  s,
  small,
  setup,
  pair,
}: {
  pair?: string
  s: State | null
  small: boolean
  setup: boolean
}) {
  const [high, pulse] = useState(false)
  useEffect(() => {
    const t = setInterval(() => {
      void withAnimation(() => pulse((p) => !p))
    }, 2400)
    return () => clearInterval(t)
  }, [])
  const bright = s?.mode === 'screen',
    active = s && s.mode !== 'stop',
    lid = s?.lid
  const size = small ? 66 : 94
  const title = setup
    ? '连接你的 Mac'
    : !s
      ? '等待连接'
      : lid
        ? '合盖运行'
        : bright
          ? '屏幕常亮'
          : active
            ? '保持唤醒'
            : '未开启唤醒'
  const note = setup
    ? '通过 SSH 远程控制'
    : !s
      ? 'Awaiting Mac'
      : s.timer || '普通会话已关闭'
  return (
    <VStack
      spacing={small ? 5 : 12}
      padding={16}
      foregroundStyle="white"
      background={
        {
          colors: lid
            ? ['#251D50', '#7450AD']
            : bright
              ? ['#662B4A', '#BB5428']
              : active
                ? ['#08364B', '#007D79']
                : ['#141D3C', '#424884', '#675290'],
          startPoint: Device.isMac ? 'topLeading' : 'top',
          endPoint: Device.isMac ? 'bottomTrailing' : 'bottom',
        } as LinearGradient
      }
      clipShape={Device.isMac ? round : 'rect'}
    >
      <HStack>
        <Image systemName="laptopcomputer" />
        <Text font="caption" lineLimit={2}>
          {s?.host || 'AWAKE'}
        </Text>
        <Spacer />
        {s ? <Image systemName={s.ac ? 'bolt.fill' : 'battery.75'} /> : null}
        <Text font="caption">{s?.battery || ''}</Text>
      </HStack>
      <HStack>
        <VStack alignment="leading" spacing={7}>
          <Text font={small ? 'title2' : 'title'} bold>
            {title}
          </Text>
          <Text font="caption" opacity={0.85}>
            {note}
          </Text>
        </VStack>
        <Spacer />
        <ZStack frame={{ width: size, height: size }}>
          <Circle
            fill="white"
            opacity={high ? 0.14 : 0.07}
            frame={{
              width: high ? size : size * 0.85,
              height: high ? size : size * 0.85,
            }}
          />
          <Circle
            fill="white"
            opacity={0.14}
            frame={{ width: size * 0.69, height: size * 0.69 }}
          />
          <Image
            systemName={
              setup
                ? 'antenna.radiowaves.left.and.right'
                : lid
                  ? 'laptopcomputer'
                  : bright
                    ? 'sun.max.fill'
                    : active
                      ? 'sunrise.fill'
                      : 'moon.stars.fill'
            }
            font="largeTitle"
            foregroundStyle={bright ? '#FFF0A3' : active ? '#ADFFF1' : '#FFF6DF'}
            offset={{ x: 0, y: high ? -2 : 2 }}
          />
          <Image
            systemName="sparkle"
            font="caption"
            opacity={high ? 1 : 0.45}
            offset={{ x: size * 0.39, y: -size * 0.31 }}
          />
          <Image
            systemName="sparkle"
            font="caption2"
            opacity={high ? 0.5 : 1}
            offset={{ x: -size * 0.41, y: size * 0.2 }}
          />
        </ZStack>
      </HStack>
      {pair !== undefined ? (
        <HStack>
          <Image
            systemName="iphone"
            accessibilityLabel={pair || '正在检查手机配对信息'}
            foregroundStyle={
              !pair ? '#D1D5DB' : pair.startsWith('已') ? '#79FFBA' : '#FFAB80'
            }
            font="body"
          />
          <Spacer />
        </HStack>
      ) : null}
    </VStack>
  )
}

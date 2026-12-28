import { HStack, Circle, Text, useState, useEffect } from 'scripting'
import { currentRoute as route } from '../services/power'

const labels: Record<string,string> = {
  idle: '调整唤醒', screen: '开启常亮', stop: '结束唤醒',
  duration: '保存时长', on: '开启合盖', off: '恢复休眠', status: '同步状态',
}
export default function LinkPulse({ busy }: { busy: string }) {
  const [phase, step] = useState(0)
  useEffect(() => {
    if (!busy) return
    const t = setInterval(() => { void withAnimation(() => step(n => (n + 1) % 3)) }, 260)
    return () => clearInterval(t)
  }, [busy])
  const line = route().split(' · ')[0]
  const online = line === 'Tailscale' || line === '局域网' || line === 'iCloud' || line === 'RemoteDevice'
  return <HStack spacing={8}>
    <HStack spacing={3}>
      {(busy ? [0,1,2] : [0]).map(i => <Circle key={i} fill={busy ? '#5989FF' : online ? '#24B68C' : '#969BA5'}
        opacity={!busy || i === phase ? 1 : 0.35} frame={{width:6,height:6}}
        offset={{x:0,y:busy && i === phase ? -3 : 0}} />)}
    </HStack>
    <Text>{online ? line : busy ? '正在连接' : line}</Text>
    {online && busy ? <Text font="caption" foregroundStyle="secondaryLabel">{labels[busy] || '等待确认'}</Text> : null}
  </HStack>
}

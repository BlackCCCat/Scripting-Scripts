import { Button, HStack, Image, NavigationStack, ScrollView, Spacer, Text, VStack, useColorScheme, useEffect, useState } from 'scripting'
import type { SleepSource } from '../shared/types'
import { iconsFor, type Icons } from '../services/icons'
import { surface, round } from '../shared/theme'

function elapsed(request: string, delta: number) {
  return request.replace(/(\d+):(\d{2}):(\d{2})$/, (_, h, m, s) => {
    const total = Number(h) * 3600 + Number(m) * 60 + Number(s) + delta
    return '已持续 ' + [Math.floor(total / 3600), Math.floor(total / 60) % 60, total % 60]
      .map(n => String(n).padStart(2, '0')).join(':')
  })
}

export default function SleepSources({host,sources}:{host:string;sources:SleepSource[]}) {
  const dark = useColorScheme() === 'dark'
  const [icons,setIcons] = useState<Icons>({})
  const [open,show] = useState(false)
  useEffect(()=>{
    let alive = true
    iconsFor(host,sources,dark).then(images=>{if(alive)setIcons(images)}).catch(console.warn)
    return ()=>{alive=false}
  },[host,sources,dark])
  function icon(s:SleepSource,size:number){
    const image=icons[s.pid]
    return image ? <Image key={s.pid} image={image} renderingMode="original" resizable scaleToFit
      frame={{width:size,height:size}} help={s.name} accessibilityLabel={s.name}/> : null
  }
  const [now, tick] = useState(Date.now())
  useEffect(() => {
    if (!open) return
    tick(Date.now())
    const timer = setInterval(() => tick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [open])
  const rows = <VStack spacing={14} padding={14}>
    {sources.map(s=><HStack key={s.pid} spacing={10}>
      {icon(s,36)}
      <VStack alignment="leading" spacing={4}>
        <Text bold>{s.name}</Text>
        <Text font="caption" monospacedDigit foregroundStyle="secondaryLabel">{s.requests.map(r => elapsed(r, Math.max(0, Math.floor((now - s.sampledAt) / 1000)))).join('\n')}</Text>
      </VStack>
      <Spacer/><Text font="caption2" foregroundStyle="secondaryLabel">{`PID ${s.pid}`}</Text>
    </HStack>)}
  </VStack>
  const shown=sources.filter(s=>icons[s.pid]).slice(0,5)
  return <VStack spacing={0} background={Device.isMac?surface:undefined} clipShape={round}
    sheet={Device.isMac?undefined:{isPresented:open,onChanged:show,content:
      <NavigationStack presentationBackground="clear" navigationContainerBackground="clear">
        <ScrollView presentationDetents={[sources.length < 4 ? Math.min(340, 100 + sources.reduce((h,s)=>h+56+Math.max(0,s.requests.length-1)*18,0)) : 'medium', 'large']}
          presentationDragIndicator="visible" presentationBackground="clear"
          toolbarBackgroundVisibility="hidden" scrollContentBackground="hidden"
          navigationTitle="其他防休眠进程" navigationBarTitleDisplayMode="inline"
          toolbar={{confirmationAction:<Button title="完成" action={()=>show(false)}/>}}>{rows}</ScrollView>
      </NavigationStack>}}>
    <Button buttonStyle="plain" disabled={!sources.length} action={()=>show(!open)}>
      <HStack padding={Device.isMac?12:0} spacing={8}>
        <Text>其他防休眠进程</Text><Spacer/>
        {shown.length?<HStack spacing={-4}>{shown.map(s=>icon(s,26))}</HStack>:null}
        <Text font="caption" foregroundStyle="secondaryLabel">{sources.length===0?'无':shown.length===0?`${sources.length} 个`:sources.length>shown.length?`+${sources.length-shown.length}`:''}</Text>
        {sources.length?<Image systemName={Device.isMac&&open?'chevron.up':'chevron.right'} font="caption" foregroundStyle="secondaryLabel"/>:null}
      </HStack>
    </Button>
    {Device.isMac&&open?rows:null}
  </VStack>
}

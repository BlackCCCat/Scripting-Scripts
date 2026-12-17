import { Button, HStack, Image, NavigationStack, ScrollView, Spacer, Text, VStack, useColorScheme, useEffect, useState } from 'scripting'
import type { SleepSource } from '../shared/types'
import { iconsFor, type Icons } from '../services/icons'
import { surface, round } from '../shared/theme'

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
  const rows = <VStack spacing={14} padding={14}>
    {sources.map(s=><HStack key={s.pid} spacing={10}>
      {icon(s,36)}
      <VStack alignment="leading" spacing={4}>
        <Text bold>{s.name}</Text>
        <Text font="caption" foregroundStyle="secondary">{s.requests.join('\n')}</Text>
      </VStack>
      <Spacer/><Text font="caption2" foregroundStyle="secondary">{`PID ${s.pid}`}</Text>
    </HStack>)}
  </VStack>
  const shown=sources.filter(s=>icons[s.pid]).slice(0,5)
  return <VStack spacing={0} background={Device.isMac?surface:undefined} clipShape={round}
    sheet={Device.isMac?undefined:{isPresented:open,onChanged:show,content:
      <NavigationStack presentationDetents={['medium']} presentationDragIndicator="visible"
        presentationBackground="clear" glassEffect={{type:'rect',cornerRadius:32}}>
        <ScrollView navigationTitle="防休眠来源" navigationBarTitleDisplayMode="inline"
          toolbar={{confirmationAction:<Button title="完成" buttonStyle="glass" action={()=>show(false)}/>}}>{rows}</ScrollView>
      </NavigationStack>}}>
    <Button buttonStyle="plain" disabled={!sources.length} action={()=>show(!open)}>
      <HStack padding={Device.isMac?12:0} spacing={8}>
        <Text>防休眠来源</Text><Spacer/>
        {shown.length?<HStack spacing={-4}>{shown.map(s=>icon(s,26))}</HStack>:null}
        <Text font="caption" foregroundStyle="secondary">{sources.length===0?'无':shown.length===0?`${sources.length} 个`:sources.length>shown.length?`+${sources.length-shown.length}`:''}</Text>
        {sources.length?<Image systemName={Device.isMac&&open?'chevron.up':'chevron.right'} font="caption" foregroundStyle="secondary"/>:null}
      </HStack>
    </Button>
    {Device.isMac&&open?rows:null}
  </VStack>
}

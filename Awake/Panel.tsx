import {publish} from './pair'
import {type LinearGradient,Navigation,NavigationStack,List,Section,Picker,Button,HStack,VStack,ZStack,Circle,Image,Spacer,Text,ScrollView,Divider,Toggle,useState,useEffect} from 'scripting'
import {command,parse,local,type Action} from './power'
import {route,configured,remote,RemoteSettings} from './remote'
import {install} from './install'
type State=ReturnType<typeof parse>
const surface='rgba(128,137,162,0.105)'
const round={type:'rect',cornerRadius:20,style:'continuous'} as const
const states:Record<string,string>={running:'已安装 · 运行中',missing:'未安装',partial:'安装不完整',stopped:'已安装 · 服务未运行',denied:'已安装 · 无控制权限'}
function Row({title,icon,value,disabled=false,onChanged}:{title:string,icon:string,value:boolean,disabled?:boolean,onChanged:(v:boolean)=>void}){return <HStack spacing={10}><Image systemName={icon} frame={{width:24}}/><Text>{title}</Text><Spacer/><Toggle title="" accessibilityLabel={title} value={value} toggleStyle="switch" disabled={disabled} onChanged={onChanged}/></HStack>}
function Sky({s,small,setup,pair}:{pair?:string,s:State|null,small:boolean,setup:boolean}){
 const [high,pulse]=useState(false)
 useEffect(()=>{const t=setInterval(()=>{void withAnimation(()=>pulse(p=>!p))},2400);return ()=>clearInterval(t)},[])
 const bright=s?.mode==='screen',active=s&&s.mode!=='stop',lid=s?.lid
 const size=small?66:94
 const title=setup?'连接你的 Mac':!s?'等待连接':lid?'合盖运行':bright?'屏幕常亮':active?'保持唤醒':'未开启唤醒'
 const note=setup?'通过 SSH 远程控制':!s?'Awaiting Mac':s.timer||'普通会话已关闭'
 return <VStack spacing={small?5:12} padding={16} foregroundStyle="white" background={{colors:lid?['#251D50','#7450AD']:bright?['#662B4A','#BB5428']:active?['#08364B','#007D79']:['#141D3C','#424884','#675290'],startPoint:'topLeading',endPoint:'bottomTrailing'} as LinearGradient} clipShape={Device.isMac?round:'rect'}>
 <HStack><Image systemName="laptopcomputer"/><Text font="caption" lineLimit={2}>{s?.host||'AWAKE'}</Text><Spacer/>{s?<Image systemName={s.ac?'bolt.fill':'battery.75'}/>:null}<Text font="caption">{s?.battery||''}</Text></HStack>
 <HStack><VStack alignment="leading" spacing={7}><Text font={small?'title2':'title'} bold>{title}</Text><Text font="caption" opacity={0.85}>{note}</Text></VStack><Spacer/>
 <ZStack frame={{width:size,height:size}}>
 <Circle fill="white" opacity={high?0.14:0.07} frame={{width:high?size:size*.85,height:high?size:size*.85}}/>
 <Circle fill="white" opacity={0.14} frame={{width:size*.69,height:size*.69}}/>
 <Image systemName={setup?'antenna.radiowaves.left.and.right':lid?'laptopcomputer':bright?'sun.max.fill':active?'sunrise.fill':'moon.stars.fill'} font="largeTitle" foregroundStyle={bright?'#FFF0A3':active?'#ADFFF1':'#FFF6DF'} offset={{x:0,y:high?-2:2}}/>
 <Image systemName="sparkle" font="caption" opacity={high?1:0.45} offset={{x:size*.39,y:-size*.31}}/>
 <Image systemName="sparkle" font="caption2" opacity={high?0.5:1} offset={{x:-size*.41,y:size*.2}}/>
 </ZStack></HStack>
 {pair!==undefined?<HStack><Image systemName="iphone" accessibilityLabel={pair||'正在检查手机配对信息'} foregroundStyle={!pair?'#D1D5DB':pair.startsWith('已')?'#79FFBA':'#FFAB80'} font="body"/><Spacer/></HStack>:null}</VStack>
}
export default function Panel({compact=false,changed}:{compact?:boolean,changed?:()=>void}){
 const dismiss=Navigation.useDismiss()
 const [pairInfo,pairStatus]=useState('')
 const [s,set]=useState<State|null>(null),[busy,work]=useState(''),[err,error]=useState(''),[duration,choose]=useState(60)
 const [settings,edit]=useState(!Device.isMac&&!configured()),[confirm,ask]=useState(false)
 async function run(a:Action|'install'='status',keep=false,next=duration){
  if(busy)return
  work(a);error('');ask(false)
  try{
   if(a==='install'){await install();a='status'}
   const cmd=command(a,next,keep)
   const data=parse(await (Device.isMac?local(cmd):remote(cmd)),a)
   choose(data.minutes);void withAnimation(()=>set(data));changed?.()
   if(Device.isMac&&a==='status')void publish().then(()=>pairStatus('已更新手机配对信息')).catch(e=>pairStatus('手机配对：'+String(e)))
  }catch(e){if(a!=='install')set(null);error(String(e))}finally{work('')}
 }
 useEffect(()=>{if(!settings)void run()},[])
 useEffect(()=>{if(!s||busy||settings||confirm)return;const t=setTimeout(()=>{void run()},60000);return ()=>clearTimeout(t)},[s,busy,settings,confirm])
 const active=!!s&&s.mode!=='stop',gap=compact?10:16
 if(!Device.isMac&&settings)return <RemoteSettings onClose={()=>{if(configured())edit(false);else dismiss()}} onSaved={()=>{edit(false);set(null);void run()}}/>
 if(!Device.isMac)return <NavigationStack><List navigationTitle={settings?'连接 Mac':'Awake'} toolbar={{cancellationAction:<Button title="完成" action={()=>dismiss()}/>,confirmationAction:<Button disabled={!!busy} title={settings?'返回':'设置'} action={()=>{edit(!settings);error('');ask(false)}}/>}}>

 {!settings?<Section><VStack spacing={0} listRowInsets={0} frame={{maxWidth:Infinity}}><Sky small s={s} setup={false}/></VStack><HStack><Text>{s?route().split(' · ')[0]:'尚未连接'}</Text><Spacer/><Button buttonStyle="glass" accessibilityLabel={busy?'同步中':'刷新连接状态'} disabled={!!busy} action={()=>run()}><Image systemName={busy?'hourglass':'arrow.clockwise'} frame={{width:22,height:22}}/></Button></HStack></Section>:null}
 {err?<Text foregroundStyle="orange">{err}</Text>:null}
 {!settings&&s?<Section disabled={!!busy}>
 <Toggle title="保持唤醒" systemImage="cup.and.saucer.fill" value={active} onChanged={v=>run(v?'idle':'stop')}/>
 <Toggle title="屏幕常亮" systemImage="sun.max.fill" value={s.mode==='screen'} onChanged={v=>run(v?'screen':'idle',active)}/>
 <Text font="caption">{s.timer?'下一次唤醒与合盖时长':'唤醒与合盖时长'}</Text>
 <Picker title="时长" pickerStyle="segmented" value={duration} onChanged={(n:number)=>run('duration',false,n)}>{[30,60,120,240,0].map(n=><Text key={n} tag={n}>{n===30?'30m':n?`${n/60}h`:'不限'}</Text>)}</Picker>
 </Section>:null}
 {!settings&&s?<Section disabled={!!busy}>
 <HStack><Text font="caption">合盖组件</Text><Spacer/><Text font="caption">{s.legacy?'请在 Mac 更新':s.service==='missing'?'请在 Mac 安装':states[s.service]||'未知'}</Text></HStack>
 <Toggle title="合盖运行" systemImage="laptopcomputer" value={s.lid} disabled={!s.lid&&(s.legacy||!s.ready||!s.ac||s.disabled!=='0')} onChanged={v=>v?ask(true):void run('off')}/>

 {confirm?<Button title="确认全局禁用休眠" action={()=>run('on')}/>:null}{confirm?<Button title="取消" action={()=>ask(false)}/>:null}
 </Section>:null}
 {!settings&&s?<Text font="caption">{`防休眠来源：${s.sources||'无'}`}</Text>:null}
 </List></NavigationStack>
 return <ScrollView><VStack spacing={gap} padding={compact?13:18} frame={{maxWidth:510}}>
 <HStack spacing={14}><Text font={compact?'headline':'title2'} bold>Awake</Text><Spacer/>
 {busy?<Text font="caption" foregroundStyle="secondaryLabel">{busy==='install'?'等待系统授权…':'同步中…'}</Text>:null}
 {!Device.isMac?<Button disabled={!!busy} accessibilityLabel="连接设置" buttonStyle="plain" action={()=>{edit(!settings);error('')}}><Image systemName={settings?'xmark':'gearshape'} frame={{width:30,height:30}} background={surface} clipShape="circle"/></Button>:null}
 {!settings?<Button buttonStyle="plain" accessibilityLabel="刷新" disabled={!!busy} action={()=>run()}><Image systemName="arrow.clockwise" frame={{width:30,height:30}} background={surface} clipShape="circle"/></Button>:null}
 </HStack>
 <Sky pair={pairInfo} small={compact} s={settings?null:s} setup={settings}/>
 {settings?<VStack padding={16} background={surface} clipShape={round}><RemoteSettings onSaved={()=>{edit(false);set(null);void run()}}/></VStack>:null}
 {!settings&&!s?<Text font="caption" foregroundStyle="secondaryLabel">{busy?'合盖组件 · 检查中…':'合盖组件 · 状态未知，请刷新'}</Text>:null}
 {err?<Text font="caption" foregroundStyle="orange">{err}</Text>:null}
 {!settings&&s?<VStack spacing={gap} disabled={!!busy}>
 <VStack spacing={gap} padding={16} background={surface} clipShape={round}>
 <Row title="保持唤醒" icon="cup.and.saucer.fill" value={active} onChanged={v=>run(v?'idle':'stop')}/>
 <Divider/>
 <Row title="屏幕常亮" icon="sun.max.fill" value={s.mode==='screen'} onChanged={v=>run(v?'screen':'idle',active)}/>
 <HStack><Text font="caption" foregroundStyle="secondaryLabel">{s.timer?'下次开启时长':'唤醒与合盖时长'}</Text><Spacer/><Image systemName="timer" foregroundStyle="secondaryLabel"/></HStack>
 <HStack spacing={0} padding={3} background={surface} clipShape="capsule">{[30,60,120,240,0].map(n=><Button key={n} frame={{minWidth:0,maxWidth:Infinity}} buttonStyle="plain" action={()=>{void run('duration',false,n)}}><Text font="caption" bold foregroundStyle={duration===n?'white':'label'} frame={{minWidth:0,maxWidth:Infinity,minHeight:compact?28:36}} background={duration===n?'#4261BC':'rgba(0,0,0,0)'} clipShape="capsule">{n===30?'30m':n?`${n/60}h`:'不限'}</Text></Button>)}</HStack>
 </VStack>
 <VStack alignment="leading" spacing={9} padding={16} background={surface} clipShape={round}>
 <HStack><Text font="caption" foregroundStyle="secondaryLabel">合盖组件</Text><Spacer/>{s.legacy||s.service==='missing'?<Button buttonStyle="plain" disabled={s.lid} action={()=>run('install')}><Text font="caption" bold foregroundStyle="white" padding={7} background="#4261BC" clipShape="capsule">{busy==='install'?'处理中…':s.lid?'关闭合盖后更新':s.legacy?'更新组件':'安装组件'}</Text></Button>:<HStack spacing={5} padding={6} background={s.ready?'rgba(25,176,123,0.14)':surface} clipShape="capsule"><Image systemName={s.ready?'checkmark.circle.fill':'info.circle.fill'} foregroundStyle={s.ready?'green':'orange'}/><Text font="caption" bold>{busy==='install'?'安装中…':states[s.service]||'状态未知'}</Text></HStack>}</HStack>
 <Row title="合盖运行" icon="laptopcomputer" value={s.lid} disabled={!s.lid&&(s.legacy||!s.ready||!s.ac||s.disabled!=='0')} onChanged={v=>{if(v)ask(true);else void run('off')}}/>

 {confirm?<HStack><Button title="取消" action={()=>ask(false)}/><Button title="确认全局禁用休眠" action={()=>run('on')}/></HStack>:null}

 </VStack>
 <HStack padding={10} background={surface} clipShape={round}><Image systemName="waveform.path.ecg"/><Text font="caption">{`防休眠来源  ${s.sources||'无'}`}</Text><Spacer/></HStack>
 
 {!compact?<Text font="caption" foregroundStyle="secondaryLabel">电池供电且电量 ≤ 15% 时自动结束普通会话。</Text>:null}
 </VStack>:null}
 </VStack></ScrollView>
}

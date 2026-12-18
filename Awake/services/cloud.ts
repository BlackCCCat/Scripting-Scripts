import type { Action } from '../shared/types'
import { DURATIONS } from '../shared/constants'
import { load } from './credentials'

const key = 'awake.cloud.v1'
type Binding = { id: string; target: string; owner: string; pin: string }
export const binding = () => Storage.get<Binding>(key)
const nonce = () => Date.now().toString(36) + Math.random().toString(36).slice(2)
const wait = (ms:number) => new Promise<void>(resolve => setTimeout(resolve, ms))
// CloudKit 私有记录可能省略作者 ID，或返回当前用户占位符。
async function verifyPrivate(store: CloudSharedData, id: string, owner: string, author?: string | null) {
  const [info, current, share] = await Promise.all([
    CloudSharedData.storeInfo(id), store.currentUserRecordId(), store.shareInfo(),
  ])
  if (!info?.isOwner || share || (info.participantCount ?? 1) > 1)
    throw Error('该库不是本人未共享的私有库。')
  if (!current || current !== owner) throw Error('iCloud 账户已更改，请重新配对。')
  if (author && author !== owner && author !== '__defaultOwner__')
    throw Error('云端记录写入者与当前账户不符。')
}

export async function selectCloud() {
  const info = await CloudSharedData.presentStorePicker({
    prompt: '两端选择同一个专用私有库，请勿分享。', defaultName:'Awake',
    allowCreate:Device.isMac, inviteAfterCreate:false,
  })
  if (!info) return false
  if (!info.isOwner || (info.participantCount ?? 1)>1) throw Error('请选择自己未共享的专用库')
  const store = new CloudSharedData(info.id)
  const owner = await store.currentUserRecordId()
  if (!owner || await store.shareInfo()) throw Error('仅支持未共享的个人 iCloud 库')
  let target = '', pin = ''
  if (Device.isMac) {
    target = nonce()
    const result = await Shell.run('/bin/cat /etc/ssh/ssh_host_ed25519_key.pub')
    if (!result.exitCode && result.output.startsWith('ssh-ed25519 ')) pin = result.output.trim().split(/\s+/).slice(0,2).join(' ')
    await store.put('awake.mac', {target,pin})
  } else {
    let record = await store.get('awake.mac')
    for (const delay of [500, 1000, 2000]) {
      if (record?.value?.target) break
      await wait(delay)
      await store.refresh()
      record = await store.get('awake.mac')
    }
    if (!record) throw Error(`「${info.name}」尚未同步 Mac 配对记录，请稍后重试。`)
    if (typeof record.value?.target !== 'string' || !record.value.target) throw Error('Mac 配对记录不完整，请在 Mac 重新启用。')
    await verifyPrivate(store, info.id, owner, record.lastModifiedUserRecordId)
    target = record.value.target
    pin = record.value.pin || ''
    if (load() && load()?.mac.hostKey !== pin) throw Error('与 SSH 目标不一致，请核对 Mac')
  }
  if (!Storage.set(key,{id:info.id,target,owner,pin})) throw Error('配对保存失败')
  return true
}
export function disableCloud(){ Storage.set(key,null) }

export async function cloudRequest(action:Action,minutes:number,keep:boolean) {
  const b=binding()
  if (!b || (load() && load()?.mac.hostKey!==b.pin)) throw Error('iCloud 未配对或与 SSH 目标不一致')
  const store=new CloudSharedData(b.id)
  const id=nonce(), at=Date.now()
  let stopped=false
  let timer:number|undefined
  async function send(){
    await verifyPrivate(store, b!.id, b!.owner)
    if (stopped || binding()?.target !== b!.target) throw Error('配对已变化')
    await store.put('awake.request',{id,at,target:b!.target,action,minutes,keep})
    while(!stopped){
      await wait(500)
      const record=await store.get('awake.reply')
      if(!record || record.value?.id!==id)continue
      await verifyPrivate(store,b!.id,b!.owner,record.lastModifiedUserRecordId)
      if(typeof record.value.raw!=='string')throw Error('Mac 未完成操作，请刷新核对')
      return record.value.raw as string
    }
    throw Error('请求已过期')
  }
  try{return await Promise.race([send(),new Promise<string>((_,reject)=>{
    timer=setTimeout(()=>reject(Error('iCloud 未收到回执，请检查 Mac 菜单栏并刷新')),action==='status'?12500:22000)
  })])}finally{stopped=true;if(timer!==undefined)clearTimeout(timer)}
}

// 仅接收当前 Apple 账户的预定义操作，不接受云端命令字符串。
export function listenCloud(run:(a:Action,n:number,k:boolean)=>Promise<string>, changed:()=>void){
  let stopped=false, busy=false, again=false, unsubscribe:(()=>void)|undefined
  let current='',store:CloudSharedData|undefined
  async function poll(){
    if(stopped)return
    if(busy){again=true;return}
    busy=true
    try{
      const b=binding()
      if((b?.target||'')!==current){
        unsubscribe?.();current=b?.target||'';store=b?new CloudSharedData(b.id):undefined
        unsubscribe=store?.onChange(()=>void poll())
      }
      if(!store||!b)return
      const record=await store.get('awake.request')
      const r=record?.value
      if(!record||!r||r.target!==b.target||typeof r.id!=='string'||!Number.isSafeInteger(r.at))return
      if(!['status','duration','idle','screen','stop','on','off'].includes(r.action)||!DURATIONS.includes(r.minutes)||typeof r.keep!=='boolean')return
      const seen='awake.last.'+current
      if(r.at<=(Storage.get<number>(seen)||0)||Math.abs(Date.now()-r.at)>12000)return
      await verifyPrivate(store,b.id,b.owner,record.lastModifiedUserRecordId)
      if(stopped||binding()?.target!==current||Math.abs(Date.now()-r.at)>12000)return
      if(!Storage.set(seen,r.at))return
      let raw:string|null=null
      try{raw=await run(r.action,r.minutes,r.keep)}catch{ /* 不上传系统错误 */ }
      await store.put('awake.reply',{id:r.id,raw})
      if(r.action!=='status')changed()
    }catch(e){console.warn(String(e))}finally{busy=false;if(again){again=false;void poll()}}
  }
  void poll()
  const t=setInterval(poll,5000)
  return ()=>{stopped=true;clearInterval(t);unsubscribe?.()}
}

import { load } from './credentials'
import { binding } from './cloud'
import type { Action } from '../shared/types'

const key = 'awake.remoteDevice.v1'
type Destination = { id: string; deviceId: string; name: string; pin: string; cloud: string }
export const deviceBinding = () => Storage.get<Destination>(key)
let runner: RemoteDevice.ScriptRunner | undefined
let opening: Promise<RemoteDevice.ScriptRunner> | undefined
let epoch = 0
export function resetDevice() {
  epoch++
  runner = undefined
  opening = undefined
}
export function forgetDevice() {
  resetDevice()
  Storage.set(key, null)
}
export function checkTarget(d: Destination) {
  const ssh = load()?.mac.hostKey
  const cloud = binding()
  if (ssh && ssh !== d.pin) throw Error('RemoteDevice 与 SSH 不是同一台 Mac，请核对设置。')
  if (cloud && !(cloud.pin && cloud.pin === d.pin) && cloud.target !== d.cloud)
    throw Error('无法确认 iCloud 与 RemoteDevice 是同一台 Mac，请核对或重新绑定。')
}
export async function selectDevice() {
  if (typeof RemoteDevice === 'undefined') throw Error('请更新两端 Scripting。')
  const deviceId = await RemoteDevice.connect()
  if (!deviceId) return false
  const target = await RemoteDevice.requestRunner({deviceId})
  if (!target || target.deviceId !== deviceId) return false
  const info = await target.call({v:1,kind:'hello'}, {timeout:90000})
  if (!info || typeof info !== 'object' || Array.isArray(info) || info.v !== 1 ||
      typeof info.id !== 'string' || !info.id || typeof info.host !== 'string' ||
      typeof info.pin !== 'string' || typeof info.cloud !== 'string') throw Error('请确认目标 Mac 已更新 Awake。')
  const dest = {id:info.id, deviceId, name:info.host, pin:info.pin, cloud:info.cloud}
  checkTarget(dest)
  if (!Storage.set(key,dest)) throw Error('保存设备失败')
  resetDevice()
  runner = target
  return true
}
async function getRunner(d: Destination) {
  if (typeof RemoteDevice === 'undefined') throw Error('当前版本不支持 RemoteDevice')
  if (runner?.deviceId === d.deviceId) return runner
  if (!opening) {
    const token = epoch
    opening = RemoteDevice.requestRunner({deviceId:d.deviceId}).then(r=>{
      if (token !== epoch || !r || r.deviceId !== d.deviceId) throw Error('设备不可用或已取消')
      runner = r
      return r
    }).finally(()=>{if(token===epoch) opening=undefined})
  }
  return opening
}
async function call(body: Record<string,string|boolean|number>, timeout:number) {
  const d=deviceBinding()
  if(!d) throw Error('尚未绑定 RemoteDevice')
  checkTarget(d)
  const token=epoch
  let timer:number|undefined
  try {
    const task = getRunner(d).then(r=>{
      if(token!==epoch || deviceBinding()?.id!==d.id) throw Error('绑定已变化')
      return r.call<string>({v:1,id:d.id,...body}, {timeout})
    })
    return await Promise.race([task,new Promise<string>((_,reject)=>{
      timer=setTimeout(()=>reject(Error('RemoteDevice 超时')),timeout+300)
    })])
  } catch (error) {
    if(token===epoch) resetDevice()
    throw error
  } finally {if(timer!==undefined)clearTimeout(timer)}
}
export function devicePower(action:Action,minutes:number,keep:boolean) {
  return call({kind:'power',action,minutes,keep,at:Date.now()},action==='status'?6000:14000)
}
export const deviceIcon=(pid:number,dark:boolean)=>call({kind:'icon',pid,dark},5000)

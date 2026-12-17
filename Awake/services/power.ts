import {binding,cloudRequest} from './cloud'
import {configured} from './credentials'
import {route} from './ssh'
let useCloud=false
export const currentRoute=()=>useCloud && binding()?'iCloud':route()
import type { Action, State } from '../shared/types'
import { command } from '../helper/commands'
import { remote } from './ssh'
export async function execute(action: Action = 'status', minutes = 60, keep = false) {
  const cmd = command(action, minutes, keep)
  if (Device.isMac) return parse(await local(cmd), action)
  const ssh = configured(), cloud = !!binding()
  if (!cloud && !ssh) throw Error('请在设置中配置连接')
  if (action !== 'status') {
    // 写入不竞速，避免网络切换造成重复执行。
    if (cloud && (useCloud || !ssh)) return parse(await cloudRequest(action,minutes,keep),action)
    return parse(await remote(cmd),action)
  }
  const probes:Promise<{data:State;viaCloud:boolean}>[]=[]
  if(ssh)probes.push(remote(cmd,true).then(raw=>({data:parse(raw),viaCloud:false})))
  if(cloud)probes.push(cloudRequest(action,minutes,keep).then(raw=>({data:parse(raw),viaCloud:true})))
  const best=await Promise.any(probes).catch(e=>{throw e.errors?.[0]||e})
  useCloud=best.viaCloud
  return best.data
}
export function parse(raw: string, a: Action = 'status'): State {
  const x = raw.match(
    /^AWSTATE (idle|screen|stop) (\d+) ([01]) ([01]) \+([01]?) (\d+)\s*\n([^\n]+)/m,
  )
  if (!x) throw Error(raw.trim().slice(-240) || '无法读取 Mac 状态')
  const [, mode, end, r, o, d, now, host] = x
  const lid = o === '1',
    ac = raw.includes('AC Power')
  if ((a === 'on' && (!lid || d !== '1')) || (a === 'off' && (lid || d !== '0')))
    throw Error('合盖设置未确认，请检查供电与系统设置并刷新')
  if (['idle', 'screen', 'stop'].includes(a) && mode !== a)
    throw Error('操作未生效，请检查电量并刷新')
  const service = raw.match(/^AWLID (\w+)/m)?.[1] || 'unknown'
  const prefs = raw.match(/^AWPREF (\d+) ([12]) (\d*)/m)
  const minutes = Number(prefs?.[1] ?? 60),
    legacy = service === 'running' && prefs?.[2] !== '2'
  const deadline = Number((mode === 'stop' && lid ? prefs?.[3] : end) || 0)
  const timer =
    !lid && mode === 'stop'
      ? ''
      : legacy && lid
        ? '旧版合盖计时'
        : deadline
          ? `剩余 ${Math.max(0, Math.ceil((deadline - Number(now)) / 60))} 分钟`
          : '不限时'
  return {
    minutes,
    legacy,
    timer,
    mode,
    host,
    lid,
    service,
    ready: r === '1' && service === 'running',
    disabled: d,
    ac,
    battery: raw.match(/\d+%/)?.[0] || '',
    remaining: +end ? Math.max(0, Math.ceil((+end - Number(now)) / 60)) : null,
    sources: parseSources(raw),
  }
}
function parseSources(raw: string) {
  const found = new Map<number, State['sources'][number]>()
  for (const line of raw.split('\n')) {
    const m = line.match(/^SOURCE (\d+)\((.+?)\):\s+\[.*?\]\s+(\S+)\s+(\w+)/)
    if (!m) continue
    const pid = Number(m[1])
    const source = found.get(pid) ?? { pid, name: m[2], sampledAt: Date.now(), requests: [] as string[] }
    const label = m[4].includes('Display') ? '保持屏幕点亮' : m[4] === 'PreventSystemSleep' ? '阻止系统休眠' : '阻止空闲休眠'
    source.requests.push(label + ' · ' + m[3])
    found.set(pid, source)
  }
  return Array.from(found.values())
}

export async function local(cmd: string) {
  const r = await Shell.run(cmd, { timeout: 15 })
  if (r.exitCode || r.timedOut || r.cancelled)
    throw Error(r.output.trim().slice(-240) || '本地命令未完成')
  return r.output
}

import { binding, cloudRequest } from './cloud'
import { configured } from './credentials'
import { route, remote } from './ssh'
import { deviceBinding, devicePower, checkTarget } from './remoteDevice'
import type { Action, State } from '../shared/types'
import { command } from '../helper/commands'

type Channel = 'device' | 'cloud' | 'ssh'
type Result = { channel: Channel; data: State }
let selected: Channel | undefined
export function currentRoute() {
  if (selected === 'device') return 'RemoteDevice'
  if (selected === 'cloud') return 'iCloud'
  return route()
}

// 局域网无需等待；非局域网为 RemoteDevice 留出有限的优先窗口。
async function probe(cmd: string, ssh: boolean, cloud: boolean, device: boolean) {
  const tasks: Promise<Result>[] = []
  let settled = false
  const delay = (ms:number) => new Promise<void>(done=>setTimeout(done, ms))
  const preferred = device ? devicePower('status',60,false).then(raw=>parse(raw)) : null
  let deviceReady = false
  const grace = preferred ? Promise.race([delay(1200),preferred.then(()=>{deviceReady=true},()=>{})]) : null
  if (preferred) tasks.push(preferred.then(data=>({channel:'device',data})))
  if (ssh) tasks.push(remote(cmd,true).then(async raw=>{
    const data = parse(raw)
    if (grace && !route().startsWith('局域网')) await grace
    return {channel:'ssh' as const,data}
  }))
  if (cloud) tasks.push((async ():Promise<Result>=>{
    if(grace)await grace
    if(settled || deviceReady)throw Error('已选路')
    const data=parse(await cloudRequest('status',60,false))
    return {channel:'cloud',data}
  })())
  try {return await Promise.any(tasks)}
  catch (e) {throw (e as {errors?:Error[]}).errors?.[0] || e}
  finally {settled=true}
}
export async function execute(action: Action = 'status', minutes = 60, keep = false) {
  const cmd = command(action, minutes, keep)
  if (Device.isMac) return parse(await local(cmd), action)
  const ssh = configured(), cloud = !!binding(), device = deviceBinding()
  if (device) checkTarget(device)
  if (!cloud && !ssh && !device) throw Error('请在设置中配置连接')
  if (action === 'status') {
    selected=undefined
    const best = await probe(cmd,ssh,cloud,!!device)
    selected=best.channel
    return best.data
  }
  // 用户点按只走最后一次确认成功的通道。回执不确定时绝不跨线重放。
  if (selected==='device' && device) {
    try {return parse(await devicePower(action,minutes,keep),action)}
    catch {throw Error('RemoteDevice 未确认操作，请先刷新状态，不要重复点击。')}
  }
  if (selected==='cloud' && cloud) return parse(await cloudRequest(action,minutes,keep),action)
  if (selected==='ssh' && ssh) return parse(await remote(cmd),action)
  throw Error('连接已变化，请先刷新。')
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

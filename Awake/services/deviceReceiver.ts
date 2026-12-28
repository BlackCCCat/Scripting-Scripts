import { command } from '../helper/commands'
import { iconCommand } from '../helper/appIcons'
import { DURATIONS } from '../shared/constants'
import type { Action } from '../shared/types'
import { binding } from './cloud'
import { local, parse } from './power'

const actions: Action[] = ['status', 'duration', 'idle', 'screen', 'stop', 'on', 'off']
const idKey = 'awake.receiver.id.v1'
async function identifier() {
  const existing = Storage.get<string>(idKey)
  if (existing) return existing
  const id = (await local('/usr/bin/uuidgen')).trim()
  if (!/^[0-9a-f-]{36}$/i.test(id) || !Storage.set(idKey, id)) throw Error('无法保存设备标识')
  return id
}

// 不开放远程 Shell、文件或安装入口。操作只从此 Mac 上的固定模板生成。
export function serveDevice() {
  ScriptSession.serve(async (message, request) => {
    if (!Device.isMac || request.source !== 'remoteScript' || request.attachments.length ||
        !message || typeof message !== 'object' || Array.isArray(message) || message.v !== 1)
      throw Error('不支持此调用')
    const id = await identifier()
    if (message.kind === 'hello') {
      const key = await local('/bin/cat /etc/ssh/ssh_host_ed25519_key.pub 2>/dev/null || :')
      const pin = key.trim().startsWith('ssh-ed25519 ') ? key.trim().split(/\s+/).slice(0,2).join(' ') : ''
      const raw = await local(command())
      return { v: 1, id, pin, cloud: binding()?.target || '', host: parse(raw).host }
    }
    if (message.id !== id) throw Error('目标已变化，请重新绑定')
    if (message.kind === 'icon') {
      const { pid, dark } = message
      if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0 || typeof dark !== 'boolean')
        throw Error('无效图标请求')
      const sources = parse(await local(command())).sources
      if (!sources.some(s => s.pid === pid)) throw Error('进程已结束')
      return (await local(iconCommand([pid], dark))).trim()
    }
    const { action, minutes, keep, at } = message
    if (message.kind !== 'power' || typeof action !== 'string' || !actions.includes(action as Action) ||
        typeof minutes !== 'number' || !DURATIONS.includes(minutes) || typeof keep !== 'boolean' ||
        (keep && action !== 'idle' && action !== 'screen') || typeof at !== 'number' ||
        !Number.isSafeInteger(at) || (action !== 'status' && Math.abs(Date.now() - at) > 15000))
      throw Error('无效或已过期的电源请求')
    return await local(command(action as Action, minutes, keep))
  })
}

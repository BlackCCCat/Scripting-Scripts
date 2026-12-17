import { NavigationStack, List, Section, Image, Button, SecureField, Text, TextField, VStack, useState } from 'scripting'
import { ipv4, paired, validMac, type Mac } from './pair'

const slot = 'awake.ssh.v2'
type Login = { tail: string; user: string; password: string }
type Config = Login & { mac: Mac }
let line = '尚未连接'
export function route(): string { return line }

function problem(c: Login): string {
  if (!ipv4(c.tail) || !/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(c.tail)) return '请输入 Tailscale IPv4（100.64–100.127）。'
  if (typeof c.user !== 'string' || !c.user || /[\s\0]/.test(c.user)) return '请输入 Mac 账户短名称。'
  if (typeof c.password !== 'string' || !c.password || c.password.includes('\0')) return '请输入登录密码。'
  return ''
}
function load(): Config | null {
  try {
    const c = JSON.parse(Keychain.get(slot, { synchronizable: false }) ?? 'null')
    return c && validMac(c.mac) && !problem(c) ? c : null
  } catch { return null }
}
export function configured(): boolean { return load() !== null }

async function close(client: SSHClient) {
  try { await client.close() } catch { /* Never mask execution result. */ }
}

// SDK has no connect cancellation. A late client can only be closed.
function bounded(pending: Promise<SSHClient>, ms: number): Promise<SSHClient> {
  return new Promise((resolve, reject) => {
    let expired = false
    const timer = setTimeout(() => { expired = true; reject(Error('连接超时')) }, ms)
    pending.then(client => {
      clearTimeout(timer)
      if (expired) void close(client)
      else resolve(client)
    }, error => { clearTimeout(timer); reject(error) })
  })
}

async function run(c: Config, latest: Mac | null, command: string,
  connect: (host: string, pin: string) => Promise<SSHClient>): Promise<string> {
  const mac = latest?.hostKey === c.mac.hostKey ? latest : c.mac
  let client: SSHClient | undefined
  for (const host of new Set([mac.name, ...mac.ips, c.tail])) {
    const tail = host === c.tail
    const label = `${tail ? 'Tailscale' : '局域网'} · ${host}`
    line = '连接中 · ' + label
    try {
      client = await bounded(connect(host, c.mac.hostKey), tail ? 12000 : 2500)
    } catch { continue }
    line = label
    break
  }
  if (!client) {
    line = '连接失败'
    throw Error('局域网和 Tailscale 均未连接，请检查网络、SSH 主机公钥和登录凭据。')
  }
  // No retry beyond this point, even if the transport loses the response.
  try {
    return await client.executeCommand(command, { encoding: 'utf8', includeStderr: true, inShell: false })
  } finally { await close(client) }
}

export async function remote(command: string): Promise<string> {
  if (!command.trim() || command.includes('\0')) throw Error('命令不能为空或包含 NUL。')
  const c = load()
  if (!c) throw Error('SSH 未配置或本机钥匙串不可用。')
  return run(c, paired(), command, (host, pin) => SSHClient.connect({
    host, port: 22, trustedHostKeys: [pin], reconnect: 'never',
    authenticationMethod: SSHAuthenticationMethod.passwordBased(c.user, c.password)
  }))
}

export function RemoteSettings({ onSaved,onClose }: { onSaved: () => void; onClose?:()=>void }) {
  const [form, setForm] = useState<Login>(() => {
    const c = load()
    return { tail: c?.tail ?? '', user: c?.user ?? '', password: '' }
  })
  const [message, setMessage] = useState('')
  const saved = load()?.mac
  const cloud = paired()
  const mac = cloud ?? saved
  const changed = saved && cloud && saved.hostKey !== cloud.hostKey
  const edit = (field: keyof Login) => (value: string) => {
    setMessage('')
    setForm(old => ({ ...old, [field]: value }))
  }
  function save() {
    const login = { ...form, tail: form.tail.trim(), user: form.user.trim() }
    const error = problem(login)
    if (error) return setMessage(error)
    const current = paired() ?? saved
    if (!current) return setMessage('请先在 Mac 发布并等待 iCloud 钥匙串同步。')
    if (current.hostKey !== mac?.hostKey) return setMessage('配对信息已更新，请核对后再次保存。')
    try {
      if (!Keychain.set(slot, JSON.stringify({ ...login, mac: current }), {
        synchronizable: false, accessibility: 'unlocked_this_device'
      })) return setMessage('钥匙串写入失败。')
    } catch { return setMessage('钥匙串不可用。') }
    line = '尚未连接'
    setForm({ ...login, password: '' })
    setMessage('已保存到本机，尚未测试连接。')
    onSaved()
  }
  const [step,page]=useState(0)
  function go(n:number){setMessage('');void withAnimation(()=>page(n))}
  function next(){
    if(!step){if(!mac)return setMessage('请先在 Mac 打开 Awake 并刷新，再重新检查。');go(1);return}
    if(step===1){const issue=problem({tail:form.tail.trim(),user:'user',password:'pass'});if(issue)return setMessage(issue);go(2);return}
    save()
  }
  return <NavigationStack><List navigationTitle={['确认设备','备用网络','登录 Mac'][step]} toolbar={{cancellationAction:<Button title={step?'上一步':'取消'} action={()=>step?go(step-1):onClose?.()}/>}}>
    <Section><VStack padding={16} spacing={12} frame={{maxWidth:Infinity}}>
      <Image systemName={['laptopcomputer','network','person.crop.circle'][step]} font="largeTitle" foregroundStyle="blue" frame={{width:72,height:72}} background="rgba(0,122,255,0.1)" clipShape="circle"/>
      <Text font="headline">{mac?.displayName||(mac?'已配对的 Mac':'等待 Mac 同步')}</Text>
      <Text font="caption" foregroundStyle="secondaryLabel">{`第 ${step+1} 步，共 3 步`}</Text>
    </VStack></Section>
    {step===0?<Section><Text>{cloud?'配对信息来自 iCloud 钥匙串':saved?'正在使用本机保存的配对信息':'在 Mac 运行 Awake，两端需开启 iCloud 钥匙串。'}</Text><Button title="重新检查配对" action={()=>setMessage(paired()?'已读取最新配对信息。':'暂未收到新的配对信息。')}/></Section>:null}
    {step===1?<Section header={<Text>Tailscale IPv4</Text>} footer={<Text>优先使用局域网。只有局域网不可达时，才使用此地址。</Text>}><TextField title="100.x.x.x" keyboardType="numbersAndPunctuation" value={form.tail} onChanged={edit('tail')}/></Section>:null}
    {step===2?<Section header={<Text>账户名称</Text>}><TextField title="Mac 登录短名称" autocorrectionDisabled textInputAutocapitalization="never" value={form.user} onChanged={edit('user')}/></Section>:null}
    {step===2?<Section header={<Text>登录密码</Text>} footer={<Text>仅存入此 iPhone 的钥匙串，不随 iCloud 同步。</Text>}><SecureField title="输入 Mac 密码" value={form.password} onChanged={edit('password')}/></Section>:null}
    {changed?<Text foregroundStyle="orange">{`主机公钥已变化，请核对：\n${cloud.hostKey}`}</Text>:null}
    {message?<Text font="callout">{message}</Text>:null}
    <Section><Button action={next}><Text bold frame={{maxWidth:Infinity,minHeight:44}}>{step<2?'继续':changed?'确认更换公钥并连接':'保存并连接'}</Text></Button></Section>
  </List></NavigationStack>
}

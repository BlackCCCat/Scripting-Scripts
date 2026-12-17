# Awake · 单台 Mac 配对

两端使用同一 Apple 账户、开启 iCloud 钥匙串并运行同一个 Awake 脚本。SDK 的 Storage 仅本机；Keychain.get/set 均传 synchronizable:true 才能同步。仅在目标 Mac 发布，多台发布会覆盖同一条记录。

## Mac

开启远程登录，允许目标用户通过系统 SSH 22 端口使用密码登录。允许 Scripting 使用 Shell。在 Mac 主应用读完状态后调用，发布错误可单独提示，不影响已读取的状态：

```ts
import { publish } from './services/pairing'
// 在异步 Mac 分支内
await publish()
```

`publish(): Promise<void>` 读取 LocalHostName、en 接口最多三个 RFC1918 IPv4 和 `/etc/ssh/ssh_host_ed25519_key.pub`（去注释），仅变更时写 `awake.mac.v1`。无私网地址时仍发布 .local 和公钥。不读私钥。写入成功不代表另一端已同步。

## iPhone

允许本地网络访问；外网使用前请连接系统 Tailscale，保证能通过该 IP 到达同一个 macOS SSH 服务。不是 App 内 Tailscale 服务选择器。

```tsx
import SettingsView from './views/ios/SettingsView'
import { configured } from './services/credentials'
import { remote, route } from './services/ssh'
// 在原生 Form 内使用，refresh 是无参回调
<SettingsView
  onSaved={refresh}
/>
```

首次保存信任同账户同步的 Mac，请确认显示的名称。若尚未同步，稍后重新打开或再次保存。只输入 Mac 的 Tailscale IPv4（100.64.0.0/10）、账户短名称、密码。保存成功后回调；每次保存需重新输入密码。新配置及固定公钥写入 `awake.ssh.v2`，仅本机解锁时可读，不读取、删除或迁移旧 v1。`configured()` 只检查本机配置，不测试网络。

每次 `await remote(cmd)` 取同公钥的新地址，否则使用本机保存的地址和公钥。新公钥不会自动替换，必须在 Mac 核对后再确认保存。每条线路都用 `trustedHostKeys` 验证同一公钥，禁止自动重连。按 .local → 私网 IP（各 2.5 秒）→ Tailscale（12 秒）尝试建连；认证失败也可能产生多次登录尝试。超时后晚到的客户端只关闭。仅在建连阶段切换，原命令最多提交一次，返回合并的 UTF-8 输出。执行报错或失联不能证明未执行，调用方不要自动重试。刷新页面时读取 `route(): string` 获取本次运行最近的线路或状态，不是实时连接监视器。

## 非联网验证

内存模拟连接逻辑，使用虚构公钥、地址和客户端。检查 .local 成功、私网 IP 接替、Tailscale 接替、全部失败、云端换钥不覆盖、执行失败不重放、关闭异常和迟到连接清理。未调用真实 SSH、钥匙串或发布流程；同步时延、沙箱权限及主机协商仍需两端实测。

# 回环（Loopback）

回环用于配对 iOS 设备并为其他脚本共享连接，支持 Lockdownd 直连，以及基于 RP 配对的 WASM、Python CDTunnel、rsd-sdk 和原生 RSD 四种引擎。

配对凭据**只保存在回环脚本自己的 Keychain**。回环不会向其他脚本返回配对记录、私钥、PSK 或配对文件。

## 用户使用方式

直接从 Scripting 运行“回环”，即可打开配对页面。已有配对记录时，页面会显示当前记录和连接控制。页面支持 PIN 配对，以及配对文件的导入和导出。

「配对」页可在 **RP Pairing** 和 **Lockdownd** 两类记录间切换。默认显示当前连接方式对应的记录，手动切换配对标签不会改变连接方式。其他脚本请求配对时默认打开 RP。四种 RP 隧道引擎的设置独立保留。

导入时先离线验证整份文件，验证通过后才会询问是否覆盖。RP 需要主机标识、设备 UDID、设备 IRK 和配套的 Ed25519 密钥。Loopback 会签名并验签，也会检查可选的主机 IRK。旧版缺少这些必填字段的文件无法重新导入，已保存的记录不受影响。

Lockdownd 目前支持导入、查看摘要和移除。脚本在本地检查证书格式、有效期和主机私钥匹配情况。提供根证书时还会验证根、主机及设备证书的签名，以及可选的根私钥。没有根证书时无法核验签发者。离线验证不能确认设备仍信任该记录。

同一设备的复合 XML 或二进制 plist 文件（最大 2 MB）可以更新一类或两类记录。文件中任一部分无效或设备标识冲突时均不写入。两类记录分开保存在本脚本的钥匙串中，RP 导出文件不含 Lockdownd 内容。

**连接设置 → 连接方式 → Lockdownd 直连** 使用已保存的 Lockdownd 记录。可在首页点击「验证一次」确认设备信任。切换方式会保留原有 RP 引擎、回环来源、地址和端口。

**本机配对**（实验性）适用于有 Python 的 Scripting 版本，无需额外安装 Python 包。先开启开发者模式并断开现有隧道，进入「配对 → 本机配对」。等页面显示六位 PIN 后，打开「设置 → 隐私与安全性 → 开发者模式」，选择「与 Scripting回环配对」。部分系统入口在「开发者 → 配对」。按系统提示输入设备密码和 PIN。

若系统主机名为 `localhost`，进入配对页和开始本机配对时会分别通过 Bonjour 解析本机名称。请允许本地网络访问。局域网内可见随机命名的临时服务。预检完成后立即停止该服务，实际配对时保留到握手结束、取消或超时。日志只记录脱敏结果。预检通过后仍需点击「本机配对」并完成系统确认。

配对时临时使用「连接设置」中的保活方式，默认请求粗略定位（不读取坐标），定位不可用时尝试音频。无需开启长期隧道保活。PIN 显示在配对页面和灵动岛上，实时活动不可用时尝试发送通知。取消、离开配对页、握手结束或三分钟超时后停止发布并移除 PIN。Loopback 验证连接成功后才替换钥匙串记录。仍可导入已有记录。

已有配对记录后：

- `ensureTunnel` 需要时直接开启隧道。
- 已配对的设备不会因为开启隧道而打开页面。
- 直接运行 Loopback 会打开入口页面；已有配对时，由 `ScriptSession` 冷启动通常直接连接，不显示页面。
- 调用方可在 `ensureTunnel` 消息中传入 `minimizeAfterConnect: true`，连接成功后自动收起已打开的 Loopback 页面。
- 左上角 × 退出脚本，− 最小化并继续提供服务。在首页选择「RSD 连接方式」。连接后可以按名称或端口搜索「RSD 服务」，通过「连接测速」查看测速结果。「脚本接口」列出可调用的命令。
- 「连接设置 → 后台运行」里的「空闲自动退出」和「后台保活」默认关闭。自动退出可选 1、3、5、10 分钟，默认 1 分钟。隧道已连接且页面隐藏时开始计时。使用中的 WASM、Python 或 rsd-sdk 服务通道会阻止退出，最后一个通道关闭后重新计时。查询状态不会重置计时。原生 RSD 仅检查并释放回环自己的句柄。首页 Tab 到期只断开连接。
- 后台保活默认使用定位，也可选择音频。仅在开启保活且隧道已连接时申请所选资源，断开或退出时释放。定位模式仅申请粗略定位（单独保活时约 3 公里），不读取或保存坐标。其他普通定位请求可能改变系统实际使用的精度。iOS 仍可能暂停脚本，导致退出延迟。配对时的临时保活独立于这个开关。
- 脚本恢复运行时会先判断页面是否仍在显示。页面已关闭时重新打开；页面仍在显示时不会重复打开。
- 配对完成后可以最小化，其他脚本调用 `ensureTunnel` 后通过客户端取得自己的连接。
- `status` 和 `releaseTunnel` 不会额外展示页面。

页面底部可选择跟随系统、中文或英文。跟随系统时，中文以外的语言使用英文。

首页的「RSD 连接方式」默认为「自动」。首次按 WASM → Python → rsd-sdk → 原生 RSD 的顺序尝试可用方式。手动选择会保留到下次运行，失败时不切换。自动模式只在建立连接时切换，传输中不会更换隧道或重试安装。回退时重新验证配对并申请新端口。

- **WASM · smoltcp** 使用 `node:tls` 的 TLS 1.2 PSK 和内嵌在 `kit/wasm/stackBytes.ts` 的 smoltcp 模块处理隧道内 IPv6 TCP，无需安装 Python 包。要求当前脚本环境支持 WebAssembly 和 PSK 回调。「验证一次」可以测试完整握手。
- **Python · CDTunnel** 使用 Python OpenSSL 和 pmd_pytcp。首次缺包时会显示安装进度。
- **rsd-sdk · TypeScript** 通过 npm 包的 Scripting 适配器和 `openTunnel` 建立 TLS-PSK 与隧道内 IPv6 TCP 连接。复用回环的配对、RemoteXPC 握手和服务表，无需 Python 和 WebAssembly。依赖锁定为 `rsd-sdk@0.1.3`。选择此方式或自动连接轮到它时，回环先检查依赖。缺包时在脚本目录通过 `Shell.run` 运行 `npm install rsd-sdk@0.1.3`。安装页显示进度，验证加载成功后自动关闭，失败可重试。仅查询连接状态不会安装。
- **原生 RSD** 通过 `DeviceServices` 或旧版 `VPN.localDevVPN` 连接。挂载开发者镜像时请手动选择此项。

要比较本机性能，请在相同回环来源下分别选 WASM、Python 和 rsd-sdk，连接后各运行一次「连接测速 → 上传测速」，断开后切回「自动」。每种方式只保留当前 Scripting 版本最近一次完整上传且清理成功的平均速度。仅有一项成绩时优先使用该项，均无成绩时先试 WASM。切换网络环境后建议重新测速。

四种 RSD 引擎共用「连接设置」中的回环来源、地址和配对服务端口。进入「连接方式」选择「外部代理回环」或「Scripting 回环」。更改连接方式或设置前请先断开。配对后选择「连接并保持」即可查看 RSD 服务，并供其他脚本复用。「验证一次」在测试结束后释放测试连接。Python 模式还提供依赖检测。

在 WASM、Python 和 rsd-sdk 模式下，「隧道测速」通过已发现的 AFC 服务测量 TCP 建连和服务握手时间。缺少 AFC 时使用诊断服务，仅执行握手，不读取诊断数据。此测试不会重新发起 RemoteXPC 目录握手或刷新共享服务表。「上传测速」仅在手动点击时使用一条 AFC 连接写入 32 MiB 随机命名的临时文件，按每个 1 MiB 块收到写入确认的时间计算平均速度和单块峰值。测速结束后删除文件，异常中断时尝试重新连接清理。测速会占用一个服务通道和设备存储空间，建议避开安装或传输任务。

Python 转发器根据实际协商的发送 MSS 和上传流量选择读取上限。大分段连接累计读取 128 KiB 大块数据后可切换至 64 KiB 并启用 TCP_NODELAY。小分段和控制请求沿用 16 KiB，发送队列继续限制积压。测试结果包含 AFC 写入确认时间。

首页首次使用 Python 模式时自动检查 OpenSSL 和依赖。兼容性自检和建立新连接时也会检查。缺包时自动弹出安装页，按已就绪的包数显示进度。收起后可从首页「查看安装进度」重新查看，安装完成后自动关闭，失败可点「重试」。缺包时，回环通过 `Shell.run` 调用 `pip install`，按固定版本和 SHA-256 校验值安装到回环的私有目录，再用隧道的 Python 解释器验证导入。首次补齐依赖需要联网和 Shell 权限，后续可离线复用已安装的包或已校验的旧版缓存。WASM、rsd-sdk 与原生 RSD 无需安装 Python 包。

独立 Probe 的配对记录可以导出为文件并导入回环。开发者镜像的下载与缓存适用于所有连接方式，挂载需要原生 RSD。

## ScriptSession 服务

回环通过 `ScriptSession.serve` 注册一个串行公共服务。命令和返回值均为 JSON：

| 命令 | 结果 | 是否打开 UI |
| --- | --- | --- |
| `status` | `paired`、`tunnel_open` 或 `not_paired` | 从不打开 |
| `ensureTunnel` | 确保回环自己的隧道句柄可用 | 只有没有配对记录时打开配对页 |
| `releaseTunnel` | 释放回环自己的句柄 | 从不打开 |
| `listServices` | 返回服务名到端口的映射，`refresh: true` 可刷新目录 | 从不打开 |
| `openServiceChannel` | 按已公布的服务名或端口取得连接信息，由客户端处理 | 从不打开 |

`status` 和 `ensureTunnel` 返回 `backend`（`native` 或 `python`），连接成功时还包含 `sessionId`。`engine` 标识实际引擎（`wasm`、`python`、`sdk`、`native`）。为兼容已有客户端，WASM、Python 和 rsd-sdk 的 `backend` 均为 `python`，使用一次性本机通道，Loopback 退出或释放会话时关闭。普通调用方只需关闭自己的客户端句柄。

### IPA Tool 与设备服务客户端

需要设备服务的脚本请一起复制 `client/` 中的三个文件。用 `attachDeviceTunnel(state)` 接收 `ensureTunnel` 的结果，保留本次的 `backend`、`sessionId` 和 `plistChannel`。每个操作独立创建并关闭自己的句柄。`connect` 支持字节和 Data 读写，`openSession(plist)` 需要能构建二进制 plist、解析 XML 和二进制 plist 的编解码器。

原生模式直接使用 Scripting 的 RSD 会话。WASM、Python 和 rsd-sdk 模式通过一次性本机通道访问设备，优先使用 `DeviceServices.connect` 和宿主的 AFC 上传。缺少该 API 时，使用脚本实现的分块 AFC 上传，仅按原文件字节传输，不转换 ZIP 中的 LZFSE 条目。流式安装使用独立的控制和数据连接。安装结果未知时，请先核对手机上的安装状态，避免重复提交。

以下示例仅适用于需要 `DeviceServices.openRSDSession` 的原生服务。

```ts
import { attachNativeLoopbackTunnel } from "./kit/loopback";
async function main() {
  const state = await ScriptSession.call<{
    status: "paired" | "tunnel_open" | "not_paired" | "error";
    backend?: "native" | "python";
    ready?: boolean;
    message?: string;
  }>({
    name: "Loopback",
    message: { command: "ensureTunnel" },
    timeout: 180000,
  });

  if (state.status !== "tunnel_open" || state.ready !== true) {
    throw new Error(state.message ?? `回环未就绪：${state.status}`);
  }

  // 返回值只是确认；B 要取得自己的原生句柄。
  if (state.backend === "python") throw new Error("此示例需要原生 RSD");
  const tunnel = await attachNativeLoopbackTunnel();
  if (!tunnel) throw new Error("隧道在 B attach 前已不可用");

  try {
    const services = await tunnel.listServices({ refresh: true });
    const name = "com.apple.mobile.diagnostics_relay.shim.remote";
    if (!services.some(service => service.name === name)) {
      throw new Error(`找不到服务：${name}`);
    }

    const session = await DeviceServices.openRSDSession(tunnel);
    try {
      const service = await session.openService({ serviceName: name });
      try {
        await service.connection.writePlist({
          Request: "IORegistry",
          EntryClass: "IOPMPowerSource",
        });
        const response = await service.connection.readPlist({ timeout: 30000 });
        if (response === null) throw new Error("设备在返回响应前关闭了服务");
        console.log(response);
      } finally {
        await service.close();
      }
    } finally {
      await session.close();
    }
  } finally {
    // B 只释放 B 自己的句柄，正常清理不要调用 releaseTunnel。
    await tunnel.close();
  }
}

void main().catch(console.error);
```

项目中的 `client/loopback.ts` 可复制到其他脚本：

```ts
import {
  attachLoopbackTunnel,
  loopbackStatus,
  openLoopback,
} from "./kit/loopback";

let state = await loopbackStatus();
if (state.status !== "tunnel_open") state = await openLoopback();
if (state.status !== "tunnel_open") throw new Error(state.message ?? state.status);

const tunnel = await attachLoopbackTunnel(state);
if (!tunnel) throw new Error("回环隧道不可用");
try {
  console.log(await tunnel.listServices());
} finally {
  await tunnel.close();
}
```

## 所有权与清理

回环拥有它创建或 attach 的句柄。其他脚本拥有自己通过 `attachRSDTunnel()` 获取的句柄。

- B 用 `service.close()` 关闭服务连接。
- B 用 `session.close()` 关闭自己的 RSD session。
- B 用 `tunnel.close()` 释放自己的隧道句柄。
- B 的正常清理不要调用回环的 `releaseTunnel`。
- 只有明确要求回环释放自己的句柄时，才调用 `releaseTunnel`。
- 关闭一个句柄不会关闭其他脚本的句柄。
- 所有连接关闭后，最后一个原生句柄释放时底层隧道会自动回收。

`ScriptSession.call` 超时不会撤销回环已经接受的工作。`ScriptSession.serve` 的回调是串行的，多个并发 `ensureTunnel` 会排队并复用同一个 ready 句柄。

## 安全边界

配对记录包含私密凭据，只保存在回环脚本的 Keychain，由回环自己的配对和隧道模块使用。其他脚本通过统一客户端接入，无需配对数据。

shared Storage 可以保存非敏感的连接设置和隧道占用提示，但不得保存配对凭据。

## 文件结构

- `index.tsx`：UI 入口和 ScriptSession 服务。
- `core/i18n.ts`：语言选择和双语辅助函数。
- `client/loopback.ts`：其他脚本使用的 ScriptSession/attach 封装。
- `core/pairing.ts`：仅 Keychain 的配对存储及导入导出。
- `kit/session.ts`：配对、隧道创建和原生 RSD 服务发现。
- `kit/hub.ts`：回环唯一持有的设备会话。
- `pages/`：配对、自检、设置和通用 UI。

英文文档见 [README.md](README.md)。

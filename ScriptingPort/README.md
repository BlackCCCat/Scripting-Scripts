# ScriptingPort

在 iPhone 上用 Scripting 选点、更新模拟位置和恢复真实定位。ScriptingPort 通过 SSH 调用 Mac 上的 [Teleport CLI](https://github.com/BlackCCCat/Teleport)，由 Mac 向已配对的 iPhone 发送定位指令。模拟期间请让 Mac 保持开机、唤醒，并能连接目标手机。无需打开 Teleport 图形界面。

**首次使用建议先用 USB 连接 iPhone 和 Mac，让两台设备接入同一局域网。** 先在 Mac 终端确认 CLI 能连接手机，再配置 ScriptingPort。完成后可以拔线测试 Wi‑Fi，异地使用另见下方的 RemotePairing 配置。

| 连接方向 | 用途 | 可选方式 |
| --- | --- | --- |
| iPhone 到 Mac | ScriptingPort 登录 Mac 并执行命令 | 局域网、Scripting Tailscale、Tailscale |
| Mac 到 iPhone | Teleport 连接设备并控制位置 | USB、同网 Wi‑Fi、按地址连接 RemotePairing（需 CLI 支持） |

## 1. 在 Mac 上安装 Teleport CLI

以下操作都在 **Mac 终端**中完成。请使用以后要通过 SSH 登录的同一个 macOS 账户，配对记录、模拟会话和收藏都与该账户有关。

### 准备 Python 环境

先运行 `git --version` 和 `python3 --version`。缺少 Git 时可运行 `xcode-select --install`，缺少 Python 时可安装 [Python 3](https://www.python.org/downloads/macos/)。下面使用 Python 3.12 和 [pymobiledevice3 11.75.0](https://pypi.org/project/pymobiledevice3/11.75.0/) 作为配置示例。

```sh
mkdir -p "$HOME/.teleport" "$HOME/.local/bin"
python3 -m venv "$HOME/.teleport/scriptingport-venv"
"$HOME/.teleport/scriptingport-venv/bin/python" -m pip install "pymobiledevice3==11.75.0"
```

### 安装命令行工具

首次安装可直接执行以下两条命令。第一条把仓库下载到当前用户的主目录下，第二条在脚本默认查找的位置创建软链接。

```sh
git clone https://github.com/BlackCCCat/Teleport.git "$HOME/.teleport/Teleport"
ln -s "$HOME/.teleport/Teleport/bin/teleport" "$HOME/.local/bin/teleport"
```

**已经安装 Teleport CLI 的用户**可以跳过这两条命令。若提示 `File exists`，先用 `ls -l ~/.local/bin/teleport` 检查现有链接。已有仓库也可以直接在手机端填写其中 `scripts/teleport_cli.py` 的绝对路径。使用软链接时请保留源仓库。

为方便后续检查，在当前终端定义一个临时命令。重新打开终端后需要再执行一次。如果 CLI 装在其他位置，请同步调整第二个路径。

```sh
tp() {
  "$HOME/.teleport/scriptingport-venv/bin/python" "$HOME/.local/bin/teleport" "$@"
}
tp --help
```

看到 `devices`、`connect`、`set`、`status`、`clear` 等子命令就可以继续。`tp` 只用于下文的终端示例，手机端填写实际文件路径。

## 2. 让 Mac 识别 iPhone

1. 用支持数据传输的 USB 线连接 iPhone 和 Mac。解锁手机，在访达中选择这台 iPhone，按提示在两端确认「信任」。
2. 在 iPhone「设置 → 隐私与安全性 → 开发者模式」中开启开发者模式，按提示重启并确认。若没有此选项，先将设备连接到 Mac 上的 Xcode 完成开发设备配对。
3. 在 Mac 终端运行以下命令，找到 `type` 为 `physical` 的目标设备，复制它的 `id`。

```sh
tp devices --json
```

把下面引号里的文字替换成刚复制的设备 ID。后续示例沿用这个变量。

```sh
iphone_id="替换为目标设备的 id"
tp connect --device "$iphone_id" --json
tp status --json
```

`connect` 返回 `"connected": true` 表示 Mac 已成功连接该设备的定位服务。还没有启动模拟时，`status` 返回空数组 `[]` 属于正常情况。

**改用同网 Wi‑Fi** 时，先保持 USB 连接，在访达中选择 iPhone，进入「通用」，勾选「连接 Wi‑Fi 时显示此 iPhone」并点「应用」。拔线后让两台设备保持同网，解锁手机，再运行上面的 `devices` 和 `connect`。确认列表中目标设备的 `transport` 为 `Wi-Fi`。[Apple 的访达 Wi‑Fi 设置说明](https://support.apple.com/zh-cn/102471)

## 3. 在 Mac 上开启 SSH 远程登录

1. 打开「系统设置 → 通用 → 共享」，开启「远程登录」。
2. 点击「远程登录」旁的信息按钮，在「允许访问」中确认包含安装 CLI 的账户。选择「仅这些用户」时，将该账户加入列表。
3. 在终端查看登录用户名、局域网主机名和 SSH 主机指纹。

```sh
whoami
scutil --get LocalHostName
ssh-keygen -E sha256 -lf /etc/ssh/ssh_host_ed25519_key.pub
```

- **用户名**填 `whoami` 的输出，密码填这个 macOS 账户的登录密码。
- **Mac 地址**可用第二条命令输出的名称加 `.local`，例如 `MacBook-Pro.local`。也可以在「系统设置 → 网络」查看 Mac 的局域网 IP。默认 SSH 端口为 `22`。
- **SSH 指纹**用于首次确认服务器身份。保存时核对手机弹窗中的 `SHA256` 值，匹配后点「信任此 Mac」。若使用其他主机密钥算法，可运行下方命令列出各算法的指纹。

```sh
for key in /etc/ssh/ssh_host_*_key.pub; do
  ssh-keygen -E sha256 -lf "$key"
done
```

如果指纹都不匹配，先检查连接地址和端口。手动填写「主机公钥」时使用对应 `.pub` 文件的完整内容。局域网和系统 Tailscale 的登录密码保存在 iPhone 钥匙串中。[Apple 的远程登录设置说明](https://support.apple.com/zh-cn/guide/mac-help/mchlp1066/mac)

## 4. 在 iPhone 上配置 ScriptingPort

在 Scripting 中打开 ScriptingPort，点地图右上角齿轮，进入「连接设置」。首次使用时按提示允许本地网络访问和 Shell 调用。读取当前位置还需要定位权限。

### 选择连接 Mac 的方式

| 连接方式 | 手机端设置 |
| --- | --- |
| 局域网 | 点「扫描局域网」，选择 Mac，填用户名和密码。也可以展开「高级 SSH 设置」手动填写地址和端口。 |
| Scripting Tailscale | 在 Scripting「更多 → 开发 → 应用内 Tailscale」中登录并连接，选择相应连接，进入「服务认证」，保存 Mac 的 SSH 地址、端口、用户名和密码或私钥。回到脚本点「选择已保存的 SSH 服务」，选择连接和服务。 |
| Tailscale | 让 Mac 和 iPhone 的系统 Tailscale 在线，填 Mac 的 Tailnet IP 或 MagicDNS 名称，以及 Mac 用户名和密码。 |

**扫描不到 Mac 时**，先手动填写地址。若希望通过扫描发现 Mac，可以在 Mac 另开一个终端窗口广播现有的 SSH 服务。使用自定义 SSH 端口时，将 `22` 改为实际端口。

```sh
dns-sd -R "$(scutil --get ComputerName)" _scripting._tcp local 22 app=scriptingport
```

保持窗口打开，回到手机重新扫描。保存成功后可按 `Control-C` 停止广播。广播只用于发现 Mac，远程登录仍需保持开启。

### 填写 CLI 路径并选择目标

展开「Teleport CLI 高级设置」，按第 1 节的安装方式填写下面两项。路径都指向 Mac 上的文件。

| 字段 | 填写内容 |
| --- | --- |
| 路径 | `~/.local/bin/teleport` |
| Python | `~/.teleport/scriptingport-venv/bin/python` |

显式填写 Python 可以让 SSH 使用刚装好依赖的环境。自定义路径支持 `~/` 开头的路径和绝对路径，输入时无需加引号。

1. 首次使用从 GitHub 下载的 CLI 时，展开「目标 iPhone → 高级设备设置」，点「手动选择设备」。按名称和 ID 末尾 6 位选中第 2 节确认的 iPhone。CLI 能返回机型和系统版本时，也可以保留「自动识别本机」。
2. 首次手动选设备或保存连接时，如果弹出 SSH 信任提示，按第 3 节核对指纹。
3. 点「保存」返回地图，再点齿轮里的「检测连接」。看到目标设备名称和「已连接」后，即可开始模拟。

> **版本说明**　核对过的 [Teleport 公开版 a7ad4d4](https://github.com/BlackCCCat/Teleport/blob/a7ad4d4932974f96a78b2fa9bf177b6403ee0d17/scripts/teleport_cli.py) 支持 USB 和同网 Wi‑Fi。该版本的设备列表缺少 `hardware_model`，也没有 `pairings`、`--remote-pairing-host` 和 `clear --session-id`。使用这个版本时请手动选设备，并在地图内恢复定位。下文的异地连接和实时活动恢复需要支持相应参数的 CLI。

## 5. 模拟、更新和恢复位置

普通启动会自动定位。若 Mac 上已有模拟会话，脚本会尝试显示正在模拟的地点。通过系统分享打开脚本时，地图优先保留导入的地点。

| 操作 | 在地图上怎么做 |
| --- | --- |
| 选择地点 | 轻点地图或搜索地点。图层菜单可切换标准地图、卫星影像和混合地图，也可输入坐标、粘贴链接或从剪贴板导入。其他 App 可通过系统分享导入地点。 |
| 开始模拟 | 核对底卡的地点，把左端圆形箭头滑到最右侧。打开苹果地图确认位置。 |
| 更新位置 | 模拟中选择新地点，轻点右端出现的刷新按钮。 |
| 恢复定位 | 从右端滑到最左侧。即使右端显示刷新按钮，也可直接左滑恢复。恢复后脚本会请求新坐标，必要时可点右下角定位按钮。 |
| 查看会话 | 点齿轮里的「读取会话」。启动脚本或切换连接时也会自动读取 Mac 上的会话。 |
| 切换连接 | 保存两种以上可用连接后，在底卡选择连接方式。 |
| 管理地点 | 点星标收藏，点分享按钮分享或复制经纬度。「地点收藏」可重命名或删除本机收藏，打开时会自动读取 Mac 的 Teleport 收藏，下面是最近模拟记录。 |

**关闭脚本后，Mac 上的模拟会话仍可继续运行。** 结束时请主动恢复定位。若手机暂时无法操作，USB 或同网连接时也可以在第 2 节的终端中执行以下命令。

```sh
tp status --json
tp clear --device "$iphone_id"
```

开启实时活动后，锁屏和支持灵动岛的机型可显示模拟地点和时长。iOS 17 及以上的「恢复定位」按钮需要 CLI 支持 `clear --session-id`，并且手机仍能连接 Mac。可用 `tp clear --help` 检查该参数。

## 6. 通过 Tailscale 异地连接 iPhone（可选）

如果只想通过 Tailscale 登录 Mac，而目标 iPhone 仍通过 USB 或同网 Wi‑Fi 连接 Mac，完成前面的配置即可。**当目标手机也离开 Mac 所在的局域网时，Mac 还要能主动连接手机的 RemotePairing 服务。**

### 确认 CLI 支持按地址配对

```sh
tp --help
tp connect --help
```

检查第一条输出中有无 `pairings`，第二条中有无 `--remote-pairing-host` 和 `--remote-pairing-port`。缺少这些选项时，需要先使用包含相应功能的 Teleport CLI。单独升级 Python 包无法增加 CLI 子命令。

### 准备远程配对记录

先用 USB 连接并信任 Mac，在第 2 节的终端运行以下命令。最后一条在同网 Wi‑Fi 下查询 iPhone 广播的服务端口。

```sh
"$HOME/.teleport/scriptingport-venv/bin/python" -m pymobiledevice3 lockdown remotepairing --udid "$iphone_id" --pair
tp pairings --json
"$HOME/.teleport/scriptingport-venv/bin/python" -m pymobiledevice3 bonjour remotepairing
```

记录目标手机在 `tp pairings --json` 中的 `id` 和广播的端口。后续连接使用配对记录里的标识。[pymobiledevice3 隧道说明](https://doronz88.github.io/pymobiledevice3/master/guides/ios17-tunnels/)

### 检查双向连通性

1. 确认 iPhone 能通过 SSH 访问 Mac。要让 Mac 回连手机，可在 iPhone 上使用系统 Tailscale，并允许 Mac 访问手机的配对端口。仅配置 Scripting 内的 SSH 服务只能解决手机登录 Mac 这一步。
2. 在 Mac 终端填入 **iPhone 的 Tailnet IP**、配对标识和实际端口。脚本默认端口为 `49152`，以设备广播为准。

   ```sh
   phone_ip="替换为 iPhone 的 Tailnet IP"
   pair_id="替换为配对记录的 id"
   pair_port=49152
   tp connect --device "$pair_id" --remote-pairing-host "$phone_ip" --remote-pairing-port "$pair_port" --json
   ```

3. 测试成功后，在脚本的「高级设备设置」中打开「指定 RemotePairing 地址」，填写「iPhone 地址」「配对端口」和「配对标识」。若系统 Tailscale 地址和配对记录都能唯一匹配，也可让脚本自动识别。
4. 先在 iPhone 接入 Wi‑Fi 时验证，再测试蜂窝网络。蜂窝网络下能否首次建立连接取决于 iOS 配对服务的监听状态和网络可达性。

异地会话需要从 Mac 手动恢复时，沿用同一组远程参数。

```sh
tp clear --device "$pair_id" --remote-pairing-host "$phone_ip" --remote-pairing-port "$pair_port"
```

## 常见问题

| 现象 | 检查方法 |
| --- | --- |
| 终端能运行，脚本提示找不到文件或模块 | 对照第 4 节填写两条路径，确认 SSH 用户与安装用户一致。用 `ls -l ~/.local/bin/teleport` 检查软链接目标是否仍然存在。 |
| SSH 连接超时或被拒绝 | 确认 Mac 已唤醒、远程登录已开启、地址和端口正确，并检查网络是否允许手机访问 Mac 的 SSH 端口。 |
| 能登录 Mac，却找不到 iPhone | 在 Mac 上运行 `tp devices --json`。列表为空时先接 USB 解锁并确认信任。列表里有手机但自动识别失败时，手动选择目标设备。 |
| 已显示设备，但「检测连接」失败 | 在 Mac 上用同一设备 ID 运行 `tp connect --device "$iphone_id" --json`，检查开发者模式和 Python 依赖。异地连接请改用第 6 节的命令。 |
| 锁屏恢复失败 | 检查 `tp clear --help` 是否包含 `--session-id`，再回到地图左滑恢复，或用 Mac 终端执行对应的 `clear` 命令。 |

[Teleport 项目](https://github.com/BlackCCCat/Teleport) · [Teleport 中文说明](https://github.com/BlackCCCat/Teleport/blob/main/README.zh-CN.md) · [Tailscale 图标来源](https://tailscale.com/press)

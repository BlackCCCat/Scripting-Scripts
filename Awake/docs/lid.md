# Awake 合盖保活（可选，macOS）

在 Mac 上调用 `install()` 自动识别旧版。先关闭合盖保活，等待 active 消失，再一次授权升级。仅原用户、已知旧服务指纹、匹配的 plist 和权限且无待恢复标记时允许升级。已安装 v2 时只检查状态。也可在 Awake 目录审阅脚本后执行：

```sh
sudo /bin/sh helper/lid-install.sh install
```

安装固定的 `/Library/LaunchDaemons/local.awake.lid.plist` 和本机服务副本，不修改 sudoers。安装本身不会开启保活。

## 日常使用（无需 sudo，按需分别执行）

```sh
# 确认 /var/db/local.awake.lid/v2 是可见普通文件后，二选一：
# 不限时
touch /var/db/local.awake.lid/inbox/on-0
# 或定时两小时（Unix 秒，必须在未来且不超过 4 小时）
touch "/var/db/local.awake.lid/inbox/on-$(($(date +%s) + 7200))"
```

等待约 2 秒，确认激活再合盖：

```sh
cat /var/db/local.awake.lid/active  # 截止时间数字，0 表示不限时
pmset -g
```

关闭：

```sh
touch /var/db/local.awake.lid/inbox/off
```

- 基目录 root 0755，inbox 归安装时的 SUDO_UID，0700。服务只解析请求文件名，旧版裸 on 无效，不打开文件、不跟随请求链接、不执行用户内容。同轮 off 优先。active 是 root 创建的普通文件。
- 仅接通交流电且明确读到 SleepDisabled 0 时开启。先在 root 私有目录写入持久恢复标记。已为 1 或无法识别时不接管。请勿与其他修改此设置的工具并用。
- 每轮间隔 0.75 秒。拔电、关闭、定时到期（系统时间或单调时钟先到者）、服务重启或卸载时恢复；重复 on 不续期。整机断电后下次启动恢复，不重放旧请求。恢复失败保留标记，运行中的服务会重试。系统挂起、调度或 pmset 阻塞可能延迟响应。
- 此设置影响整机睡眠。保持通风，放入包中前务必关闭并确认 SleepDisabled 已恢复为 0。

## 卸载

```sh
sudo /bin/sh helper/lid-install.sh uninstall
```

若恢复失败，请检查 `pmset -g` 并重试卸载，不要手动删除私有标记。若 inbox 有其他文件，请由所属用户移走后重试。

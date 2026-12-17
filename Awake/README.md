# Awake

在 Mac 的 Scripting 中运行 Awake，允许 Shell 后，可在「工具 → 脚本集成 → 菜单栏脚本」添加快捷入口。选好时长后开启保持唤醒或屏幕常亮。已有会话时，时长偏好用于下一次启动。

- [iPhone 配对与 SSH](docs/ssh.md)：Mac 开启远程登录，手机优先使用局域网，备用线路需要 Tailscale 可达。已休眠的 Mac 不保证能连接。
- [可选合盖服务](docs/lid.md)：需要管理员授权，会改变全局休眠策略。仅在插电、通风条件下使用，远程关闭时可能失联。
- [更新日志](changelog.md)：内容变化后，每台设备首次打开面板时提示一次。

## 维护

根目录保留两个入口。`views/` 按平台组织，`components/` 提供共享展示，`hooks/` 管理交互状态，`services/` 负责电源控制和连接，`shared/` 存放类型、常量和主题。`helper/` 负责命令与安装。修改 `helper/lid-install.sh` 后须重新审查脚本并同步 `helper/installer.ts` 的 SHA-256 校验值。

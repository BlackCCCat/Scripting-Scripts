import { tr } from "../core/i18n";
import { Button, Image, Menu, ProgressView, useState } from "scripting";
import { describeError } from "../core/debug";
import { deviceHub } from "../kit/hub";
import { powerAction, type PowerAction } from "../kit/services";

interface PowerItem {
  action: PowerAction;
  title: string;
  systemImage: string;
  confirmTitle: string;
  confirmMessage: string;
}

const ITEMS: PowerItem[] = [
  {
    action: "Restart",
    get title() { return tr("重启") },
    systemImage: "arrow.clockwise",
    get confirmTitle() { return tr("重启这台设备？") },
    get confirmMessage() { return tr("正在进行的通话、录音、下载都会中断。重启后要先解锁一次，再回到 Scripting 重新连接。") },
  },
  {
    action: "Shutdown",
    get title() { return tr("关机") },
    systemImage: "power",
    get confirmTitle() { return tr("关闭这台设备？") },
    get confirmMessage() { return tr("关机后只能长按侧边按钮开机。") },
  },
  {
    action: "Sleep",
    get title() { return tr("睡眠（锁屏）") },
    systemImage: "moon.zzz",
    get confirmTitle() { return tr("让屏幕睡眠？") },
    get confirmMessage() { return tr("效果和按一下侧边按钮一样。锁屏后隧道会断开，回来要重新连接。") },
  },
];

export function PowerMenu({ enabled }: { enabled: boolean }) {
  const [busy, setBusy] = useState(false);

  async function run(item: PowerItem) {
    const session = deviceHub.current;
    if (!enabled || !session || busy) return;
    setBusy(true);
    try {
      const ok = await Dialog.confirm({ title: item.confirmTitle, message: item.confirmMessage, confirmLabel: item.title });
      if (!ok) return;
      if (deviceHub.current !== session) throw new Error(tr("连接已变化，请重新确认。"));
      await powerAction(session, item.action);
      if (deviceHub.current === session) await deviceHub.disconnect();
    } catch (failure) {
      await Dialog.alert({ title: tr("{0}失败", item.title), message: describeError(failure) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Menu
      label={busy ? <ProgressView /> : <Image systemName="power" />}
      accessibilityLabel={tr("电源操作")}
      disabled={!enabled || busy}
    >
      {ITEMS.map(item => (
        <Button
          key={item.action}
          title={item.title}
          systemImage={item.systemImage}
          role={item.action === "Sleep" ? undefined : "destructive"}
          action={() => void run(item)}
        />
      ))}
    </Menu>
  );
}

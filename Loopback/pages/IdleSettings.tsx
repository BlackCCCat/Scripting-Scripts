import { Panel } from "./Glass";
import { HStack, Spacer, Picker, Script, Text, Toggle, useEffect, useState } from "scripting";
import { tx } from "../core/i18n";
import { idleMinutes, idleOptions } from "../kit/idle";
import { configureIdle, idleState, observeIdle } from "../kit/lifecycle";

export function IdleSettingsSection() {
  const [, redraw] = useState(0);
  useEffect(() => observeIdle(() => redraw((n) => n + 1)), []);
  const { settings, failed } = idleState();
  const home = Script.env === "home_screen";
  const supported = typeof BackgroundKeeper !== "undefined" && typeof BackgroundKeeper.keepAlive === "function";
  const keepAliveEnabled = supported && settings.keepAlive;
  return (
    <Panel
      header={<Text>{tx("后台运行", "Background")}</Text>}
      footer={
        <Text foregroundStyle="secondaryLabel">
          {settings.enabled
            ? (home
                ? tx(
                    "离开首页后，空闲到期会断开隧道，保留首页。",
                    "When you leave Home, the tunnel disconnects after the idle period. Home stays available.",
                  )
                : tx("页面隐藏后，隧道持续空闲才会退出脚本。", "Loopback exits after the tunnel stays idle while the page is hidden.")) +
              "\n"
            : ""}
          {!supported
            ? tx("当前环境不支持后台保活。", "Background keep-alive is unavailable here.")
            : !keepAliveEnabled
              ? tx(
                  "开启后可在后台检测隧道是否空闲，可能增加耗电。",
                  "Keep-alive helps detect an idle tunnel in the background and may use more battery.",
                )
              : settings.keepAliveMode === "location"
                ? tx(
                    "通过粗略定位（约 3 公里）辅助后台空闲检测，不读取坐标。断开或退出后停止。",
                    "Coarse location (about 3 km) helps check for inactivity in the background. Loopback does not read coordinates. Stops on disconnect or exit.",
                  )
                : tx(
                    "通过后台音频辅助空闲检测，可能增加耗电。断开或退出后停止。",
                    "Background audio helps check for inactivity and may use more battery. Stops on disconnect or exit.",
                  )}
        </Text>
      }
    >
      <Toggle
        title={home ? tx("空闲自动断开", "Disconnect When Idle") : tx("空闲自动退出", "Exit When Idle")}
        value={settings.enabled}
        onChanged={(enabled) => configureIdle({ enabled })}
      />
      {settings.enabled ? (
        <HStack>
          <Text>{tx("空闲时长", "Idle Timeout")}</Text>
          <Spacer />
          <Picker
            pickerStyle="menu"
            labelsHidden
            title={tx("空闲时长", "Idle Timeout")}
            value={settings.minutes}
            onChanged={(value: number) => configureIdle({ minutes: idleMinutes(value) })}
          >
            {idleOptions.map((minutes) => (
              <Text key={minutes} tag={minutes}>
                {tx(minutes + " 分钟", minutes + (minutes === 1 ? " minute" : " minutes"))}
              </Text>
            ))}
          </Picker>
        </HStack>
      ) : null}
      <Toggle
        title={tx("后台保活", "Background Keep-Alive")}
        value={keepAliveEnabled}
        disabled={!supported}
        onChanged={(keepAlive) => configureIdle({ keepAlive })}
      />
      {keepAliveEnabled ? (
        <HStack>
          <Text>{tx("保活方式", "Keep-Alive Method")}</Text>
          <Spacer />
          <Picker
            pickerStyle="menu"
            labelsHidden
            title={tx("保活方式", "Keep-Alive Method")}
            value={settings.keepAliveMode}
            onChanged={(value: string) => configureIdle({ keepAliveMode: value === "audio" ? "audio" : "location" })}
          >
            <Text tag="location">{tx("定位", "Location")}</Text>
            <Text tag="audio">{tx("音频", "Audio")}</Text>
          </Picker>
        </HStack>
      ) : null}
      {failed && keepAliveEnabled ? (
        <Text font="footnote" foregroundStyle="systemOrange">
          {settings.keepAliveMode === "location"
            ? tx("定位保活不可用，请检查定位权限或改用音频。", "Location keep-alive unavailable. Check location access or choose Audio.")
            : tx("音频保活暂时不可用，回到前台时会重试。", "Audio keep-alive unavailable. Loopback will retry in the foreground.")}
        </Text>
      ) : null}
    </Panel>
  );
}

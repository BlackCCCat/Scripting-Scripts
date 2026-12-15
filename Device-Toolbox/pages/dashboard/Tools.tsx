import { pageSurface, toolbarIcon } from "../appearance";
import type { Locale } from "../../core/language";
import { localized, tr, type Phrase } from "../../core/i18n";
import {
  Button, Divider, ForEach, HStack, Image, List, NamespaceReader, Section, Spacer, Text,
  VStack, useEffect, useObservable, useState, type Color,
} from "scripting";
import { AppsPage } from "../AppsPage";
import { BatteryPage } from "../BatteryPage";
import { BeepPage } from "../BeepPage";
import { ConfigProfilesPage } from "../ConfigProfilesPage";
import { EventsPage } from "../EventsPage";
import { HomeScreenPage } from "../HomeScreenPage";
import { InfoPage } from "../InfoPage";
import { LowLevelPage } from "../LowLevelPage";
import { ProfilesPage } from "../ProfilesPage";
import { SignCheckPage } from "../SignCheckPage";
import {
  ContainersPage, CoreDevicePage, DeveloperPage, FilesPage, InstallPage, InstrumentsPage,
  LogPage, PerformancePage, ProcessPage, ProfileManagerPage, SpringBoardPage, TransferPage,
} from "../../sdk/ToolPage";

import { canFavorite, favoriteIDs } from "./shortcuts";
import { deviceName } from "./DeviceArt";
import { useLanguage } from "../useLanguage";
import { ZoomLink, zoomSource, zoomTransition } from "./ZoomLink";

const tools = {
  info: { title: "设备信息", detail: "型号、存储与序列号", icon: "iphone", color: "systemBlue", page: InfoPage },
  battery: { title: "电池健康", detail: "容量、温度与充电曲线", icon: "battery.100percent", color: "systemGreen", page: BatteryPage },
  sysmon: { title: "实时性能", detail: "CPU 与内存实时曲线", icon: "waveform.path.ecg", color: "systemRed", page: PerformancePage },
  processes: { title: "进程占用", detail: "按 CPU 或内存占用排序", icon: "chart.bar.fill", color: "systemIndigo", page: ProcessPage },
  files: { title: "文件管理", detail: "浏览、预览与传输设备文件", icon: "folder.fill", color: "systemBlue", page: FilesPage },
  containers: { title: "应用容器", detail: "访问应用共享的文稿和目录", icon: "shippingbox.fill", color: "systemOrange", page: ContainersPage },
  installer: { title: "应用安装", detail: "安装 IPA、查找和卸载应用", icon: "square.and.arrow.down.fill", color: "systemGreen", page: InstallPage },
  transfer: { title: "传输测速", detail: "双向读写与文件校验", icon: "speedometer", color: "systemTeal", page: TransferPage },
  desktop: { title: "桌面与图标", detail: "屏幕方向、图标与壁纸预览", icon: "apps.iphone", color: "systemPurple", page: SpringBoardPage },
  manage: { title: "描述文件管理", detail: "安装、移除和检查权限", icon: "doc.badge.gearshape", color: "systemBlue", page: ProfileManagerPage },
  developer: { title: "开发者镜像", detail: "个性化信息、挂载和卸载", icon: "externaldrive.fill", color: "systemIndigo", page: DeveloperPage },
  logs: { title: "日志与通知", detail: "系统日志、崩溃报告与通知", icon: "doc.text.magnifyingglass", color: "systemGray", page: LogPage },
  instruments: { title: "DVT 仪器箱", detail: "截图、模拟定位、进程与诊断", icon: "wrench.and.screwdriver.fill", color: "systemOrange", page: InstrumentsPage },
  coredevice: { title: "CoreDevice XPC", detail: "设备状态、应用与进程", icon: "cpu", color: "systemTeal", page: CoreDevicePage },
  events: { title: "系统事件", detail: "查看实时系统事件", icon: "bolt.fill", color: "systemOrange", page: EventsPage },
  hardware: { title: "硬件与服务", detail: "硬件规格、硬件树、镜像与 RSD 服务", icon: "cpu.fill", color: "systemGray", page: LowLevelPage },
  apps: { title: "应用管理", detail: "版本、来源与占用空间", icon: "square.stack.3d.up.fill", color: "systemOrange", page: AppsPage },
  home: { title: "主屏布局", detail: "整理、备份与导出", icon: "square.grid.3x3.fill", color: "systemIndigo", page: HomeScreenPage },
  beep: { title: "通话录音提示音", detail: "查看提示音状态", icon: "speaker.slash.fill", color: "systemMint", page: BeepPage },
  profiles: { title: "签名到期", detail: "有效期与关联应用", icon: "calendar", color: "systemTeal", page: ProfilesPage },
  sign: { title: "签名检查", detail: "排查应用签名问题", icon: "checkmark.seal.fill", color: "systemPurple", page: SignCheckPage },
  config: { title: "配置描述文件", detail: "VPN、根证书与网页剪辑", icon: "doc.badge.gearshape.fill", color: "systemGray", page: ConfigProfilesPage },
} as const;

type ToolID = keyof typeof tools;
type Shortcut = { id: ToolID };
const groups: { title: Phrase; ids: ToolID[] }[] = [
  { title: "设备与监测", ids: ["info", "battery", "sysmon", "processes", "events", "hardware"] },
  { title: "应用与主屏", ids: ["apps", "installer", "home", "desktop", "beep"] },
  { title: "签名与配置", ids: ["profiles", "sign", "config", "manage"] },
  { title: "文件与传输", ids: ["files", "containers", "transfer"] },
  { title: "开发与诊断", ids: ["developer", "logs", "instruments", "coredevice"] },
];
const KEY = "devicekit_shortcuts_v1";

function shortcuts(): Shortcut[] {
  const saved = Storage.get<string[]>(KEY);
  return favoriteIDs(saved)
    .filter((id): id is ToolID => Object.prototype.hasOwnProperty.call(tools, id))
    .map(id => ({ id }));
}

function TileIcon({ name, color }: { name: string; color: Color }) {
  return (
    <Image
      systemName={name} font={18} fontWeight="semibold" foregroundStyle="white" accessibilityHidden
      frame={{ width: 34, height: 34 }}
      background={{ style: { color, gradient: true }, shape: { type: "rect", cornerRadius: 9 } }}
    />
  );
}

function toolTitle(id: ToolID, locale: Locale) {
  return id === "coredevice" ? tools[id].title : localized(tools[id].title, locale);
}

// Build the native label in the subscribing view, including the text inside NavigationLink.
function toolRow(id: ToolID, locale: Locale, options: { detail?: boolean; note?: string; disclosure?: boolean } = {}) {
  const { detail, note, disclosure = detail } = options;
  const tool = tools[id];
  return (
    <HStack key={`${id}-${locale}`} spacing={13} frame={{ minHeight: detail ? 60 : 40 }}>
      <TileIcon name={tool.icon} color={tool.color} />
      <VStack alignment="leading" spacing={2}>
        <Text foregroundStyle="label">{toolTitle(id, locale)}</Text>
        {detail ? <Text font="footnote" foregroundStyle="secondaryLabel">{localized(tool.detail, locale)}</Text> : null}
      </VStack>
      <Spacer minLength={2} />
      {note ? <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1}>{note}</Text> : null}
      {disclosure ? <Image systemName="chevron.right" font="footnote" fontWeight="semibold" foregroundStyle="tertiaryLabel" /> : null}
    </HStack>
  );
}

function ShortcutEditor() {
  const { locale } = useLanguage();
  const items = useObservable(shortcuts);
  const mode = useObservable(() => EditMode.inactive());
  const editing = mode.value.isEditing;
  useEffect(() => {
    const save = (rows: Shortcut[]) => Storage.set(KEY, rows.map(row => row.id));
    items.subscribe(save);
    return () => items.unsubscribe(save);
  }, [items]);
  const available = groups.flatMap(group => group.ids).filter(id => canFavorite(id) && !items.value.some(item => item.id === id));
  return (
    <List {...pageSurface()}
      navigationTitle={tr("编辑常用工具")} navigationBarTitleDisplayMode="inline"
      environments={{ editMode: mode }}
      toolbar={{
        topBarTrailing: (
          <Button
            {...toolbarIcon(editing ? tr("完成") : tr("编辑常用工具"), editing ? "checkmark" : "pencil")}
            action={() => mode.setValue(editing ? EditMode.inactive() : EditMode.active())}
          />
        ),
      }}
    >
      <Section header={<Text>{tr("常用工具")}</Text>} footer={<Text>{tr("向左轻扫移除，点右上角的铅笔可拖动排序。")}</Text>}>
        <ForEach data={items} editActions="all" builder={({ id }) => toolRow(id, locale)} />
      </Section>
      {available.length ? (
        <Section header={<Text>{tr("添加工具")}</Text>}>
          {available.map(id => (
            <Button key={id} action={() => items.setValue([...items.value, { id }])}>
              <HStack>
                {toolRow(id, locale)}
                <Image systemName="plus.circle.fill" foregroundStyle="systemGreen" />
              </HStack>
            </Button>
          ))}
        </Section>
      ) : null}
    </List>
  );
}

function AllTools({ health }: { health?: number | null }) {
  const { locale } = useLanguage();
  const [selected, setSelected] = useState<ToolID | null>(null);
  const Page = selected ? tools[selected].page : null;
  const [query, setQuery] = useState("");
  const term = query.trim().toLowerCase();
  const sections = groups.map(group => {
    const title = localized(group.title, locale);
    const ids = group.ids.filter(id => !term || [toolTitle(id, locale), localized(tools[id].detail, locale), title]
      .join(" ").toLowerCase().includes(term));
    return { title, ids };
  }).filter(section => section.ids.length > 0);

  return (
    <NamespaceReader>
      {namespace => (
        <VStack
          spacing={0}
          navigationTitle={tr("全部工具")} navigationBarTitleDisplayMode="inline"
          navigationDestination={{
            isPresented: selected !== null,
            onChanged: visible => { if (!visible) setSelected(null); },
            content: selected && Page ? (
              <VStack key={`${locale}-${selected}`} spacing={0} navigationTransition={zoomTransition(selected, namespace)}>
                <Page />
              </VStack>
            ) : <VStack />,
          }}
          toolbar={selected ? { topBarTrailing: [] } : {
            topBarTrailing: (
              <ZoomLink id="edit" namespace={namespace} label={tr("编辑常用工具")} destination={<ShortcutEditor />}>
                <Image systemName="star" />
              </ZoomLink>
            ),
          }}
        >
          <List {...pageSurface()}
            key={locale} listStyle="insetGroup"
            searchable={{ value: query, onChanged: setQuery, prompt: tr("搜索工具") }}
          >
            {sections.length ? sections.map(({ title, ids }) => (
              <Section key={title} header={<Text>{title}</Text>}>
                {ids.map(id => {
                  const note = id === "info" ? deviceName() : id === "battery" && health != null ? `${Math.min(100, health)}%` : undefined;
                  return (
                    <Button key={id} buttonStyle="plain" action={() => setSelected(id)}>
                      <VStack spacing={0} matchedTransitionSource={zoomSource(id, namespace)} contentShape="rect">
                        {toolRow(id, locale, { note, disclosure: true })}
                      </VStack>
                    </Button>
                  );
                })}
              </Section>
            )) : <Text foregroundStyle="secondaryLabel">{tr("没有找到匹配的工具")}</Text>}
          </List>
        </VStack>
      )}
    </NamespaceReader>
  );
}

export function QuickTools({ namespace, health }: { namespace: NamespaceID; health?: number | null }) {
  const { locale } = useLanguage();
  const [items, setItems] = useState(shortcuts);
  return (
    <VStack spacing={6} onAppear={() => setItems(shortcuts())}>
      <HStack spacing={8}>
        <Text font="title2" fontWeight="bold">{tr("常用工具")}</Text>
        <Spacer />
        <ZoomLink id="all" namespace={namespace} destination={<AllTools health={health} />} plain>
          <HStack spacing={5} foregroundStyle="systemBlue" frame={{ minHeight: 44 }}>
            <Text font="subheadline">{tr("全部工具")}</Text>
            <Image systemName="chevron.right" font="caption" fontWeight="semibold" />
          </HStack>
        </ZoomLink>
      </HStack>
      <VStack spacing={0} padding={{ horizontal: 18 }} background="secondarySystemGroupedBackground" clipShape={{ type: "rect", cornerRadius: 24 }}>
        {items.length ? items.map(({ id }, index) => {
          const Page = tools[id].page;
          return (
            <VStack key={`${locale}-${id}`} spacing={0}>
              {index ? <Divider padding={{ leading: 47 }} /> : null}
              <ZoomLink id={`quick-${id}`} label={toolTitle(id, locale)} namespace={namespace} destination={<Page />} plain>
                {toolRow(id, locale, { detail: true })}
              </ZoomLink>
            </VStack>
          );
        }) : (
          <ZoomLink id="add" namespace={namespace} destination={<ShortcutEditor />} plain>
            <Text foregroundStyle="systemBlue" frame={{ minHeight: 54, maxWidth: "infinity" }}>{tr("添加常用工具")}</Text>
          </ZoomLink>
        )}
      </VStack>
    </VStack>
  );
}

import { AppGrowthPage } from "./AppGrowthPage";
import { clearHistory, loadHistory, recordSizes } from "../kit/appGrowth";
import { AppRowIcon, useIconQueue, type IconQueue } from "./AppRowIcon";
import { fetchDeviceIcons, loadAllIcons } from "./deviceIcons";
import { useAppRows } from "./useAppRows";
import { pageSurface, toolbarIcon } from "./appearance";
import { tr } from "../core/i18n";
// 应用管理：自己装的 App，按占用空间或名称排，可搜索、按来源筛选、复制清单；详情页可卸载。

import {
  Button,
  HStack,
  Image,
  List,
  Menu,
  Navigation,
  NavigationLink,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
  useMemo,
  useEffect,
  useRef,
  useState,
  type Color,
} from "scripting";
import type { PlistDict } from "../kit/plist";
import { debugMessage, describeError } from "../core/debug";
import {
  entitlementHighlights,
  infoHighlights,
  SOURCE_LABEL,
  appListText,
  entitlementsOf,
  installTimes,
  readAppDetail,
  sinceText,
  urlSchemes,
  formatAge,
  isScriptingItself,
  loadSizeCache,
  readAppSizes,
  saveSizeCache,
  readAppInventory,
  sortApps,
  totalSize,
  uninstallApp,
  versionText,
  withSizes,
  type AppEntry,
  type AppSizes,
  type AppSort,
  type AppSource,
} from "../kit/apps";
import { findStoreLinks, genreName, shareText, type StoreLink } from "../kit/appStore";
import { deviceHub } from "../kit/hub";
import {
  findRowAction,
  loadRowActions,
  rowActionText,
  type RowActionId,
} from "../kit/rowActions";
import { flattenSorted, formatBytes, formatValue, readHomeLayout } from "../kit/services";
import { withKeepAlive } from "../utils/keepalive";
import { RawListPage } from "./RawListPage";
import { RowActionsPage } from "./RowActionsPage";
import { copyWithFeedback, TaskStateSection, useDeviceTask, ValueRow } from "./common";

const SOURCE_COLOR: Record<AppSource, Color> = {
  appStore: "secondaryLabel",
  testFlight: "systemBlue",
  development: "systemOrange",
  distribution: "systemPurple",
  other: "systemPink",
};

const SOURCES: AppSource[] = ["appStore", "testFlight", "development", "distribution", "other"];

function sizeText(app: AppEntry): string {
  return app.appSize === null && app.dataSize === null ? "—" : formatBytes(totalSize(app));
}

function AppRow({ app, icons, since }: { app: AppEntry; icons: IconQueue; since?: string }) {
  return (
    <HStack spacing={10}>
      <AppRowIcon icons={icons} id={app.bundleId} size={30} />
      <VStack alignment="leading" spacing={2}>
        {/* 显式给 label 色：多选时整行是 Button，不写的话名字会被染成按钮的蓝色 */}
        <Text foregroundStyle="label" lineLimit={1}>{app.name}</Text>
        <HStack spacing={4}>
          <Text font="caption" foregroundStyle={SOURCE_COLOR[app.source]}>
            {SOURCE_LABEL[app.source]}
          </Text>
          <Text font="caption" foregroundStyle="tertiaryLabel" lineLimit={1}>
            {since ? `· ${since}` : `· ${versionText(app)}`}
          </Text>
        </HStack>
      </VStack>
      <Spacer />
      <Text font="subheadline" foregroundStyle="secondaryLabel">
        {sizeText(app)}
      </Text>
    </HStack>
  );
}

function AppDetailPage({ app, icons, onUninstalled }: { app: AppEntry; icons: IconQueue; onUninstalled: (bundleId: string) => void }) {
  const dismiss = Navigation.useDismiss();
  const [working, setWorking] = useState("");
  const [message, setMessage] = useState("");
  const isSelf = isScriptingItself(app);
  /** undefined：还没查；null：查过，没有。点按钮才查，不进页就往外发请求。 */
  const [link, setLink] = useState<StoreLink | null | undefined>(undefined);
  const [looking, setLooking] = useState(false);
  const [linkError, setLinkError] = useState("");

  /** 整份 Info.plist（含 entitlements）。点了才查：一个 App 的回包就有几十 KB。 */
  const [detail, setDetail] = useState<PlistDict | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailError, setDetailError] = useState("");

  async function loadDetail() {
    if (loadingDetail) return;
    setLoadingDetail(true);
    setDetailError("");
    try {
      setDetail(await readAppDetail(await deviceHub.get(), app.bundleId));
    } catch (error) {
      setDetailError(tr("读取失败：{0}", describeError(error)));
    } finally {
      setLoadingDetail(false);
    }
  }

  async function lookUpLink() {
    if (looking) return;
    setLooking(true);
    setLinkError("");
    try {
      const found = await findStoreLinks([app.bundleId], { locale: Device.systemLocale });
      setLink(found.get(app.bundleId) ?? null);
    } catch (error) {
      setLinkError(tr("查询失败：{0}", describeError(error)));
    } finally {
      setLooking(false);
    }
  }

  async function uninstall() {
    if (working || isSelf) return;
    const ok = await Dialog.confirm({
      title: tr("卸载「{0}」？", app.name),
      message: tr("App 和它在本机的全部数据会一起删除，不能恢复。存在 iCloud 里的数据不受影响，以后可以重新下载。"),
      confirmLabel: tr("卸载"),
    });
    if (!ok) return;
    setWorking(tr("卸载中…"));
    setMessage("");
    try {
      await uninstallApp(await deviceHub.get(), app.bundleId, (percent) => setWorking(tr("卸载中 {0}%", percent)));
      onUninstalled(app.bundleId);
      dismiss();
    } catch (error) {
      setMessage(tr("卸载失败：{0}", describeError(error)));
    } finally {
      setWorking("");
    }
  }

  return (
    <List {...pageSurface()} navigationTitle={app.name} navigationBarTitleDisplayMode="inline" listStyle="insetGroup">
      <Section header={<Text>{tr("基本")}</Text>} footer={<Text foregroundStyle="tertiaryLabel">{tr("点一行或长按都能复制。")}</Text>}>
        <HStack spacing={12}>
          <AppRowIcon icons={icons} id={app.bundleId} size={52} />
          <VStack alignment="leading" spacing={2}>
            <Text fontWeight="medium" lineLimit={1}>{app.name}</Text>
            <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>{app.bundleId}</Text>
          </VStack>
          <Spacer />
        </HStack>
        <ValueRow label={tr("名称")} value={app.name} />
        <ValueRow label={tr("版本")} value={versionText(app)} />
        <ValueRow label="Bundle ID" value={app.bundleId} />
        <ValueRow label={tr("来源")} value={SOURCE_LABEL[app.source]} />
      </Section>

      <Section header={<Text>{tr("占用空间")}</Text>}>
        <ValueRow label={tr("安装包")} value={app.appSize === null ? "—" : formatBytes(app.appSize)} />
        <ValueRow label={tr("文稿与数据")} value={app.dataSize === null ? "—" : formatBytes(app.dataSize)} />
        <ValueRow label={tr("合计")} value={sizeText(app)} />
      </Section>

      <Section
        header={<Text>{tr("签名")}</Text>}
        footer={
          <Text foregroundStyle="tertiaryLabel">
            {tr("来源是按签名推断的：App Store 由 Apple 重签；TestFlight 带测试标记；开发签可调试；企业 / Ad Hoc 用分发证书。 对不上的归为「其他签名」。")}</Text>
        }
      >
        <ValueRow label={tr("证书")} value={app.signer || "—"} />
        <ValueRow label="Team ID" value={app.teamId || "—"} />
        <ValueRow label="App ID" value={app.appIdentifier || "—"} />
      </Section>

      <Section
        header={<Text>{tr("配置")}</Text>}
        footer={
          <Text foregroundStyle={detailError ? "systemRed" : "tertiaryLabel"}>
            {detailError || tr("读整份 Info.plist 和 entitlements：查 URL scheme、后台模式、推送环境、App Groups。点一行或长按都能复制。")}
          </Text>
        }
      >
        {detail ? (
          [
            ...infoHighlights().filter(([key]) => detail[key] !== undefined).map(([key, label]) => (
              <ValueRow key={key} label={label} value={formatValue(detail[key])} />
            )),
            <ValueRow key="schemes" label={tr("注册的 URL scheme")} value={urlSchemes(detail).join("、") || tr("无")} />,
            ...entitlementHighlights().filter(([key]) => entitlementsOf(detail)[key] !== undefined).map(([key, label]) => (
              <ValueRow key={key} label={label} value={formatValue(entitlementsOf(detail)[key])} />
            )),
            <NavigationLink key="info" destination={<RawListPage title="Info.plist" rows={flattenSorted(detail)} />}>
              <Text>{tr("完整 Info.plist（{0} 项）", Object.keys(detail).length)}</Text>
            </NavigationLink>,
            <NavigationLink
              key="ent"
              destination={<RawListPage title="Entitlements" rows={flattenSorted(entitlementsOf(detail))} />}
            >
              <Text>{tr("完整 entitlements（{0} 项）", Object.keys(entitlementsOf(detail)).length)}</Text>
            </NavigationLink>,
          ]
        ) : loadingDetail ? (
          <HStack spacing={10}>
            <ProgressView />
            <Text foregroundStyle="secondaryLabel">{tr("读取中…")}</Text>
          </HStack>
        ) : (
          <Button title={tr("读取 Info.plist 和 entitlements")} systemImage="doc.text.magnifyingglass" action={() => void loadDetail()} />
        )}
      </Section>

      <Section
        header={<Text>App Store</Text>}
        footer={
          <Text foregroundStyle={linkError ? "systemRed" : "tertiaryLabel"}>
            {linkError ||
              (link === null
                ? tr("没在 App Store 上查到。TestFlight 的邀请链接设备上没有；自签时改过 bundle ID 的也查不到。")
                : link && app.source !== "appStore"
                  ? tr("这是 App Store 上正式版的页面，不是你现在装的这个版本。")
                  : tr("按 bundle ID 查苹果的公开接口，只发 bundle ID 和地区。"))}
          </Text>
        }
      >
        {link ? (
          [
            <ValueRow key="url" label={tr("链接")} value={link.url} />,
            <ValueRow key="genre" label={tr("分类")} value={genreName(link.genre) || "—"} />,
            <Button key="share" title={tr("分享链接")} systemImage="square.and.arrow.up" action={() => void ShareSheet.present([link.url])} />,
            <Button key="open" title={tr("在 App Store 打开")} systemImage="arrow.up.forward.app" action={() => void Safari.openURL(link.url)} />,
          ]
        ) : looking ? (
          <HStack spacing={10}>
            <ProgressView />
            <Text foregroundStyle="secondaryLabel">{tr("查询中…")}</Text>
          </HStack>
        ) : link === undefined ? (
          <Button title={tr("查找 App Store 链接")} systemImage="magnifyingglass" action={() => void lookUpLink()} />
        ) : null}
      </Section>

      <Section
        footer={
          <Text foregroundStyle={message ? "systemRed" : "tertiaryLabel"}>
            {message || (isSelf ? tr("这是 Scripting 自己，卸载会把正在运行的脚本一起删掉，这里不提供。") : tr("卸载前会弹窗确认。"))}
          </Text>
        }
      >
        {working ? (
          <HStack spacing={10}>
            <ProgressView />
            <Text foregroundStyle="secondaryLabel">{working}</Text>
          </HStack>
        ) : (
          <Button title={tr("卸载 App")} systemImage="trash" role="destructive" disabled={isSelf} action={() => void uninstall()} />
        )}
      </Section>
    </List>
  );
}

export function AppsPage() {
  const [sizes, setSizes] = useState<Map<string, AppSizes>>(new Map());
  const [sizeStatus, setSizeStatus] = useState("");
  const [iconStatus, setIconStatus] = useState("");
  const sizesBusy = useRef(false);
  const [history, setHistory] = useState(loadHistory);
  const icons = useIconQueue(fetchDeviceIcons);
  const iconsBusy = useRef(false);
  const disposed = useRef(false);
  useEffect(() => () => { disposed.current = true; }, []);
  /** bundleId → 安装 / 更新时间。来自主屏布局的 iconModDate。 */
  const [installedAt, setInstalledAt] = useState<Map<string, number>>(new Map());

  async function refreshCaches() {
    const apps = task.data;
    if (!apps?.length || iconsBusy.current) return;
    iconsBusy.current = true;
    setMessage("");
    void loadSizes(apps, "cached");
    try {
      await loadAllIcons(apps.map(app => app.bundleId), icons.show,
        done => setIconStatus(tr("载入图标 {0}/{1}", done, apps.length)), () => disposed.current, true);
    } catch (error) {
      debugMessage("apps", "图标没取到 {0}", describeError(error));
    } finally {
      if (!disposed.current) setIconStatus("");
      iconsBusy.current = false;
    }
  }

  /**
   * 占用空间：先摆上次缓存的数，后台重新算，回来一组替换一组，算完存缓存。
   * 算不出来列表照样能用。
   */
  async function loadSizes(apps: AppEntry[], inventory: "complete" | "partial" | "cached") {
    if (sizesBusy.current || disposed.current) return;
    if (inventory === "cached") {
      setSizes(new Map());
      Storage.remove("appSizes");
    }
    const bundleIds = apps.map(app => app.bundleId);
    const cache = inventory === "cached" ? null : loadSizeCache();
    sizesBusy.current = true;
    if (cache) setSizes(cache.sizes);
    const label = cache ? tr("显示的是{0}的统计，正在刷新", formatAge(Date.now() - cache.savedAt)) : tr("正在计算占用空间");
    setSizeStatus(`${label}…`);
    const fresh = new Map<string, AppSizes>();
    let lastUpdate = 0;
    const displayPartial = () => {
      const partial = new Map(cache?.sizes);
      for (const [id, size] of fresh) partial.set(id, size);
      setSizes(partial);
    };
    try {
      // 一百多个 App 的占用空间是设备逐个算的，半分钟起步，同样要保活
      await withKeepAlive("apps-sizes", async () =>
        readAppSizes(await deviceHub.get(), bundleIds, (batch, done, total) => {
          for (const [bundleId, size] of batch) fresh.set(bundleId, size);
          const now = Date.now();
          if (disposed.current || done === total || now - lastUpdate < 500) return;
          lastUpdate = now;
          displayPartial();
          setSizeStatus(`${label} ${done}/${total}…`);
        }),
      );
      saveSizeCache(fresh);
      if (!disposed.current) {
        setSizes(fresh);
        setSizeStatus("");
      }
      // 手动刷新沿用旧清单，仅更新大小，不生成存储快照。
      if (inventory === "cached") return;
      if (inventory === "partial" || !fresh.size) {
        if (!disposed.current) setSizeStatus(tr("本次清单不完整，已跳过存储快照。"));
        return;
      }
      const saved = recordSizes(apps, fresh);
      if (disposed.current) return;
      if (saved) setHistory(saved);
      else setSizeStatus(tr("未能保存存储快照。"));
    } catch (error) {
      if (disposed.current) return;
      if (fresh.size) displayPartial();
      setSizeStatus(tr("占用空间没算完：{0}{1}", describeError(error), cache ? tr("。没刷新到的显示上次的统计") : ""));
    } finally {
      sizesBusy.current = false;
    }
  }

  const task = useDeviceTask(async (session, log) => {
    const { apps, complete } = await readAppInventory(session, log);
    if (disposed.current) return apps;
    // 安装时间在主屏布局里，顺带读一次；读不到不影响别的
    readHomeLayout(session)
      .then((layout) => { if (!disposed.current) setInstalledAt(installTimes(layout.raw)); })
      .catch((error) => debugMessage("apps", "安装时间没取到 {0}", describeError(error)));
    setTimeout(() => void loadSizes(apps, complete ? "complete" : "partial"), 0);
    return apps;
  });
  const [query, setQuery] = useState("");
  const [sortBy, setSortBy] = useState<AppSort>("size");
  const [filter, setFilter] = useState<AppSource | "all">("all");
  /** 刚卸载的直接从列表里拿掉，不用整页重读。 */
  const [removed, setRemoved] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  /** 多选：分享 App Store 链接，分享完再问要不要卸载（「领取 → 收藏 → 删除」一条龙）。 */
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [working, setWorking] = useState("");
  /** 长按菜单放哪几项、什么顺序，用户自己定，存在 Storage 里。 */
  const [rowActions, setRowActions] = useState<RowActionId[]>(() => loadRowActions());

  function togglePick(bundleId: string) {
    setPicked((list) => (list.includes(bundleId) ? list.filter((id) => id !== bundleId) : [...list, bundleId]));
  }

  function exitSelecting() {
    setSelecting(false);
    setPicked([]);
  }

  /**
   * 查链接 → 系统分享面板 → 真分享出去了才问要不要卸载 → 逐个卸载。
   * 没查到链接的不分享、也不卸载；Scripting 自己永远不卸。
   */
  /** 逐个卸载，返回结果说明。调用方负责确认和退出多选。 */
  async function uninstallMany(targets: AppEntry[]): Promise<string> {
    const session = await deviceHub.get();
    const done: string[] = [];
    const failed: string[] = [];
    for (let i = 0; i < targets.length; i++) {
      const app = targets[i];
      setWorking(tr("卸载中 {0}/{1}：{2}", i + 1, targets.length, app.name));
      try {
        await uninstallApp(session, app.bundleId);
        done.push(app.bundleId);
      } catch (error) {
        failed.push(`${app.name}（${describeError(error)}）`);
      }
    }
    setRemoved((list) => [...list, ...done]);
    return failed.length === 0 ? tr("✓ 已卸载 {0} 个", done.length) : tr("已卸载 {0} 个；没卸掉：{1}", done.length, failed.join("；"));
  }

  /** 左滑或长按卸载单个。确认框照旧，不因为入口快就省掉。 */
  async function uninstallOne(app: AppEntry) {
    if (working) return;
    if (isScriptingItself(app)) {
      setMessage(tr("这是 Scripting 自己，卸载会把正在运行的脚本一起删掉。"));
      return;
    }
    const ok = await Dialog.confirm({
      title: tr("卸载「{0}」？", app.name),
      message: tr("占用约 {0}。App 和它在本机的数据会一起删除，不能恢复；存在 iCloud 里的数据不受影响。", formatBytes(totalSize(app))),
      confirmLabel: tr("卸载"),
    });
    if (!ok) return;
    setMessage("");
    try {
      setMessage(await uninstallMany([app]));
    } catch (error) {
      setMessage(tr("卸载失败：{0}", describeError(error)));
    } finally {
      setWorking("");
    }
  }

  /**
   * 执行长按菜单里的一项。复制类直接进剪贴板；App Store 那两项要先查链接。
   * 查链接会走网络、可能查不到，所以结果都落在页脚的提示里，不弹窗打断。
   */
  async function runRowAction(id: RowActionId, app: AppEntry) {
    const copied = rowActionText(id, app);
    if (copied !== null) {
      if (!copied) {
        setMessage(tr("「{0}」没有这一项。", app.name));
        return;
      }
      copyWithFeedback(copied);
      setMessage(tr("✓ 已复制：{0}", copied));
      return;
    }
    if (id === "uninstall") {
      await uninstallOne(app);
      return;
    }
    if (working) return;
    setMessage("");
    setWorking(tr("查 App Store 链接：{0}…", app.name));
    try {
      const found = await findStoreLinks([app.bundleId], { locale: Device.systemLocale });
      const link = found.get(app.bundleId);
      if (!link) {
        setMessage(tr("「{0}」没在 App Store 上查到（TestFlight、自签的常见）。", app.name));
        return;
      }
      if (id === "store-open") await Safari.openURL(link.url);
      else await ShareSheet.present([link.url]);
    } catch (error) {
      setMessage(tr("查询失败：{0}", describeError(error)));
    } finally {
      setWorking("");
    }
  }

  /** 直接批量卸载，不经过分享。 */
  async function uninstallPicked() {
    if (working) return;
    const chosen = all.filter((app) => pickedIds.has(app.bundleId));
    const removable = chosen.filter((app) => !isScriptingItself(app));
    if (removable.length === 0) {
      setMessage(chosen.length > 0 ? tr("选中的只有 Scripting 自己，不能卸载。") : "");
      return;
    }
    const skipped = chosen.length - removable.length;
    const names = removable.slice(0, 8).map((app) => app.name).join("、") + (removable.length > 8 ? "…" : "");
    const total = removable.reduce((sum, app) => sum + totalSize(app), 0);
    const ok = await Dialog.confirm({
      title: tr("卸载这 {0} 个 App？", removable.length),
      message:
        tr("{0}\n\n合计约 {1}。App 和它们在本机的数据会一起删除，不能恢复；", names, formatBytes(total)) +
        tr("存在 iCloud 里的数据不受影响。{0}", skipped > 0 ? tr("（Scripting 自己不会被卸载。）") : ""),
      confirmLabel: tr("卸载"),
    });
    if (!ok) return;
    setMessage("");
    try {
      setMessage(await uninstallMany(removable));
      exitSelecting();
    } catch (error) {
      setMessage(tr("卸载中断：{0}", describeError(error)));
    } finally {
      setWorking("");
    }
  }

  async function shareAndClean(format: "links" | "text") {
    if (working) return;
    const chosen = all.filter((app) => pickedIds.has(app.bundleId));
    if (chosen.length === 0) return;
    setMessage("");
    setWorking(tr("查 App Store 链接（{0} 个）…", chosen.length));
    try {
      const links = await findStoreLinks(
        chosen.map((app) => app.bundleId),
        { locale: Device.systemLocale },
      );
      const linked = chosen.filter((app) => links.has(app.bundleId));
      const missing = chosen.length - linked.length;
      setWorking("");
      if (linked.length === 0) {
        setMessage(tr("选中的 App 都没在 App Store 上查到链接（TestFlight、自签的常见）。"));
        return;
      }
      const items =
        format === "links"
          ? linked.map((app) => links.get(app.bundleId)!.url)
          : [shareText(linked.map((app) => ({ name: app.name, link: links.get(app.bundleId)! })))];
      if (!(await ShareSheet.present(items))) {
        setMessage(tr("已取消分享，没有卸载任何 App。"));
        return;
      }
      const removable = linked.filter((app) => !isScriptingItself(app));
      const skipped = missing > 0 ? tr("没查到链接的 {0} 个没分享，也不会卸载。", missing) : "";
      if (removable.length === 0) {
        setMessage(tr("✓ 已分享 {0} 个链接。{1}", linked.length, skipped));
        exitSelecting();
        return;
      }
      const names = removable.slice(0, 6).map((app) => app.name).join("、") + (removable.length > 6 ? "…" : "");
      const ok = await Dialog.confirm({
        title: tr("分享好了。要卸载这 {0} 个吗？", removable.length),
        message: tr("{0}\n\nApp 和它在本机的数据会一起删除，不能恢复；以后可以用刚分享的链接重新下载。{1}", names, skipped ? `\n${skipped}` : ""),
        confirmLabel: tr("卸载"),
      });
      if (!ok) {
        setMessage(tr("✓ 已分享 {0} 个链接，没有卸载。", linked.length));
        exitSelecting();
        return;
      }
      setMessage(tr("{0}（已分享 {1} 个链接）。{2}", await uninstallMany(removable), linked.length, skipped));
      exitSelecting();
    } catch (error) {
      setMessage(tr("没做完：{0}", describeError(error)));
    } finally {
      setWorking("");
    }
  }

  const pickedIds = useMemo(() => new Set(picked), [picked]);
  const available = useMemo(() => {
    const apps = task.data ?? [];
    if (!removed.length) return apps;
    const excluded = new Set(removed);
    return apps.filter(app => !excluded.has(app.bundleId));
  }, [task.data, removed]);
  const counts = useMemo(() => {
    const result = new Map<AppSource, number>();
    for (const app of available) result.set(app.source, (result.get(app.source) ?? 0) + 1);
    return result;
  }, [available]);
  const countOf = (source: AppSource) => counts.get(source) ?? 0;
  const all = useMemo(() => available.map(app => withSizes(app, sizes.get(app.bundleId))), [available, sizes]);
  const keyword = query.trim().toLowerCase();
  const shown = useMemo(() => sortApps(
    all.filter(app =>
      (filter === "all" || app.source === filter) &&
      (!keyword || app.name.toLowerCase().includes(keyword) || app.bundleId.toLowerCase().includes(keyword)),
    ), sortBy, installedAt,
  ), [all, filter, keyword, sortBy, installedAt]);
  const shownSize = useMemo(() => shown.reduce((sum, app) => sum + totalSize(app), 0), [shown]);
  const allPicked = selecting && shown.every(app => pickedIds.has(app.bundleId));
  const list = useAppRows(shown, `${filter}:${sortBy}:${keyword}`);

  return (
    <List {...pageSurface()}
      navigationTitle={tr("应用管理")}
      navigationBarTitleDisplayMode="inline"
      listStyle="insetGroup"
      refreshable={task.reload}
      searchable={{ value: query, onChanged: setQuery, prompt: tr("搜索名称或 Bundle ID") }}
      toolbar={{
        topBarTrailing: !task.data ? undefined : selecting ? (
          <Button {...toolbarIcon(tr("完成"), "checkmark")} action={exitSelecting} />
        ) : (
          <Menu {...toolbarIcon(tr("选项"), "line.3.horizontal.decrease.circle")}>
            <Button
              title={tr("多选（分享链接 / 卸载）")}
              systemImage="checkmark.circle"
              action={() => {
                setSelecting(true);
                setMessage("");
              }}
            />
            <Button
              title={tr("按占用空间")}
              systemImage={sortBy === "size" ? "checkmark" : "internaldrive"}
              action={() => setSortBy("size")}
            />
            <Button
              title={tr("按名称")}
              systemImage={sortBy === "name" ? "checkmark" : "textformat"}
              action={() => setSortBy("name")}
            />
            <Button
              title={tr("按安装 / 更新时间")}
              systemImage={sortBy === "installed" ? "checkmark" : "clock"}
              action={() => setSortBy("installed")}
            />
            <Menu title={tr("按来源筛选")} systemImage="line.3.horizontal.decrease">
              <Button
                title={tr("全部（{0}）", all.length)}
                systemImage={filter === "all" ? "checkmark" : "square.stack"}
                action={() => setFilter("all")}
              />
              {SOURCES.filter((source) => countOf(source) > 0).map((source) => (
                <Button
                  key={source}
                  title={`${SOURCE_LABEL[source]}（${countOf(source)}）`}
                  systemImage={filter === source ? "checkmark" : "circle"}
                  action={() => setFilter(source)}
                />
              ))}
            </Menu>
            <Button
              title={tr("自定义长按菜单")}
              systemImage="hand.tap"
              action={() =>
                void Navigation.present(<RowActionsPage value={rowActions} onChanged={setRowActions} />)
              }
            />
            <Button
              title={tr("重新载入图标和大小")}
              systemImage="arrow.clockwise"
              action={() => void refreshCaches()}
            />
            <Button
              title={tr("复制当前清单")}
              systemImage="doc.on.doc"
              action={() => {
                copyWithFeedback(appListText(shown));
                setMessage(tr("✓ 已复制 {0} 个 App 的清单", shown.length));
              }}
            />
          </Menu>
        ),
        /*
          多选时的主操作放底部工具栏：早先放在列表最上面那一节里，往下滑去勾 App 就看不见了，
          真机上被问「勾完就没下一步了？」。
        */
        bottomBar:
          task.data && selecting ? (
            working ? (
              <Text font="footnote" foregroundStyle="secondaryLabel">{working}</Text>
            ) : (
              <HStack spacing={16}>
                <Menu title={tr("分享（{0}）", picked.length)} systemImage="square.and.arrow.up" disabled={picked.length === 0}>
                  {/* 带分类的那项放前面：发去备忘录、群里时基本都要它 */}
                  <Button title={tr("清单：按分类 + 名称 + 链接")} systemImage="list.bullet.rectangle" action={() => void shareAndClean("text")} />
                  <Button title={tr("只发链接，不带名称和分类")} systemImage="link" action={() => void shareAndClean("links")} />
                </Menu>
                <Spacer />
                {/* 直接卸载，不必先分享——先分享再卸是「换机」那条路，日常清理用不着 */}
                <Button
                  title={tr("卸载（{0}）", picked.length)}
                  systemImage="trash"
                  role="destructive"
                  disabled={picked.length === 0}
                  action={() => void uninstallPicked()}
                />
              </HStack>
            )
          ) : undefined,
      }}
    >
      <TaskStateSection task={task} />

      {task.data && selecting ? (
        <Section
          header={<Text>{tr("已选 {0} 个", picked.length)}</Text>}
          footer={
            <Text foregroundStyle="tertiaryLabel">
              {tr("勾好之后点屏幕底部的「分享链接」。按 bundle ID 查 App Store 链接（只发 bundle ID 和地区），用系统分享面板发给收藏类 App； 真分享出去了才会问要不要卸载。TestFlight、自签的 App 能查到的是 App Store 正式版的页面，查不到的不分享也不卸载。")}</Text>
          }
        >
          {working ? (
            <HStack spacing={10}>
              <ProgressView />
              <Text foregroundStyle="secondaryLabel">{working}</Text>
            </HStack>
          ) : null}
          <Button
            title={allPicked ? tr("全不选") : tr("全选当前列表（{0}）", shown.length)}
            action={() =>
              setPicked(allPicked ? [] : shown.map((app) => app.bundleId))
            }
          />
        </Section>
      ) : null}

      {task.data ? (
        <Section
          footer={
            <Text foregroundStyle="tertiaryLabel">
              {message ||
                [iconStatus, sizeStatus].filter(Boolean).join("，") ||
                tr("占用空间 = 安装包 + 文稿与数据，口径接近「设置 → 通用 → iPhone 储存空间」。右上角可以换排序、按来源筛选、自定义长按菜单。")}
            </Text>
          }
        >
          {!selecting ? (
            <NavigationLink destination={<AppGrowthPage history={history} icons={icons} status={sizeStatus}
              onClear={() => { clearHistory(); setHistory([]); }} />}>
              <HStack spacing={10}>
                <Image systemName="chart.line.uptrend.xyaxis" foregroundStyle="systemBlue" />
                <Text>{tr("存储增长排行")}</Text>
                <Spacer />
                <Text font="caption" foregroundStyle="secondaryLabel">{tr("{0} 份快照", history.length)}</Text>
              </HStack>
            </NavigationLink>
          ) : null}
          <HStack>
            <Text>{filter === "all" ? tr("全部 App") : SOURCE_LABEL[filter]}</Text>
            <Spacer />
            <Text foregroundStyle="secondaryLabel">{tr("{0} 个 · {1}", shown.length, formatBytes(shownSize))}</Text>
          </HStack>
        </Section>
      ) : null}

      {task.data ? (
        <Section>
          {shown.length === 0 ? (
            <Text foregroundStyle="tertiaryLabel">{keyword ? tr("没有匹配的 App") : tr("这一类没有 App")}</Text>
          ) : selecting ? (
            list.rows.map((app, index) => (
              <Button key={app.bundleId} onAppear={list.onAppear(index)} action={() => togglePick(app.bundleId)}>
                <HStack spacing={10}>
                  <Image
                    systemName={pickedIds.has(app.bundleId) ? "checkmark.circle.fill" : "circle"}
                    foregroundStyle={pickedIds.has(app.bundleId) ? "systemBlue" : "tertiaryLabel"}
                  />
                  <AppRow app={app} icons={icons} since={sortBy === "installed" ? sinceText(installedAt.get(app.bundleId)) : undefined} />
                </HStack>
              </Button>
            ))
          ) : (
            list.rows.map((app, index) => (
              <NavigationLink
                key={app.bundleId}
                onAppear={list.onAppear(index)}
                destination={
                  <AppDetailPage
                    app={app}
                    icons={icons}
                    onUninstalled={(bundleId) => {
                      setRemoved((list) => [...list, bundleId]);
                      setMessage(tr("✓ 已卸载「{0}」", app.name));
                    }}
                  />
                }
                /* 左滑直接卸载，长按给一组常用动作——翻到想删的那个时不用再点进详情页 */
                trailingSwipeActions={{
                  allowsFullSwipe: false,
                  actions: [
                    /*
                      这里**不要**用 role="destructive"：SwiftUI 在 swipeActions 里给它配的那套动画
                      会把整行内容推歪（真机可见，作者给的绕法就是别加这个 role）。红色自己用 tint 给，
                      外观一样。别处不在 swipeActions 里的 destructive 按钮不受影响，照旧。
                    */
                    <Button
                      key="uninstall"
                      title={tr("卸载")}
                      systemImage="trash"
                      tint="systemRed"
                      action={() => void uninstallOne(app)}
                    />,
                  ],
                }}
                contextMenu={{
                  menuItems: (
                    <>
                      {rowActions.map((id) => {
                        const action = findRowAction(id);
                        if (!action) return null;
                        return (
                          <Button
                            key={id}
                            title={action.label}
                            systemImage={action.systemImage}
                            role={action.destructive ? "destructive" : undefined}
                            action={() => void runRowAction(id, app)}
                          />
                        );
                      })}
                    </>
                  ),
                }}
              >
                <AppRow app={app} icons={icons} since={sortBy === "installed" ? sinceText(installedAt.get(app.bundleId)) : undefined} />
              </NavigationLink>
            ))
          )}
        </Section>
      ) : null}
    </List>
  );
}

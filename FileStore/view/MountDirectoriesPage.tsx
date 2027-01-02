// 挂载目录标签 - 已挂载目录列表 + 添加/删除

import {
  Navigation,
  NavigationStack,
  List,
  Section,
  Text,
  Button,
  HStack,
  Image,
  Spacer,
  VStack,
  ZStack,
  useState,
  useEffect,
  useRef,
  Menu,
  Divider,
  useObservable,
  NavigationDestination,
  Path,
  ForEach,
  EmptyView,
  ScrollView,
  LazyVGrid,
  Group,
} from "scripting";
import {
  addDirectoryBookmark,
  addBookmarkManually,
  removeBookmarkById,
  renameBookmark,
  Bookmark,
  reorderBookmarks,
  getBuiltinDirectories,
  getAllBookmarks,
  getBookmarkPath,
} from "../manager/BookmarkManager";
import { copyAndToast, copiedMessage, renameWithPrompt, buildSystemDirDefs, invalidateDirectoryCache } from "../manager/utils";
import { FileListItem } from "./FileListItem";
import { GeneralBrowser } from "./GeneralBrowser";
import { checkedLocalRoutes, isLocalLocationValid, lastLocalDirectory, localDirectoryFromPage, localPath, useLocalStack, type LocalPaneLocation } from "../manager/DualBrowserLocation";
import { SettingsPage } from "./SettingsPage";
import { saveSettings, readSettings, AppSettings } from "../manager/Settings";
import { FileNavigationDest } from "./MediaViewer";
import { showToast } from "../manager/ToastManager";
import { ToastOverlay } from "./ToastOverlay";
import { DROP_ACCEPTED_TYPES, handleDropToDirectory } from "../manager/dropHandler";
import { GridFileName } from "./GridFileName";
import { getSftpMounts, removeSftpMount, type SftpMount } from "../manager/SftpMounts";
import { SftpMountPage } from "./SftpMountPage";
import { SftpFolderPage, sftpDirectoryRoutePrefix, useSftpSession } from "./SftpDirectoryView";

const MOUNT_LOCATION_KEY = "FileStore_BrowserLocation_mount";

interface MountDirectoriesPageProps {
  bookmarks: Bookmark[];
  showFolderItemCounts: boolean;
  onRefresh: () => void;
  onSettingsChange?: (settings: AppSettings) => void;
  isFocused?: boolean;
  rememberLocation?: boolean;
  settings?: AppSettings;
}

function sameStringSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size !== b.size) return false;
  for (const value of a) {
    if (!b.has(value)) return false;
  }
  return true;
}

function sameNumberMap(a: Map<string, number>, b: Map<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, value] of a) {
    if (b.get(key) !== value) return false;
  }
  return true;
}

async function handleRename(bookmark: Bookmark, onRefresh: () => void) {
  const trimmed = await renameWithPrompt(bookmark.name);
  if (trimmed) {
    if (renameBookmark(bookmark.name, trimmed)) {
      onRefresh();
    } else {
      showToast("名称更新失败，请检查是否重名");
    }
  }
}

/* ───── 简介弹窗 ───── */
function BookmarkInfoDialog({ bookmark }: { bookmark: Bookmark }) {
  const dismiss = Navigation.useDismiss();

  const handleCopyPath = async () => {
    await copyAndToast(bookmark.path);
    showToast(copiedMessage(bookmark.path));
  };

  return (
    <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
      <NavigationStack>
        <List
          listStyle="plain"
          navigationTitle="简介"
          navigationBarTitleDisplayMode="inline"
          toolbar={{
            topBarLeading: [<Button title="关闭" systemImage="xmark" action={dismiss} />],
          }}
        >
          <Section title="基本信息">
            <HStack spacing={12} alignment="center">
              <Image systemName="folder.fill" frame={{ width: 40, height: 40 }} foregroundStyle="systemBlue" />
              <VStack alignment="leading" spacing={4}>
                <Text font="headline">{bookmark.name}</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">
                  {bookmark.path}
                </Text>
              </VStack>
            </HStack>
          </Section>
          <Section title="路径">
            <Button action={handleCopyPath}>
              <HStack spacing={8} alignment="center">
                <Text font="body" foregroundStyle="secondaryLabel">
                  {bookmark.path}
                </Text>
                <Spacer />
                <Image systemName="doc.on.doc" frame={{ width: 16, height: 16 }} foregroundStyle="systemBlue" />
              </HStack>
            </Button>
          </Section>
        </List>
      </NavigationStack>
      <ToastOverlay />
    </ZStack>
  );
}

interface DirectoryGridCardProps {
  name: string;
  icon: string;
  iconColor: any;
  subtitle: string;
  subtitleColor?: any;
  isAccessible?: boolean;
  selectMode?: {
    isSelected: boolean;
    onToggle: () => void;
  };
  onTap: () => void;
  contextMenuItems?: {
    title: string;
    systemImage?: string;
    role?: "destructive" | "cancel";
    action: () => void;
  }[];
  marqueeEnabled?: boolean;
  isFocused?: boolean;
}

function DirectoryGridCard({
  name,
  icon,
  iconColor,
  subtitle,
  subtitleColor = "secondaryLabel",
  isAccessible = true,
  selectMode,
  onTap,
  contextMenuItems,
  marqueeEnabled,
  isFocused = true,
}: DirectoryGridCardProps) {
  const contextMenu = contextMenuItems && contextMenuItems.length > 0 ? {
    menuItems: (
      <Group>
        {contextMenuItems.map((item, idx) => (
          <Button
            key={idx}
            title={item.title}
            systemImage={item.systemImage}
            role={item.role}
            action={item.action}
          />
        ))}
      </Group>
    ),
  } : undefined;

  return (
    <Button
      buttonStyle="plain"
      action={() => {
        if (selectMode) {
          selectMode.onToggle();
        } else {
          onTap();
        }
      }}
      contextMenu={contextMenu}
    >
      <VStack
        alignment="center"
        spacing={6}
        frame={{ maxWidth: "infinity", minHeight: 110, maxHeight: 125 }}
        contentShape="rect"
      >
        <ZStack alignment="topTrailing" frame={{ height: 52 }}>
          <VStack alignment="center" frame={{ width: 64, height: 52 }}>
            <Image
              systemName={icon}
              font="largeTitle"
              foregroundStyle={iconColor as any}
            />
          </VStack>
          {selectMode ? (
            <Image
              systemName={selectMode.isSelected ? "checkmark.circle.fill" : "circle"}
              foregroundStyle={selectMode.isSelected ? "systemBlue" : "secondaryLabel"}
              font="subheadline"
            />
          ) : !isAccessible ? (
            <Image
              systemName="exclamationmark.triangle.fill"
              foregroundStyle="systemRed"
              font="caption"
            />
          ) : null}
        </ZStack>

        {/* 目录名称（常规长度居中两行展示，超出两行自动平滑往返滚动显示全名） */}
        <GridFileName name={name} marqueeEnabled={marqueeEnabled} isFocused={isFocused} />

        <Text
          font="caption2"
          monospaced
          lineLimit={1}
          foregroundStyle={subtitleColor as any}
        >
          {subtitle}
        </Text>
      </VStack>
    </Button>
  );
}

export function MountDirectoriesPage({ bookmarks, showFolderItemCounts, onRefresh, onSettingsChange, isFocused = true, rememberLocation = true, settings }: MountDirectoriesPageProps) {
  const [layoutMode, setLayoutMode] = useState<"list" | "grid">(
    () => settings?.browserLayout || readSettings().browserLayout || "list"
  );

  useEffect(() => {
    const currentMode = settings?.browserLayout || readSettings().browserLayout || "list";
    if (currentMode !== layoutMode) {
      setLayoutMode(currentMode);
    }
  }, [settings?.browserLayout, isFocused]);

  const handleToggleLayout = () => {
    const next: "list" | "grid" = layoutMode === "grid" ? "list" : "grid";
    setLayoutMode(next);
    const current = readSettings();
    const updated: AppSettings = { ...current, browserLayout: next };
    saveSettings(updated);
    onSettingsChange?.(updated);
  };

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Bookmark[]>([]);
  const [orderedBookmarks, setOrderedBookmarks] = useState<Bookmark[]>(() => [...bookmarks]);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedNames, setSelectedNames] = useState<Set<string>>(new Set());
  // 不可访问的目录路径集合
  const [inaccessiblePaths, setInaccessiblePaths] = useState<Set<string>>(new Set());
  // 每个书签目录内的文件个数
  const [folderCounts, setFolderCounts] = useState<Map<string, number>>(new Map());

  // 同步 orderedBookmarks 当 bookmarks prop 变化（增删操作）
  useEffect(() => {
    setOrderedBookmarks(bookmarks);
  }, [bookmarks]);

  // 异步检查每个书签的目录是否存在 + 统计文件个数
  const bookmarkCheckSeqRef = useRef(0);
  useEffect(() => {
    const seq = ++bookmarkCheckSeqRef.current;
    (async () => {
      const results = await Promise.all(
        bookmarks.map(async (bm) => {
          try {
            const path = getBookmarkPath(bm);
            if (!path || !(await FileManager.exists(path))) {
              return { path: bm.path, inaccessible: true, count: 0 };
            }
            const items = await FileManager.readDirectory(path);
            return { path: bm.path, inaccessible: false, count: showFolderItemCounts !== false ? items.length : 0 };
          } catch {
            return { path: bm.path, inaccessible: true, count: 0 };
          }
        }),
      );
      if (seq !== bookmarkCheckSeqRef.current) return;
      const badPaths = new Set<string>();
      const counts = new Map<string, number>();
      for (const r of results) {
        if (r.inaccessible) badPaths.add(r.path);
        else if (showFolderItemCounts !== false) counts.set(r.path, r.count);
      }
      setInaccessiblePaths((prev) => (sameStringSet(prev, badPaths) ? prev : badPaths));
      setFolderCounts((prev) => (sameNumberMap(prev, counts) ? prev : counts));
    })();
  }, [bookmarks, showFolderItemCounts]);

  // 搜索栏是否活跃
  const [showSearch, setShowSearch] = useState(false);

  // 实时搜索
  useEffect(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) {
      setSearchResults([]);
      return;
    }
    const filtered = bookmarks.filter((b) => b.name.toLowerCase().includes(query));
    setSearchResults(filtered);
  }, [searchQuery, bookmarks]);

  const handleRemoveBookmark = (bookmark: Bookmark) => {
    withAnimation(Animation.smooth({ duration: 0.35 }), () => {
      removeBookmarkById(bookmark.bookmarkId, bookmark.path);
      onRefresh();
    });
  };

  const handleAdd = async () => {
    const bookmark = await addDirectoryBookmark();
    if (bookmark) {
      onRefresh();
    }
  };

  // 搜索结果
  const displayBookmarks = searchResults.length > 0 ? searchResults : searchQuery.trim() ? [] : orderedBookmarks;

  // ForEach.data 需要 Observable 数据，且每个 item 必须有 id 字段
  const forEachData = useObservable<({ id: string } & Bookmark)[]>([]);
  useEffect(() => {
    forEachData.setValue(displayBookmarks.map((b) => ({ ...b, id: b.path })));
  }, [displayBookmarks]);

  // 监听 ForEach 拖拽排序，同步回 orderedBookmarks 并持久化
  useEffect(() => {
    if (searchQuery.trim() || searchResults.length > 0) return; // 搜索中不响应重排
    const current = forEachData.value;
    if (current.length === 0) return;
    const orderChanged = current.some((item, i) => item.path !== displayBookmarks[i]?.path);
    if (orderChanged) {
      const reordered: Bookmark[] = current.map((item) => {
        const { id, ...rest } = item;
        return rest;
      });
      reorderBookmarks(reordered);
      setOrderedBookmarks(reordered);
      onRefresh();
    }
  }, [forEachData.value]);

  /** 选择模式 */
  const toggleSelect = (name: string) => {
    const next = new Set(selectedNames);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    setSelectedNames(next);
  };

  const handleDeleteSelected = () => {
    withAnimation(Animation.smooth({ duration: 0.35 }), () => {
      for (const name of selectedNames) {
        const bm = bookmarks.find((b) => b.name === name);
        if (bm) {
          removeBookmarkById(bm.bookmarkId, bm.path);
        }
      }
      setSelectedNames(new Set());
      setSelectMode(false);
      onRefresh();
    });
  };

  const handleOpenSettings = () => {
    const currentSettings = readSettings();
    Navigation.present({
      element: (
        <SettingsPage
          settings={currentSettings}
          onUpdateSettings={(updates) => {
            const newSettings = { ...currentSettings, ...updates };
            saveSettings(newSettings);
            if (updates.browserLayout) {
              setLayoutMode(updates.browserLayout);
            }
            onSettingsChange?.(newSettings);
            onRefresh();
          }}
        />
      ),
      modalPresentationStyle: "pageSheet",
    });
  };

  // ── 系统目录缓存（路径可能因容器 UUID 变化而失效，需动态重建） ──
  const SYS_DIR_CACHE_KEY = "FileStore_Dirs";
  function readSysDirCache(): Record<string, { cachedPath: string; displayName?: string }> {
    try {
      const st = (globalThis as any).Storage;
      const raw = st.get?.(SYS_DIR_CACHE_KEY, { shared: true });
      if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, { cachedPath: string; displayName?: string }>;
      if (typeof raw === "string") return JSON.parse(raw);
      const legacy = st.getString?.(SYS_DIR_CACHE_KEY, { shared: true });
      if (legacy) return JSON.parse(legacy);
    } catch {}
    return {};
  }
  function saveSysDirCache(cache: Record<string, { cachedPath: string; displayName?: string }>) {
    try {
      const st = (globalThis as any).Storage;
      st.set?.(SYS_DIR_CACHE_KEY, cache, { shared: true });
    } catch {}
  }

  // 从缓存解析系统目录：有缓存路径就用缓存，否则动态重建
  function resolveSystemDirs() {
    const cache = readSysDirCache();
    const defs = buildSystemDirDefs();
    return defs
      .map((def) => {
        const entry = cache[def.name];
        let path = entry?.cachedPath || "";
        try {
          if (!path) path = def.getPath();
        } catch {
          path = entry?.cachedPath || "";
        }
        return { name: def.name, path, displayName: entry?.displayName, icon: def.icon, tag: def.tag };
      })
      .filter((d) => !!d.path);
  }

  const [systemDirs, setSystemDirs] = useState(() => resolveSystemDirs());
  const [systemDirCounts, setSystemDirCounts] = useState<Map<string, number>>(new Map());
  const [directoryDropRefreshKey, setDirectoryDropRefreshKey] = useState(0);
  useEffect(() => {
    (async () => {
      const counts = new Map<string, number>();
      let cache = readSysDirCache();
      let cacheDirty = false;
      const defs = buildSystemDirDefs();
      // 以最新 defs 为准（iCloud/WebDAV 可用性可能变化）
      const updatedDirs = resolveSystemDirs();
      for (let i = 0; i < updatedDirs.length; i++) {
        const sysDir = updatedDirs[i];
        const def = defs.find((d) => d.name === sysDir.name);
        try {
          const exists = await FileManager.exists(sysDir.path);
          if (!exists && def) {
            // 缓存路径失效（UUID变化），重新动态构建
            let newPath = "";
            try {
              newPath = def.getPath();
            } catch {
              continue;
            }
            updatedDirs[i] = { ...sysDir, path: newPath, icon: def.icon, tag: def.tag };
            cache[def.name] = { ...cache[def.name], cachedPath: newPath };
            cacheDirty = true;
            const exists2 = await FileManager.exists(newPath);
            if (exists2 && showFolderItemCounts !== false) {
              const items = await FileManager.readDirectory(newPath);
              counts.set(sysDir.name, items.length);
            }
          } else if (exists && showFolderItemCounts !== false) {
            const items = await FileManager.readDirectory(sysDir.path);
            counts.set(sysDir.name, items.length);
          }
        } catch {
          if (def) {
            let newPath = "";
            try {
              newPath = def.getPath();
            } catch {
              continue;
            }
            if (newPath !== sysDir.path) {
              updatedDirs[i] = { ...sysDir, path: newPath, icon: def.icon, tag: def.tag };
              cache[def.name] = { ...cache[def.name], cachedPath: newPath };
              cacheDirty = true;
            }
          }
        }
      }
      if (cacheDirty || updatedDirs.length !== systemDirs.length || updatedDirs.some((d, i) => d.path !== systemDirs[i]?.path || d.name !== systemDirs[i]?.name)) {
        if (cacheDirty) saveSysDirCache(cache);
        setSystemDirs(updatedDirs);
      }
      setSystemDirCounts(counts);
    })();
  }, [showFolderItemCounts]);

  // 本机目录重命名（持久化）
  const handleSystemRename = async (sysDirName: string) => {
    const currentSysDir = systemDirs.find((d) => d.name === sysDirName);
    const currentName = currentSysDir?.displayName || sysDirName;
    const trimmed = await renameWithPrompt(currentName);
    if (trimmed) {
      const cache = readSysDirCache();
      cache[sysDirName] = { ...cache[sysDirName], displayName: trimmed, cachedPath: cache[sysDirName]?.cachedPath || currentSysDir?.path || "" };
      saveSysDirCache(cache);
      setSystemDirs((prev) => prev.map((d) => (d.name === sysDirName ? { ...d, displayName: trimmed } : d)));
    }
  };

  // 只还原仍然挂载的本机根；管理收藏弹窗不读写标签页历史。
  const mountStack = useLocalStack(() => {
    if (!rememberLocation) return [];
    const saved = Storage.get<LocalPaneLocation>(MOUNT_LOCATION_KEY);
    if (!saved?.root || typeof saved.root !== "string") return [];
    const bookmark = bookmarks.find(b => saved.bookmarkName
      ? b.bookmarkId === saved.bookmarkName
      : !b.bookmarkId && localPath(b.path) === localPath(saved.root));
    const root = bookmark ? getBookmarkPath(bookmark) : !saved.bookmarkName
      ? systemDirs.find(d => localPath(d.path) === localPath(saved.root))?.path : undefined;
    if (!root) return [];
    try {
      if (!FileManager.isDirectorySync(root)) return [];
    } catch { return []; }
    return ["browser:" + root, ...checkedLocalRoutes(root, saved)];
  });
  const navPath = mountStack.path;
  const mountRoot = localDirectoryFromPage(navPath.value[0] ?? "");
  const mountDirectory = lastLocalDirectory(navPath.value);
  const atList = navPath.value.length === 0;
  const visitedLocal = useRef(false);
  useEffect(() => {
    if (!rememberLocation || !mountStack.ready || !isFocused) return;
    if (atList && visitedLocal.current) {
      Storage.remove(MOUNT_LOCATION_KEY);
      visitedLocal.current = false;
      return;
    }
    if (!mountRoot || !mountDirectory || !isLocalLocationValid(mountRoot, mountDirectory)) return;
    const bookmark = bookmarks.find(b => localPath(b.path) === localPath(mountRoot))
      ?? bookmarks.find(b => getBookmarkPath(b) === mountRoot);
    if (!bookmark && !systemDirs.some(d => localPath(d.path) === localPath(mountRoot))) return;
    visitedLocal.current = true;
    Storage.set(MOUNT_LOCATION_KEY, { root: mountRoot, directory: mountDirectory, bookmarkName: bookmark?.bookmarkId || null });
  }, [rememberLocation, mountStack.ready, isFocused, atList, mountRoot, mountDirectory, bookmarks, systemDirs]);

  const handleMountedDirectoryDrop = (info: DropInfo) => {
    const pages = Array.isArray(navPath.value) ? navPath.value : [];
    let targetDirectory = "";

    for (let index = pages.length - 1; index >= 0; index--) {
      const page = pages[index];
      if (page.startsWith("browser:")) {
        targetDirectory = page.slice(8).split("::", 1)[0];
        break;
      }
    }

    if (!targetDirectory) return false;
    handleDropToDirectory(info, targetDirectory, () => {})
      .then((createdPaths) => {
        if (createdPaths.length > 0) {
          invalidateDirectoryCache(targetDirectory);
          setDirectoryDropRefreshKey((key) => key + 1);
        }
      })
      .catch(() => {
        invalidateDirectoryCache(targetDirectory);
        setDirectoryDropRefreshKey((key) => key + 1);
      });
    return true;
  };

  const mountedDirectoryDrop = {
    types: DROP_ACCEPTED_TYPES,
    validateDrop: (info: DropInfo) => {
      const pages = Array.isArray(navPath.value) ? navPath.value : [];
      return pages.some((page) => page.startsWith("browser:")) && info.hasItemsConforming(DROP_ACCEPTED_TYPES);
    },
    performDrop: handleMountedDirectoryDrop,
  };

  const query = searchQuery.trim().toLowerCase();
  const sftpMounts = getSftpMounts();
  const sftpRootIndex = navPath.value.findIndex(page => page.startsWith("sftp:"));
  const sftpRootRoute = navPath.value[sftpRootIndex];
  const activeSftpMount = sftpRootRoute ? sftpMounts.find(mount => `sftp:${mount.id}` === sftpRootRoute) : undefined;
  const sftpRevision = activeSftpMount?.connectionRevision ?? activeSftpMount?.id;
  const sftpSession = useSftpSession(activeSftpMount?.hostKey, activeSftpMount?.tailscaleConnectionId, sftpRevision);
  const visibleSftpMounts = sftpMounts.filter(mount => !query || `${mount.name} ${mount.host} ${mount.root}`.toLowerCase().includes(query));
  const openSftpMount = (mount: SftpMount) => navPath.setValue([...navPath.value, "sftp:" + mount.id]);
  const editSftpMount = (mount?: SftpMount) => Navigation.present({
    element: <SftpMountPage mount={mount} onSaved={onRefresh} />,
    modalPresentationStyle: "pageSheet",
  });
  const unmountSftp = async (mount: SftpMount) => {
    if (!await Dialog.confirm({
      title: "取消挂载",
      message: `移除「${mount.name}」的挂载记录？远端文件会保留。`,
      confirmLabel: "取消挂载",
      cancelLabel: "返回",
    })) return;
    try {
      removeSftpMount(mount.id);
      onRefresh();
    } catch {
      showToast("取消挂载失败");
    }
  };
  const filteredSystemDirs = query
    ? systemDirs.filter((d) => (d.displayName || d.name).toLowerCase().includes(query))
    : systemDirs;

  const pageToolbar = {
    topBarTrailing: [
      <Menu title="" systemImage="ellipsis">
        <Button
          title={layoutMode === "grid" ? "列表显示" : "网格显示"}
          systemImage={layoutMode === "grid" ? "list.bullet" : "square.grid.2x2"}
          action={handleToggleLayout}
        />
        <Divider />
        <Button
          title={selectMode ? "完成选择" : "选择"}
          systemImage="checkmark.circle"
          action={() => {
            if (selectMode) {
              setSelectMode(false);
              setSelectedNames(new Set());
            } else {
              setSelectMode(true);
            }
          }}
        />
        {selectMode && selectedNames.size > 0 ? (
          <>
            <Divider />
            <Button title="取消挂载选中" systemImage="trash" role="destructive" action={handleDeleteSelected} />
          </>
        ) : (
          <EmptyView />
        )}
        <Divider />
        <Button title="添加目录" systemImage="folder.badge.plus" action={handleAdd} />
        <Button title="添加 SFTP 目录" systemImage="network" action={() => editSftpMount()} />
        <Menu title="挂载内置目录" systemImage="internaldrive">
          {getBuiltinDirectories().map((dir) => (
            <Button
              key={dir.path}
              title={dir.name}
              systemImage={dir.icon}
              action={() => {
                const already = getAllBookmarks().some((b) => b.path === dir.path);
                if (already) {
                  showToast(`${dir.name} 已在挂载列表中`);
                  return;
                }
                const added = addBookmarkManually(dir.path, dir.name);
                if (added) {
                  showToast(`已挂载 ${dir.name}`);
                  onRefresh();
                } else {
                  showToast("挂载失败");
                }
              }}
            />
          ))}
        </Menu>
        <Divider />
        <Button title="设置" systemImage="gearshape" action={handleOpenSettings} />
      </Menu>,
    ],
  };

  const sharedContainerProps = {
    navigationTitle: "挂载目录",
    navigationBarTitleDisplayMode: "inline" as const,
    searchable: {
      value: searchQuery,
      onChanged: setSearchQuery,
      placement: "navigationBarDrawer" as const,
      prompt: "搜索目录...",
      presented: {
        value: showSearch,
        onChanged: (v: boolean) => {
          setShowSearch(v);
          if (!v) {
            setSearchQuery("");
            setSearchResults([]);
          }
        },
      },
    },
    toolbar: pageToolbar,
  };

  const mountDestination = (
      <NavigationDestination>
        {(page) => {
          if (page.startsWith("sftp:") || page.startsWith(sftpDirectoryRoutePrefix)) {
            const route = page.startsWith(sftpDirectoryRoutePrefix) ? page : undefined;
            const mount = activeSftpMount;
            return mount ? (
              <SftpFolderPage key={sftpRevision + page} target={mount} mount={mount}
                session={sftpSession} navPath={navPath} basePath={navPath.value.slice(0, sftpRootIndex + 1)}
                route={route} requested={route ? route.slice(sftpDirectoryRoutePrefix.length) : mount.root}
                grid={layoutMode === "grid"} marqueeEnabled={settings?.gridFileNameMarquee} isFocused={isFocused} />
            ) : <Text>此目录已取消挂载</Text>;
          }
          if (page.startsWith("browser:")) {
            let dirPath = page.slice(8);
            let highlightFile: string | undefined;
            const sepIdx = dirPath.indexOf("::");
            if (sepIdx !== -1) {
              highlightFile = decodeURIComponent(dirPath.slice(sepIdx + 2));
              dirPath = dirPath.slice(0, sepIdx);
            }
            const navArray = navPath?.value && Array.isArray(navPath.value) ? navPath.value : [];
            const isNavigationFocused = navArray.length > 0 && navArray[navArray.length - 1] === page;
            const browserIsFocused = isFocused && isNavigationFocused;

            return (
              <GeneralBrowser
                key={page}
                onSwitchRoot={path => navPath.setValue(["browser:" + path])}
                dirPath={dirPath}
                dirName={Path.basename(dirPath)}
                rootPath={dirPath}
                navPath={navPath}
                highlightFile={highlightFile}
                showFolderItemCounts={showFolderItemCounts}
                onOpenSettings={handleOpenSettings}
                refreshKey={directoryDropRefreshKey}
                isFocused={browserIsFocused}
                settings={settings}
                onSettingsChange={onSettingsChange}
              />
            );
          }
          return <FileNavigationDest page={page} />;
        }}
      </NavigationDestination>
  );

  return (
    <NavigationStack path={navPath} onDrop={mountedDirectoryDrop}>
      <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}
        navigationDestination={mountDestination} onAppear={mountStack.onAppear}>
        {layoutMode === "grid" ? (
          <ScrollView axes="vertical" {...sharedContainerProps}>
            <VStack spacing={20} padding={{ top: 14, bottom: 28, leading: 16, trailing: 16 }} frame={{ maxWidth: "infinity" }}>
              {/* ── 本机 / 系统目录（不可删除） ── */}
              {filteredSystemDirs.length > 0 ? (
                <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity" }}>
                  <Text font="headline" foregroundStyle="secondaryLabel" padding={{ leading: 4 }}>
                    系统目录
                  </Text>
                  <LazyVGrid
                    columns={[
                      { size: { type: "adaptive", min: 80, max: 110 } },
                    ]}
                    spacing={12}
                  >
                    {filteredSystemDirs.map((sysDir) => {
                      const count = systemDirCounts.get(sysDir.name);
                      const displayName = sysDir.displayName || sysDir.name;
                      const subtitleText = showFolderItemCounts !== false && count != null ? `${count} 项` : (sysDir as any).tag || "本机";
                      return (
                        <DirectoryGridCard
                          key={sysDir.name}
                          name={displayName}
                          icon={(sysDir as any).icon || "folder.fill"}
                          iconColor="systemGray"
                          subtitle={subtitleText}
                          isAccessible={true}
                          marqueeEnabled={settings?.gridFileNameMarquee ?? true}
                          isFocused={isFocused}
                          onTap={() => navPath.setValue([...navPath.value, "browser:" + sysDir.path])}
                          contextMenuItems={[
                            {
                              title: "简介",
                              systemImage: "info.circle",
                              action: () => {
                                const fakeBm: Bookmark = { name: displayName, path: sysDir.path, bookmarkId: "" };
                                Navigation.present({ element: <BookmarkInfoDialog bookmark={fakeBm} />, modalPresentationStyle: "pageSheet" });
                              },
                            },
                            {
                              title: "重命名",
                              systemImage: "pencil",
                              action: () => handleSystemRename(sysDir.name),
                            },
                          ]}
                        />
                      );
                    })}
                  </LazyVGrid>
                </VStack>
              ) : null}

              {/* ── 已挂载目录 ── */}
              {displayBookmarks.length > 0 ? (
                <VStack alignment="leading" spacing={12} frame={{ maxWidth: "infinity" }}>
                  <Text font="headline" foregroundStyle="secondaryLabel" padding={{ leading: 4 }}>
                    已挂载目录
                  </Text>
                  <LazyVGrid
                    columns={[
                      { size: { type: "adaptive", min: 80, max: 110 } },
                    ]}
                    spacing={12}
                  >
                    {displayBookmarks.map((bookmark) => {
                      const dirPath = getBookmarkPath(bookmark);
                      const isAccessible = dirPath != null && !inaccessiblePaths.has(bookmark.path);
                      const isSelected = selectedNames.has(bookmark.name);
                      const count = folderCounts.get(bookmark.path);
                      const subtitleText = isAccessible
                        ? showFolderItemCounts !== false && count != null
                          ? `${count} 项`
                          : "文件夹"
                        : "无法访问";
                      return (
                        <DirectoryGridCard
                          key={bookmark.path}
                          name={bookmark.name}
                          icon="folder.fill"
                          iconColor={isAccessible ? "systemBlue" : "systemGray"}
                          subtitle={subtitleText}
                          subtitleColor={isAccessible ? "secondaryLabel" : "systemRed"}
                          isAccessible={isAccessible}
                          marqueeEnabled={settings?.gridFileNameMarquee ?? true}
                          isFocused={isFocused}
                          selectMode={
                            selectMode
                              ? {
                                  isSelected,
                                  onToggle: () => toggleSelect(bookmark.name),
                                }
                              : undefined
                          }
                          onTap={() => {
                            if (isAccessible && dirPath) {
                              navPath.setValue([...navPath.value, "browser:" + dirPath]);
                            } else {
                              showToast("⚠ 软件更新导致路径变化，无法访问，请重新挂载");
                            }
                          }}
                          contextMenuItems={[
                            {
                              title: "取消挂载",
                              systemImage: "trash",
                              role: "destructive",
                              action: () => handleRemoveBookmark(bookmark),
                            },
                            {
                              title: "简介",
                              systemImage: "info.circle",
                              action: () => {
                                Navigation.present({ element: <BookmarkInfoDialog bookmark={bookmark} />, modalPresentationStyle: "pageSheet" });
                              },
                            },
                            {
                              title: "重命名",
                              systemImage: "pencil",
                              action: () => handleRename(bookmark, onRefresh),
                            },
                          ]}
                        />
                      );
                    })}
                  </LazyVGrid>
                </VStack>
              ) : null}

              {visibleSftpMounts.length > 0 ? (
                <VStack alignment="leading" spacing={8}>
                  <Text font="subheadline" foregroundStyle="secondaryLabel">SFTP 目录</Text>
                  <LazyVGrid columns={[{ size: { type: "adaptive", min: 80, max: 110 } }]} spacing={12}>
                    {visibleSftpMounts.map(mount => (
                      <DirectoryGridCard key={mount.id} name={mount.name} icon="network" iconColor="systemBlue" subtitle={mount.host}
                        onTap={() => openSftpMount(mount)} marqueeEnabled={settings?.gridFileNameMarquee} isFocused={isFocused}
                        contextMenuItems={[
                          { title: "编辑", systemImage: "pencil", action: () => editSftpMount(mount) },
                          { title: "取消挂载", systemImage: "trash", role: "destructive", action: () => unmountSftp(mount) },
                        ]} />
                    ))}
                  </LazyVGrid>
                </VStack>
              ) : null}
              {filteredSystemDirs.length === 0 && displayBookmarks.length === 0 && visibleSftpMounts.length === 0 ? (
                <VStack alignment="center" spacing={12} padding={{ top: 60 }} frame={{ maxWidth: "infinity" }}>
                  <Image systemName="magnifyingglass" font="largeTitle" foregroundStyle="secondaryLabel" />
                  <Text font="callout" foregroundStyle="secondaryLabel">
                    未找到匹配的目录
                  </Text>
                </VStack>
              ) : null}
            </VStack>
          </ScrollView>
        ) : (
          <List listStyle="plain" {...sharedContainerProps}>
            {/* ── 本机 / 系统目录（不可删除） ── */}
            {filteredSystemDirs.length > 0 ? (
              <Section title={query ? "系统目录" : undefined}>
                {filteredSystemDirs.map((sysDir, idx) => {
                  const count = systemDirCounts.get(sysDir.name);
                  const sysFile = {
                    name: sysDir.name,
                    path: sysDir.path,
                    isDirectory: true,
                    size: 0,
                    modificationDate: Date.now(),
                    extension: "",
                    icon: (sysDir as any).icon || "folder.fill",
                    iconColor: "systemGray",
                    category: "folder",
                  } as any;
                  return (
                    <FileListItem
                      key={sysDir.name}
                      file={{
                        ...sysFile,
                        name: sysDir.displayName || sysDir.name,
                      }}
                      destination={<GeneralBrowser dirPath={sysDir.path} dirName={sysDir.displayName || sysDir.name} rootPath={sysDir.path} refreshKey={directoryDropRefreshKey} settings={settings} onSettingsChange={onSettingsChange} />}
                      subtitle={showFolderItemCounts !== false && count != null ? `${count} 项` : (sysDir as any).tag || "本机"}
                      subtitleForegroundStyle="tertiaryLabel"
                      hideTopSeparator={idx === 0}
                      navPath={navPath}
                      navPageId={"browser:" + sysDir.path}
                      trailingActions={[
                        {
                          title: "简介",
                          systemImage: "info.circle",
                          action: () => {
                            const fakeBm: Bookmark = { name: sysDir.displayName || sysDir.name, path: sysDir.path, bookmarkId: "" };
                            Navigation.present({ element: <BookmarkInfoDialog bookmark={fakeBm} />, modalPresentationStyle: "pageSheet" });
                          },
                        },
                      ]}
                      leadingActions={[{ title: "重命名", systemImage: "pencil", action: () => handleSystemRename(sysDir.name) }]}
                      contextMenuItems={[
                        {
                          title: "简介",
                          systemImage: "info.circle",
                          action: () => {
                            const fakeBm: Bookmark = { name: sysDir.displayName || sysDir.name, path: sysDir.path, bookmarkId: "" };
                            Navigation.present({ element: <BookmarkInfoDialog bookmark={fakeBm} />, modalPresentationStyle: "pageSheet" });
                          },
                        },
                        { title: "重命名", systemImage: "pencil", action: () => handleSystemRename(sysDir.name) },
                      ]}
                    />
                  );
                })}
              </Section>
            ) : null}

            {/* ── 已挂载目录 ── */}
            {displayBookmarks.length > 0 ? (
              <Section title={query ? "已挂载目录" : undefined}>
                <ForEach
                  data={forEachData}
                  builder={(bookmark, index) => {
                    const dirPath = getBookmarkPath(bookmark);
                    const bookmarkAsFile = {
                      name: bookmark.name,
                      path: bookmark.path,
                      isDirectory: true,
                      size: 0,
                      modificationDate: Date.now(),
                      extension: "",
                      icon: "folder.fill",
                      iconColor: "systemBlue",
                      category: "folder",
                    } as any;
                    const isAccessible = dirPath != null && !inaccessiblePaths.has(bookmark.path);
                    const isSelected = selectedNames.has(bookmark.name);
                    if (selectMode) {
                      return (
                        <FileListItem
                          key={bookmark.id}
                          file={bookmarkAsFile}
                          hideTopSeparator={index === 0}
                          selectMode={{
                            isSelected,
                            onToggle: () => toggleSelect(bookmark.name),
                          }}
                        />
                      );
                    }
                    return (
                      <FileListItem
                        key={bookmark.id}
                        file={bookmarkAsFile}
                        destination={isAccessible ? <GeneralBrowser dirPath={dirPath} dirName={bookmark.name} rootPath={dirPath} refreshKey={directoryDropRefreshKey} settings={settings} onSettingsChange={onSettingsChange} /> : undefined}
                        subtitle={
                          isAccessible
                            ? showFolderItemCounts !== false && folderCounts.has(bookmark.path)
                              ? `${folderCounts.get(bookmark.path)} 项`
                              : "文件夹"
                            : "⚠ 软件更新导致路径变化，无法访问，请重新挂载"
                        }
                        subtitleForegroundStyle={isAccessible ? undefined : "red"}
                        hideTopSeparator={index === 0}
                        navPath={isAccessible ? navPath : undefined}
                        navPageId={isAccessible ? "browser:" + dirPath : undefined}
                        trailingActions={[
                          { title: "取消挂载", systemImage: "trash", role: "destructive", action: () => handleRemoveBookmark(bookmark) },
                          {
                            title: "简介",
                            systemImage: "info.circle",
                            action: () => {
                              Navigation.present({ element: <BookmarkInfoDialog bookmark={bookmark} />, modalPresentationStyle: "pageSheet" });
                            },
                          },
                        ]}
                        leadingActions={[
                          { title: "重命名", systemImage: "pencil", action: () => handleRename(bookmark, onRefresh) },
                        ]}
                      />
                    );
                  }}
                  editActions={query ? undefined : "move"}
                />
              </Section>
            ) : null}
            {visibleSftpMounts.length > 0 ? (
              <Section title="SFTP 目录">
                {visibleSftpMounts.map(mount => (
                  <Button key={mount.id} action={() => openSftpMount(mount)} buttonStyle="plain" trailingSwipeActions={{
                    allowsFullSwipe: false,
                    actions: [
                      <Button title="取消挂载" systemImage="trash" role="destructive" action={() => unmountSftp(mount)} />,
                      <Button title="编辑" systemImage="pencil" tint="accentColor" action={() => editSftpMount(mount)} />,
                    ],
                  }}>
                    <HStack spacing={12} frame={{ maxWidth: "infinity" }} contentShape="rect">
                      <Image systemName="network" foregroundStyle="systemBlue" frame={{ width: 28, height: 28 }} />
                      <VStack alignment="leading" spacing={2}>
                        <Text foregroundStyle="label" lineLimit={1}>{mount.name}</Text>
                        <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={1}>{mount.host}</Text>
                      </VStack>
                      <Spacer />
                      <Image systemName="chevron.right" font="caption" foregroundStyle="tertiaryLabel" />
                    </HStack>
                  </Button>
                ))}
              </Section>
            ) : null}
          </List>
        )}
      </VStack>
    </NavigationStack>
  );
}

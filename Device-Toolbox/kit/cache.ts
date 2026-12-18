import { tr } from "../core/i18n";
// 图标按 Bundle ID 落盘，跨页共享最近解码的图片和未完成的请求。
import { debugMessage, describeError } from "../core/debug";
import { clearStoreLinkCache } from "./appStore";
import { formatBytes } from "./services";

/** 图标缓存目录。放文档目录下，和主屏备份并列。 */
function iconDirectory(): string {
  return `${FileManager.documentsDirectory}/缓存/图标`;
}

/** bundle ID 直接当文件名不安全（有点号没关系，但别的字符要挡）。 */
function iconPath(bundleId: string): string {
  return `${iconDirectory()}/${bundleId.replace(/[^A-Za-z0-9._-]/g, "_")}.png`;
}

/** 读缓存里已有的图标。缺的不在返回值里，由调用方去设备上取。 */
async function loadCachedIcons(bundleIds: string[]): Promise<Map<string, Uint8Array>> {
  const found = new Map<string, Uint8Array>();
  const dir = iconDirectory();
  if (!(await FileManager.exists(dir))) return found;
  const read = async (bundleId: string) => {
    const path = iconPath(bundleId);
    try {
      if (await FileManager.exists(path)) found.set(bundleId, await FileManager.readAsBytes(path));
    } catch (error) {
      // 单个文件坏了不影响其余，当成没缓存重取就行
      debugMessage("cache", "图标缓存读不出 {0} {1}", bundleId, describeError(error));
    }
  };
  for (let i = 0; i < bundleIds.length; i += 4) {
    await Promise.all(bundleIds.slice(i, i + 4).map(read));
  }
  debugMessage("cache", "图标缓存命中 {0}/{1}", found.size, bundleIds.length);
  return found;
}

async function saveCachedIcons(icons: Map<string, Uint8Array>): Promise<void> {
  const generation = cacheGeneration;
  if (icons.size === 0) return;
  const dir = iconDirectory();
  await FileManager.createDirectory(dir, true);
  for (const [bundleId, png] of icons) {
    if (cacheGeneration !== generation) return;
    try {
      await FileManager.writeAsBytes(iconPath(bundleId), png);
    } catch (error) {
      debugMessage("cache", "图标缓存写不进 {0} {1}", bundleId, describeError(error));
    }
  }
  debugMessage("cache", "图标缓存写入 {0} 个", icons.size);
}

// ── 取图标的统一流程 ──────────────────────────────────────────────────────

/** 默认读写文件，测试可注入内存缓存。 */
interface IconCacheIO {
  load(bundleIds: string[]): Promise<Map<string, Uint8Array>>;
  save(icons: Map<string, Uint8Array>): Promise<void>;
}

const fileIconCache: IconCacheIO = { load: loadCachedIcons, save: saveCachedIcons };

/** 分批交付缺失的图标，调用方始终可以回报进度。 */
export type IconFetcher = (
  missing: string[],
  onProgress: (done: number, total: number) => void,
  onBatch: (batch: Map<string, Uint8Array>) => void,
) => Promise<Map<string, Uint8Array>>;

interface IconLoadHooks {
  /** 缓存里命中的，一次交出。 */
  onCached?: (icons: Map<string, Uint8Array>) => void;
  /** 从设备取到的，每取够一批交一次。 */
  onFetched?: (batch: Map<string, Uint8Array>) => void;
  /** 只算缺的那几个：已取几个 / 一共要取几个。 */
  onProgress?: (done: number, total: number) => void;
}

/** 先读磁盘，再按批保存缺失的图标。手动刷新跳过读盘，传输中断时保留已完成的批次。 */
export async function loadIconsWithCache(
  bundleIds: string[],
  fetchMissing: IconFetcher,
  hooks: IconLoadHooks = {},
  options: { refresh?: boolean; cache?: IconCacheIO } = {},
): Promise<{ cached: number; fetched: number }> {
  const generation = cacheGeneration;
  const cache = options.cache ?? fileIconCache;
  const cached = options.refresh ? new Map<string, Uint8Array>() : await cache.load(bundleIds);
  if (generation !== cacheGeneration) return { cached: 0, fetched: 0 };
  if (cached.size > 0) hooks.onCached?.(cached);
  const missing = bundleIds.filter((id) => !cached.has(id));
  if (missing.length === 0) return { cached: cached.size, fetched: 0 };

  const report = (done: number, total: number) => hooks.onProgress?.(done, total);
  report(0, missing.length);
  const saves: Promise<void>[] = [];
  const delivered = new Set<string>();
  const deliver = (batch: Map<string, Uint8Array>) => {
    if (generation !== cacheGeneration) return;
    for (const id of batch.keys()) delivered.add(id);
    saves.push(cache.save(batch).catch((error) => debugMessage("cache", "图标缓存写不进 {0}", describeError(error))));
    hooks.onFetched?.(batch);
  };
  try {
    const fetched = await fetchMissing(missing, report, deliver);
    // 取图标的函数没分批交出来的（不是每个实现都分批），这里补交、补存
    const rest = new Map<string, Uint8Array>();
    for (const [id, png] of fetched) if (!delivered.has(id)) rest.set(id, png);
    if (rest.size > 0) deliver(rest);
    return { cached: cached.size, fetched: fetched.size };
  } finally {
    await Promise.allSettled(saves);
  }
}

// 页面只保留自身需要的图片。跨页按最近使用顺序复用解码结果，进行中的读盘和设备请求也共享。
type Images = Map<string, UIImage>;
const imageLimit = 192;
const recent: Images = new Map();
const loading = new Map<string, Promise<Images>>();
let cacheGeneration = 0;

// 全量任务可能跨多个批次，清空缓存后不要让旧任务继续填回去。
export function iconCacheGeneration() {
  return cacheGeneration;
}

function remember(id: string, image: UIImage) {
  recent.delete(id);
  recent.set(id, image);
  if (recent.size > imageLimit) recent.delete(recent.keys().next().value!);
}

/** 只接收一小批 ID，避免大清单同时持有所有 PNG 和 UIImage。 */
export async function loadIconImages(
  ids: string[], fetch: IconFetcher, show: (images: Images) => void, refresh = false,
): Promise<void> {
  const generation = cacheGeneration;
  const hits: Images = new Map();
  const missing: string[] = [];
  const joined = new Map<string, Promise<Images>>();
  for (const id of new Set(ids)) {
    const pending = loading.get(id);
    const image = recent.get(id);
    if (pending) joined.set(id, pending);
    else if (!refresh && image) {
      remember(id, image);
      hits.set(id, image);
    } else missing.push(id);
  }
  if (hits.size) show(hits);

  if (!missing.length && !joined.size) return;

  const read = async () => {
    const images: Images = new Map();
    const decode = (bytes: Map<string, Uint8Array>) => {
      if (generation !== cacheGeneration) return;
      const batch: Images = new Map();
      for (const [id, png] of bytes) {
        const data = Data.fromUint8Array(png);
        const image = data && UIImage.fromData(data);
        if (!image) continue;
        remember(id, image);
        images.set(id, image);
        batch.set(id, image);
      }
      if (batch.size) show(batch);
    };
    await loadIconsWithCache(missing, fetch, { onCached: decode, onFetched: decode }, { refresh });
    return images;
  };

  const own = async () => {
    if (!missing.length) return;
    const task = read();
    for (const id of missing) loading.set(id, task);
    try {
      await task;
    } finally {
      for (const id of missing) if (loading.get(id) === task) loading.delete(id);
    }
  };
  const reuse = async () => {
    if (!joined.size) return;
    // 强制刷新仍等待同批请求完成，但无需收集即将被替换的图片。
    const shared = refresh ? null : new Map<string, UIImage>();
    await Promise.all(Array.from(joined, async ([id, task]) => {
      const images = await task;
      if (!shared) return;
      const image = images.get(id);
      if (image) shared.set(id, image);
    }));
    if (generation !== cacheGeneration) return;
    if (!shared) await loadIconImages([...joined.keys()], fetch, show, true);
    else if (shared.size) show(shared);
  };
  await Promise.all([own(), reuse()]);
}

// ── 登记：所有缓存都在这张表里 ────────────────────────────────────────────

/** 存在 Storage 里的缓存键。只登记「重算得出来」的，用户设置不算缓存。 */
const STORAGE_CACHE_KEYS = ["appSizes", "storeLinks"];

export interface CacheEntry {
  name: string;
  detail: string;
  /** 占用字节；算不出来为 null。 */
  bytes: number | null;
}

async function iconCacheInfo(): Promise<CacheEntry> {
  const dir = iconDirectory();
  if (!(await FileManager.exists(dir))) return { name: tr("App 图标"), detail: "没有缓存", bytes: 0 };
  try {
    const names = await FileManager.readDirectory(dir);
    let total = 0;
    for (const name of names) {
      const path = name.startsWith("/") ? name : `${dir}/${name}`;
      total += (await FileManager.stat(path)).size;
    }
    return { name: tr("App 图标"), detail: tr("{0} 个", names.length), bytes: total };
  } catch (error) {
    debugMessage("cache", "算图标缓存大小失败 {0}", describeError(error));
    return { name: tr("App 图标"), detail: tr("算不出来"), bytes: null };
  }
}

/** 给界面看的缓存清单。 */
export async function cacheSummary(): Promise<CacheEntry[]> {
  const entries: CacheEntry[] = [await iconCacheInfo()];
  const sizes = Storage.get<{ sizes?: Record<string, unknown> }>("appSizes");
  const sizeCount = sizes?.sizes ? Object.keys(sizes.sizes).length : 0;
  entries.push({ name: tr("App 占用空间"), detail: sizeCount > 0 ? tr("{0} 个", sizeCount) : "没有缓存", bytes: null });
  const links = Storage.get<Record<string, unknown>>("storeLinks");
  const linkCount = links ? Object.keys(links).length : 0;
  entries.push({ name: tr("App Store 链接"), detail: linkCount > 0 ? tr("{0} 个", linkCount) : "没有缓存", bytes: null });
  return entries;
}

export function cacheSizeText(entries: CacheEntry[]): string {
  if (!entries.some(entry => entry.bytes !== null)) return "—";
  return formatBytes(entries.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0));
}

/**
 * 清掉全部缓存，包括内存里的那几份。
 * 只删缓存，不碰设置和主屏备份。
 */
export async function clearAllCaches(): Promise<void> {
  cacheGeneration++;
  recent.clear();
  loading.clear();
  const dir = iconDirectory();
  if (await FileManager.exists(dir)) {
    await FileManager.remove(dir).catch((error) => debugMessage("cache", "删图标缓存失败 {0}", describeError(error)));
  }
  for (const key of STORAGE_CACHE_KEYS) Storage.remove(key);
  // 内存里那份也要扔，不然界面还显示着旧数据
  clearStoreLinkCache();
  debugMessage("cache", "缓存已清空");
}

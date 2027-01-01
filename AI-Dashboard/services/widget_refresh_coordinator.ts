// 同一脚本实例共用 Promise。不同小组件实例用账号 ID 竞争短期刷新权，
// 数据库只记录请求标识和时间，不保存凭据或配额。网络请求不占用数据库事务。
const running = new Map<string, Promise<void>>()
const LEASE_MS = 15_000
const WRITE_GRACE_MS = 2_000
const WAIT_MS = 8_000
type Lease = { owner: string; stamp: number }
type Mode = "automatic" | "manual"
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

let database: Promise<SQLite.Database | null> | undefined

async function retryBusy<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation()
    } catch (error) {
      if (attempt >= 2 || !/busy|locked|繁忙|锁定|鎖定/i.test(String(error))) throw error
      await delay(40 * (attempt + 1))
    }
  }
}

async function openDatabase() {
  // 保留默认日志模式，避免多个进程首次打开时同时切换日志模式而争用独占锁。
  const db = SQLite.open(FileManager.appGroupDocumentsDirectory + "/ai-dashboard-widget-refresh.sqlite", {
    foreignKeysEnabled: true, readonly: false, journalMode: "default",
    busyMode: 0.5, maximumReaderCount: 1, label: "AI Dashboard Widget",
  })
  await db.execute("CREATE TABLE IF NOT EXISTS refresh (id TEXT PRIMARY KEY, owner TEXT NOT NULL, stamp INTEGER NOT NULL)")
  await db.execute("DELETE FROM refresh WHERE stamp < ?", [Date.now() - 86_400_000])
  return db
}

const storageKey = (id: string) => "ai_dashboard_widget_lease_v1:" + id

async function readLease(db: SQLite.Database | null, id: string) {
  return db
    ? db.fetchOne<Lease>("SELECT owner, stamp FROM refresh WHERE id = ?", [id])
    : Storage.get<Lease>(storageKey(id))
}

async function claim(db: SQLite.Database | null, id: string, owner: string, mode: Mode) {
  const now = Date.now()
  // 给跨进程快照落盘留出时间。已完成的请求不会阻止下一次手动刷新。
  const activeCutoff = now - LEASE_MS
  const completedCutoff = mode === "automatic" ? now - WRITE_GRACE_MS : now
  const maxStamp = now + LEASE_MS
  if (db) {
    await db.execute(
      `INSERT INTO refresh (id, owner, stamp) VALUES (?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET owner = excluded.owner, stamp = excluded.stamp
       WHERE refresh.stamp > ? OR refresh.stamp <= CASE WHEN refresh.owner = '' THEN ? ELSE ? END`,
      [id, owner, now, maxStamp, completedCutoff, activeCutoff]
    )
  } else {
    // 旧宿主或扩展未获数据库权限时，尽力通过脚本私有 Storage 协调。
    const key = storageKey(id)
    const current = Storage.get<Lease>(key)
    if (current && current.stamp <= maxStamp &&
        current.stamp > (current.owner ? activeCutoff : completedCutoff)) return current
    if (!Storage.set(key, { owner, stamp: now })) return null
    await delay(60)
  }
  return readLease(db, id)
}

async function release(db: SQLite.Database | null, id: string, owner: string) {
  if (db) {
    await db.execute("UPDATE refresh SET owner = '', stamp = ? WHERE id = ? AND owner = ?", [Date.now(), id, owner])
  } else {
    const key = storageKey(id)
    if (Storage.get<Lease>(key)?.owner === owner) Storage.set(key, { owner: "", stamp: Date.now() })
  }
}

async function runShared(id: string, mode: Mode, query: () => Promise<unknown>) {
  const db = await (database ??= retryBusy(openDatabase).catch(() => null))
  const owner = UUID.string()
  const acquire = () => retryBusy(() => claim(db, id, owner, mode)).catch(() => null)
  let lease = await acquire()

  if (lease?.owner && lease.owner !== owner) {
    // 等待其他实例发布快照。若它已被系统终止，手动操作可在标记过期后接手。
    const expires = lease.stamp + LEASE_MS
    const deadline = Math.min(Date.now() + WAIT_MS, expires)
    while (Date.now() < deadline) {
      await delay(150)
      const current = await retryBusy(() => readLease(db, id))
      if (current?.owner !== lease.owner) return
    }
    if (mode !== "manual" || Date.now() < expires) return
    lease = await acquire()
  }

  if (!lease) {
    // 无法确认刷新权时不放大自动请求，仍允许手动查询。
    if (mode === "manual") await query()
    return
  }
  if (lease.owner !== owner) return
  try {
    await query()
  } finally {
    await retryBusy(() => release(db, id, owner)).catch(() => {}) // 异常退出后由过期时间兜底
  }
}

export function coordinateWidgetRefresh(id: string, mode: Mode, query: () => Promise<unknown>): Promise<void> {
  const pending = running.get(id)
  if (pending) return pending
  const task = runShared(id, mode, query).finally(() => running.delete(id))
  running.set(id, task)
  return task
}

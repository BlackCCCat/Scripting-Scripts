import type { DisplayRow } from "../shared/types"
import { osascript, run } from "../macos/System"

export type AppBadge = {name?: string, icon?: UIImage}
export type Badges = Record<string, AppBadge>

function identity(row: DisplayRow) {
  const process = row.processes[0]
  const id = row.ownerBundle || row.player?.bundle || process?.bundleIdentifier || process?.name || ""
  return /^[a-z0-9-]+(?:[.][a-z0-9-]+)+$/i.test(id) ? id : ""
}

export function badgeKey(row: DisplayRow) {
  return row.browser || row.pid + "/" + (identity(row) || row.id)
}

export function iconCommand(pids: number[], safariPids: readonly number[] = [], chromePids: readonly number[] = [],
  bundles: Record<number, string> = {}) {
  const ids = [...new Set(pids.filter(pid => Number.isInteger(pid) && pid > 0 && pid <= 0x7fffffff))]
  const registered = ids.map(pid => [pid, bundles[pid]]).filter(([, id]) => typeof id === "string" && /^[a-z0-9.-]+$/i.test(id))
  // Resolve only audio PIDs. Some helpers are not NSRunningApplications.
  const query = ids.filter(pid => pid < 100000)
  const paths = query.length ? "/bin/ps -ww -p " + query.join(",") + " -o pid=,comm=" : "/usr/bin/true"
  return paths + " | " + osascript(`
ObjC.import("AppKit");
const ws = $.NSWorkspace.sharedWorkspace;
function png(image) {
  const rep = $.NSBitmapImageRep.alloc
    .initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel(
      null, 72, 72, 8, 4, true, false, $.NSDeviceRGBColorSpace, 0, 0
    );
  $.NSGraphicsContext.saveGraphicsState;
  try {
    $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
    image.drawInRectFromRectOperationFraction($.NSMakeRect(0, 0, 72, 72), $.NSZeroRect, $.NSCompositeCopy, 1);
  } finally {
    $.NSGraphicsContext.restoreGraphicsState;
  }
  const data = rep.representationUsingTypeProperties($.NSPNGFileType, $({}));
  return ObjC.unwrap(data.base64EncodedStringWithOptions(0));
}
const safari = new Set(${JSON.stringify(ids.filter(pid => safariPids.includes(pid)))});
const chrome = new Set(${JSON.stringify(ids.filter(pid => chromePids.includes(pid)))});
const registered = new Map(${JSON.stringify(registered)});
const paths = new Map();
const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const input = ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data,$.NSUTF8StringEncoding)) || "";
for (const line of input.split("\\n")) {
  const parts = line.match(/^\\s*(\\d+)\\s+(.+)$/);
  if (parts) paths.set(Number(parts[1]),parts[2]);
}
const result = {}, cache = Object.create(null);
function outer(path) {
  const match = path && path.match(/^.*?\\.app(?=\\/|$)/i);
  return match && match[0];
}
function lookup(bundle) {
  if (!bundle) return;
  const url = ws.URLForApplicationWithBundleIdentifier(bundle);
  if (!url.isNil()) return outer(ObjC.unwrap(url.path));
}
${JSON.stringify(ids)}.forEach(function(pid) {
  try {
    const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
    const browser = chrome.has(pid) ? "com.google.Chrome" : safari.has(pid) ? "com.apple.Safari" : "";
    let path = browser ? lookup(browser) : outer(paths.get(pid));
    if (!path && !app.isNil() && !app.bundleURL.isNil()) path = outer(ObjC.unwrap(app.bundleURL.path));
    if (!path) path = lookup(registered.get(pid));
    if (!path) return;
    if (!cache[path]) {
      const name = ObjC.unwrap($.NSFileManager.defaultManager.displayNameAtPath(path)).replace(/\\.app$/i,"");
      const badge = {name};
      try { badge.png = png(ws.iconForFile(path)); } catch (_) {}
      cache[path] = badge;
    }
    result[pid] = cache[path];
  } catch (_) {}
});
JSON.stringify(result);`, "JavaScript")
}

export async function loadBadges(rows: DisplayRow[]) {
  const pids = rows.map(row => row.pid)
  const safari = rows.filter(row => row.browser === "Safari").map(row => row.pid)
  const chrome = rows.filter(row => row.browser === "Google Chrome").map(row => row.pid)
  const bundles = Object.fromEntries(rows.map(row => [row.pid, identity(row)]))
  const badges = JSON.parse(await run(iconCommand(pids, safari, chrome, bundles)))
  const result: Badges = {}
  for (const row of rows) {
    const item = badges[row.pid]
    if (item) result[badgeKey(row)] = {
      name: row.browser || item.name,
      icon: item.png ? UIImage.fromBase64String(item.png) ?? undefined : undefined,
    }
  }
  return result
}

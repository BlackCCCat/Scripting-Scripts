import { execute } from "../macos/Native"
import type { Adjustment, AudioProcess, Browser, Page, Sound } from "../shared/types"

// Electron can expose only the bundle ID of the process producing audio.
// Keep that process intact and use its owner solely for display and transport.
export function helperOwner(p: AudioProcess) {
  const bundle = p.bundleIdentifier || p.name || ""
  return /^([a-z0-9-]+(?:[.][a-z0-9-]+)+)[.]helper(?:[.](?:renderer|gpu|plugin|utility))?$/i.exec(bundle)?.[1]
}

export function browserFor(bundle: string | null, name: string): Browser | undefined {
  if (/^com\.apple\.Safari(\.|$)/i.test(bundle ?? "") || /^Safari(?:\s|[(:（：-]|$)/i.test(name)) return "Safari"
  if (/^com\.google\.Chrome(\.|$)/i.test(bundle ?? "") || /^(?:Google Chrome(?:\s|[(:（：-]|$)|Chrome Helper(?:\s|$))/i.test(name)) return "Google Chrome"
}

// Never insert titles, URLs or arbitrary web content in the control script.
// A moved or reloaded document must fail the identity check before any write.
type MediaChange = Adjustment & {playing?: boolean}
export function mediaCode(target?: {stamp: number, change: MediaChange}, statusOnly = false, skipIcon = false) {
  const stamp = target?.stamp
  const level = target?.change.level
  const muted = target?.change.muted
  if (target && (!Number.isFinite(stamp) || !stamp)) throw Error("无效页面")
  if (level != null && (!Number.isFinite(level) || level < 0 || level > 100)) throw Error("无效音量")
  const script = `(() => {
    if (!/^https?:$/.test(location.protocol)) return "";
    const stamp = performance.timeOrigin;
    ${target ? "if (stamp !== " + Number(stamp) + ") return '';" : ""}
    const media = [];
    const visit = root => {
      for (const m of root.querySelectorAll("audio,video")) {
        if (!m.ended && (!m.paused || m.currentTime > 0 || m.played?.length > 0)) media.push(m);
      }
      for (const frame of root.querySelectorAll("iframe")) {
        try { if (frame.contentDocument) visit(frame.contentDocument); } catch {}
      }
      if (!media.length) {
        for (const node of root.querySelectorAll("*")) {
          if (node.shadowRoot) visit(node.shadowRoot);
        }
      }
    };
    visit(document);
    if (!media.length) return "";
    ${target?.change.playing === false ? `const current = media.find(m => !m.paused);
        if (current) document[Symbol.for("AudioVolume.paused")] = current;
        for (const m of media) if (!m.paused) m.pause();` :
      target?.change.playing === true ? `if (media.every(m => m.paused)) {
        const previous = media.find(m => m === document[Symbol.for("AudioVolume.paused")]);
        (previous || media[0]).play().catch(() => {});
      }` : ""}
    ${level == null ? "" : "for (const m of media) m.volume = " + (level / 100) + ";"}
    ${muted == null ? "" : "for (const m of media) m.muted = " + (muted === true) + ";"}
    const first = media.find(m => !m.paused) || media.find(m => m === document[Symbol.for("AudioVolume.paused")]) || media[0];
    const sound = {level: Math.round(first.volume * 100), muted: media.every(m => m.muted)};
  `
  if (target || statusOnly) {
    const result = !target ? '{stamp, playing: !first.paused, title:"", ...sound}' :
      target.change.playing == null && !statusOnly ? 'sound' : '{...sound, playing: !first.paused}'
    return script + "return JSON.stringify(" + result + ");})()"
  }
  const details = `return JSON.stringify({...sound, stamp, icon, playing: !first.paused,
      title: (document.title || location.hostname).slice(0, 100)});
  })()`
  if (skipIcon) return script + 'const icon = "";' + details
  return script + `let icon = "";
    try {
      const link = document.querySelector('link[rel~="icon"]');
      let src = new URL(link?.href || "/favicon.ico", location.href);
      if (src.origin !== location.origin) src = new URL("/favicon.ico", location.href);
      if (src.origin === location.origin && src.protocol === "https:") {
        // Let the browser load the same-origin icon before the second read.
        const key = Symbol.for("AudioVolume.favicon");
        let img = document[key];
        if (!img || img.src !== src.href) {
          img = new Image();
          img.referrerPolicy = "no-referrer";
          document[key] = img;
          setTimeout(() => { if (document[key] === img) delete document[key]; }, 3000);
          img.src = src.href;
        }
        if (img.complete && img.naturalWidth) {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 48;
          canvas.getContext("2d").drawImage(img, 0, 0, 48, 48);
          icon = canvas.toDataURL("image/png").split(",")[1];
        }
      }
    } catch {}` + details
}

export function pageID(p: Page) { return p.win + ":" + p.tab + ":" + p.stamp }

// In-memory only. No URL, title, media status or control target survives
// the panel in this cache. A reload creates a different document stamp.
export class PageIcons {
  private readonly icons = new Map<string, string>()
  private key(p: Page) { return p.browser + ":" + pageID(p) }
  apply(pages: Page[]) {
    return pages.map(p => {
      const key = this.key(p)
      if (p.icon) {
        this.icons.delete(key)
        this.icons.set(key, p.icon)
        if (this.icons.size > 48) this.icons.delete(this.icons.keys().next().value!)
        return p
      }
      return {...p, icon: this.icons.get(key)}
    })
  }
}

// Only the latest sound and playback state should seed a new disclosure.
// Reuse labels exclusively for an identical browser, window, tab and document.
export function previewPages(known: Page[], previous: Page[] = []) {
  const labels = new Map(previous.map(page => [pageID(page), page]))
  return known.map((page, i) => {
    const match = labels.get(pageID(page))
    const old = match?.browser === page.browser ? match : undefined
    return {...page, title: old?.title || "网页 " + (i + 1), icon: page.icon || old?.icon}
  })
}

function instruction(browser: Browser, js: string, tab = "t") {
  const code = JSON.stringify(js)
  return browser === "Safari" ? "do JavaScript " + code + " in " + tab : "execute " + tab + " javascript " + code
}

function validateTab({win, tab}: Page) {
  if (!Number.isSafeInteger(win) || win <= 0 || !Number.isSafeInteger(tab) || tab <= 0) throw Error("无效标签页")
}

export function pageScript(browser: Browser, target?: {page: Page, change: MediaChange}, statusOnly = false, only?: Page[], background = false) {
  if (browser !== "Safari" && browser !== "Google Chrome") throw Error("未知浏览器")
  // Chrome's tab index shifts when a neighbouring tab closes. Its scripting
  // dictionary supplies a stable text ID. Safari only exposes the index.
  const safari = browser === "Safari"
  const tabRef = (id: number) => safari ? "tab " + id : 'tab id "' + id + '"'
  const cached: string[] = []
  const tabs = only?.map(p => {
    validateTab(p)
    const tab = '"' + p.win + ':' + p.tab + '"'
    if (p.icon) cached.push(tab)
    return tab
  })
  const filter = tabs?.join(",")
  const allCached = cached.length > 0 && cached.length === tabs?.length
  const code = mediaCode(target && {stamp: target.page.stamp, change: target.change}, statusOnly, allCached)
  const header = `if application "${browser}" is not running then return "offline"
try
with timeout of ${background ? 1 : 3} seconds
tell application "${browser}"`
  const footer = `end tell
end timeout
on error errMsg number errNum
  if errNum is -1743 then return "denied"
  if errNum is 8 or errNum is 12 or errMsg contains "JavaScript" then return "blocked"
  return "failed"
end try`
  if (target) {
    const {win, tab} = target.page
    validateTab(target.page)
    return `${header}
    set w to window id ${safari ? win : JSON.stringify(String(win))}
    ${safari ? "" : 'if mode of w is not "normal" then return ""'}
    set t to ${tabRef(tab)} of w
    return ${instruction(browser, code)}
    ${footer}`
  }
  // For a single known player, skip enumerating tabs and resolving each
  // AppleScript reference. Verify the window before reading the current tab.
  if (background && statusOnly && only?.length === 1) {
    const {win, tab} = only[0]
    const window = safari ? "front window" : 'window id "' + win + '"'
    return `${header}
    try
      ${safari ? 'if id of front window is not ' + win + ' then return ""' :
        'if mode of ' + window + ' is not "normal" then return ""'}
      set v to ${instruction(browser, code, tabRef(tab) + " of " + window)}
      if v is missing value or v is "" then return ""
      if v contains linefeed or v contains return then return ""
      return "${win}:${tab}:" & v
    on error msg number n
      if n is -1728 then return ""
      error msg number n
    end try
    ${footer}`
  }
  const read = cached.length && !allCached && !statusOnly
    ? `if {${cached.join(",")}} contains ((wi as text) & ":" & (ti as text)) then
            set v to ${instruction(browser, mediaCode(undefined, false, true))}
          else
            set v to ${instruction(browser, code)}
          end if`
    : "set v to " + instruction(browser, code)
  return `${header}
    set rows to ""
    set restrictedWindow to false
    set failures to 0
    set successes to 0
    if (count of windows) is 0 then return ""
    repeat with w in ${safari ? "{front window}" : "windows"}
      ${safari ? "" : 'if mode of w is "normal" then'}
      set wi to id of w
      repeat with ${safari ? "ti" : "idx"} from 1 to (count of tabs of w)
        try
          ${safari ? "" : "set ti to id of tab idx of w"}
          ${filter ? 'if {' + filter + '} contains ((wi as text) & ":" & (ti as text)) then' : ""}
          set t to ${safari ? "tab ti" : "tab id ti"} of w
          ${read}
          set successes to successes + 1
          if v is not missing value and v is not "" then
            if v does not contain linefeed and v does not contain return then set rows to rows & wi & ":" & ti & ":" & v & linefeed
          end if
          ${filter ? "end if" : ""}
        on error errMsg number errNum
          if errNum is 8 or errNum is 12 or errMsg contains "JavaScript" then
            set restrictedWindow to true
            if errNum is 8 or errNum is 12 then exit repeat
          end if
          if errNum is -1743 then return "denied"
          if errNum is -1712 then error number errNum
          set failures to failures + 1
        end try
      end repeat
      ${safari ? "" : "end if"}
    end repeat
    if restrictedWindow and rows is "" then return "blocked"
    if successes is 0 and failures > 0 then return "failed"
    return rows
  ${footer}`
}

export function parsePages(browser: Browser, response: string) {
  const pages: Page[] = []
  for (const line of response.split("\n")) {
    const match = line.match(/^(\d+):(\d+):(.+)$/)
    if (!match || match[3].length > 24000) continue
    try {
      const {stamp, title, icon, level, muted, playing} = JSON.parse(match[3])
      if (!Number.isFinite(stamp) || stamp <= 0 || typeof title !== "string" ||
          typeof muted !== "boolean" || !Number.isInteger(level) || level < 0 || level > 100) continue
      pages.push({browser, win: Number(match[1]), tab: Number(match[2]), stamp, level, muted, playing: playing === true,
        title: title.slice(0, 100), icon: typeof icon === "string" && /^iVBORw0KGgo[A-Za-z0-9+/=]+$/.test(icon) ? icon : undefined})
    } catch {}
  }
  return pages.sort((a, b) => Number(b.playing) - Number(a.playing))
}

export async function adjustPage(page: Page, change: Adjustment): Promise<Sound> {
  const result = await execute(pageScript(page.browser, {page, change}))
  const s = JSON.parse(result)
  if (!Number.isInteger(s.level) || s.level < 0 || s.level > 100 || typeof s.muted !== "boolean")
    throw Error("网页状态已变化")
  return s
}

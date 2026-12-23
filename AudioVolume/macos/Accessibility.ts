import { osascript, run } from "./System"

type Target = {pid: number, bundle: string}
type PlaybackState = "playing" | "paused" | "toggle" | "denied" | "idle" | "changed" | "ok" | "unchanged" | "pending"

// Read only control metadata in the targeted app. Re-identify before pressing.
export function accessibilityScript(app: Target, press?: "playing" | "paused" | "toggle") {
  if (!Number.isSafeInteger(app.pid) || app.pid <= 0 || !/^[\w.-]+$/.test(app.bundle)) throw Error("无效应用")
  return String.raw`ObjC.import("AppKit");
ObjC.import("ApplicationServices");
(function () {
  const pid = ${app.pid}, bundle = ${JSON.stringify(app.bundle)}, expected = ${JSON.stringify(press ?? "")};
  function matches() {
    const a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
    return !a.isNil() && ObjC.unwrap(a.bundleIdentifier) === bundle;
  }
  if (!matches()) return "idle";
  if (!$.AXIsProcessTrusted()) return "denied";
  const app = $.AXUIElementCreateApplication(pid);
  $.AXUIElementSetMessagingTimeout(app, 0.15);
  function attr(el, key) {
    const ref = Ref();
    if (el && $.AXUIElementCopyAttributeValue(el, $(key), ref) === 0 && ref[0]) return ObjC.castRefToObject(ref[0]);
  }
  function text(el, key) {
    const v = attr(el, key);
    return v ? ObjC.unwrap(v) : "";
  }
  function children(el, key) {
    const a = attr(el, key || "AXChildren"), items = [];
    if (a) for (let i=0; i<Math.min(Number(a.count),60); i++) items.push(a.objectAtIndex(i));
    return items;
  }
  function state(label) {
    label = String(label || "").trim();
    if (/^(播放|继续播放|恢复播放|play|resume|resume playback)$/i.test(label)) return "paused";
    if (/^(暂停|暂停播放|pause|pause playback)$/i.test(label)) return "playing";
    if (/^(播放\s*[/／或]\s*暂停|play\s*(?:[/／]|or)\s*pause)$/i.test(label)) return "toggle";
  }
  const hits = [];
  function add(el, menu, id) {
    const keys = menu ? ["AXTitle","AXDescription","AXHelp"] : ["AXDescription","AXTitle","AXHelp"];
    let value;
    for (const key of keys) {
      const other = state(text(el,key));
      if (other && other !== "toggle") { value = other; break; }
      value = value || other;
      if (!value && !id && key === "AXTitle") return;
    }
    if (value && text(el, "AXEnabled")) hits.push({el, value});
  }
  // Endel may leave its audio stream open and its Playback menu stale.
  // Its Electron control exposes the same state via AXDOMClassList in
  // the background. Match stable suffixes, not generated class prefixes.
  if (bundle === "com.endel.endel") {
    function classes(el) {
      const list = attr(el,"AXDOMClassList");
      return list ? ObjC.deepUnwrap(list) : [];
    }
    function status(el) {
      const names = classes(el);
      if (!names.some(s => /(?:^|_)playback-control$/.test(s))) return;
      if (names.some(s => /(?:^|_)background-color-white$/.test(s))) return "paused";
      if (names.some(s => /(?:^|_)background-color-gray-1$/.test(s))) return "playing";
      return "toggle";
    }
    const queue = children(app, "AXWindows").slice(0,2);
    let budget = 160;
    while (queue.length) {
      for (const el of children(queue.shift())) {
        if (--budget < 0) return "idle";
        const role = text(el,"AXRole");
        if (/^AX(Group|ScrollArea|WebArea|SplitGroup|LayoutArea)$/.test(role)) queue.push(el);
        if (role === "AXButton" && text(el,"AXEnabled") && status(el)) hits.push(el);
      }
    }
    if (hits.length !== 1) return "idle";
    const button = hits[0], value = status(button);
    if (!expected) return value || "idle";
    if (!matches() || value !== expected || !text(button,"AXEnabled")) return "changed";
    if ($.AXUIElementPerformAction(button, $("AXPress")) !== 0) return "changed";
    if (expected === "toggle") return "ok";
    // Electron acknowledges AXPress before updating a background renderer.
    // Keep the same AX client and button alive until the action settles.
    const wanted = expected === "paused" ? "playing" : "paused";
    for (const seconds of [0.08, 0.12, 0.2, 0.35, 0.55]) {
      $.NSThread.sleepForTimeInterval(seconds);
      const now = status(button);
      if (now === wanted) return "ok";
      if (now !== expected || !text(button,"AXEnabled")) return "pending";
    }
    return "unchanged";
  }
  // Prefer the playback menu. Skip other menus, especially File and History.
  const bar = attr(app, "AXMenuBar");
  for (const entry of children(bar)) {
    if (!/^(播放|控制|播放控制|播放器|媒体|playback|controls|player|media|play)$/i.test(text(entry, "AXTitle"))) continue;
    for (const menu of children(entry)) for (const item of children(menu)) add(item, true);
  }
  // A generic Play/Pause menu may coexist with a stateful toolbar button.
  const combined = hits.length === 1 && hits[0].value === "toggle" ? hits.pop() : null;
  if (!hits.length) {
    const queue = children(app, "AXWindows").slice(0,3);
    let budget = 200;
    while (queue.length && budget > 0) {
      const parent = queue.shift();
      const buttons = [];
      for (const el of children(parent)) {
        if (--budget < 0) break;
        const role = text(el, "AXRole");
        if (/^AX(Group|Toolbar|SplitGroup|ScrollArea|LayoutArea|TabGroup)$/.test(role)) queue.push(el);
        if (role === "AXButton") buttons.push({el, id:text(el,"AXIdentifier")});
      }
      const transport = buttons.some(b => /^(backward|forward|previous|next)(\.end)?(\.fill)?$/i.test(b.id));
      for (const b of buttons) {
        if (!/^(play|pause|playpause)(\.circle)?(\.fill)?$/i.test(b.id) && (!transport || b.id)) continue;
        add(b.el, false, b.id);
      }
    }
  }
  if (combined && (!hits.length || (hits.length === 1 && hits[0].value === "toggle"))) {
    hits[0] = combined;
  }
  if (hits.length !== 1) return "idle";
  const hit = hits[0];
  if (!expected) return hit.value;
  if (hit.value !== expected || !matches() || !text(hit.el, "AXEnabled")) return "changed";
  return $.AXUIElementPerformAction(hit.el, $("AXPress")) === 0 ? "ok" : "changed";
})()`
}

export async function accessiblePlayer(app: Target, press?: "playing" | "paused" | "toggle") {
  return await run(osascript(accessibilityScript(app, press), "JavaScript"),
    press && app.bundle === "com.endel.endel" ? 4 : 2) as PlaybackState
}

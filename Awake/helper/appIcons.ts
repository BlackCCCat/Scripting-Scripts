export function iconCommand(pids: number[], dark: boolean): string {
  const ids = Array.from(new Set(pids.filter(pid =>
    Number.isInteger(pid) && pid > 0 && pid <= 0x7fffffff
  )))
  return `osascript -l JavaScript -e '
ObjC.import("AppKit");
$.NSAppearance.setCurrentAppearance($.NSAppearance.appearanceNamed(
  ${dark ? "$.NSAppearanceNameDarkAqua" : "$.NSAppearanceNameAqua"}
));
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
const result = {exec: png(ws.iconForFileType("public.unix-executable")), apps: {}};
const cache = Object.create(null);
${JSON.stringify(ids)}.forEach(function(pid) {
  try {
    const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
    if (app.isNil()) return;
    const url = app.bundleURL.isNil() ? app.executableURL : app.bundleURL;
    if (url.isNil()) return;
    // Prefer the outermost app for nested helpers and extensions.
    const match = ObjC.unwrap(url.path).match(/^.*?\\.app(?=\\/|$)/i);
    if (!match) return;
    const path = match[0];
    if (!cache[path]) cache[path] = png(ws.iconForFile(path));
    if (cache[path]) result.apps[pid] = cache[path];
  } catch (_) {
    // A process may exit while its icon is being resolved.
  }
});
JSON.stringify(result);'`
}

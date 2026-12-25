const MODULE_SECTION = /^(?:general|mitm|rule|script|(?:url|header|body|ip) rewrite|map local|host|ssid setting|panel|ponte|dhcp|mtproto|snell server|port forwarding|replica|(?:ruleset|wireguard|tailscale) .+)$/i

export class ModuleContentError extends Error {}

export class ModuleHTMLResponseError extends ModuleContentError {
  constructor() {
    super("服务器返回了 HTML 或其他网页标记，未写入模块文件")
  }
}

export function validateDownloadedModule(rawText: string): void {
  if (!rawText.trim()) throw new ModuleContentError("下载内容为空，已拒绝写入")

  let hasSection = false
  let inModuleSection = false
  let hasModuleContent = false
  let hasUnexpectedPreamble = false

  for (const rawLine of rawText.split(/\r\n?|\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    if (/^<(?:[!?]|\/?[a-z][\w:-]*(?=[\s/>]|$))/i.test(line)) {
      throw new ModuleHTMLResponseError()
    }
    if (/^(?:[#;]|\/\/)/.test(line)) {
      if (inModuleSection && /^#!include[ \t]+\S/i.test(line)) hasModuleContent = true
      continue
    }

    const section = line.match(/^\[([^\]]+)\](?:[ \t]+(?:[#;]|\/\/).*)?$/)
    if (section) {
      hasSection = true
      inModuleSection = MODULE_SECTION.test(section[1].trim().replace(/\s+/g, " "))
    } else if (inModuleSection) {
      hasModuleContent = true
    } else if (!hasSection) {
      hasUnexpectedPreamble = true
    }
  }

  if (!hasModuleContent || hasUnexpectedPreamble) {
    throw new ModuleContentError("下载内容不是有效的 Surge 模块，已拒绝写入")
  }
}

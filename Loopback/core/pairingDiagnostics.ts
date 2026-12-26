import { debugLog } from "./debug"

// FileManager may be unavailable or unable to stat a cloud item. Let Python
// attempt the actual open even if this best-effort snapshot is inconclusive.
function fileState(path: string) {
  try {
    if (!FileManager.existsSync(path)) return "missing"
    const stat = FileManager.statSync(path)
    return stat.type === "file" ? `file(${stat.size}B)` : stat.type
  } catch {
    return "unknown"
  }
}

export function logPairingFiles(cwd: string, entry: string, version: string) {
  debugLog("pairsetup", `Loopback=${version} Scripting=${Device.appVersion} OS=${Device.systemVersion}`,
    `cwd=python/ [${fileState(cwd)}] entry=pairing_local.py [${fileState(entry)}]`)
}

// Never echo raw stdout, exception arguments, source lines or private paths.
// Keep all traceback frames, including chained exceptions, in original order.
const marker = /^(?:stage=(?:control|hostname|localhost|resolved|socket|publish)|python=[\d.]+|cwdMatchesEntry=(?:True|False)|cwdCheckErrno=(?:\d+|None))$/
const hostFormat = /^hostname length=\d+ dots=\d+ local=(?:True|False) valid=(?:True|False)(?: isLocalhost=(?:True|False))?$/
const comparison = /^(?:gethostname|getfqdn) length=\d+ dots=\d+ local=(?:True|False) valid=(?:True|False) isLocalhost=(?:True|False) sameAsNS=(?:True|False|Unknown)(?: sameAsHostname=(?:True|False|Unknown))?$/
const lookupFailure = /^(?:comparison unavailable|(?:gethostname|getfqdn) (?:timeout|error errno=(?:-?\d+|Unknown)))$/

// Capability only. No discovery, registration or permission prompt.
export function bonjourCapabilities() {
  try {
    if (typeof Bonjour === "undefined" || !Bonjour) return "Bonjour API=unavailable"
    const types = Bonjour.supportedServiceTypes
    const declared = types?.some(type => type.toLowerCase().replace(/\.$/, "") === "_remotepairing-pairable-host._tcp")
    return "Bonjour publishAPI=" + (typeof Bonjour.publish === "function") +
      " pairingTypeDeclared=" + (declared ?? "unknown")
  } catch {
    return "Bonjour API=unknown"
  }
}

const safeReasons = new Set([
  "No local Bonjour hostname", "NSProcessInfo unavailable", "Invalid DNS label",
  "No such file or directory", "Permission denied", "Operation not permitted",
  "Address already in use", "address in use", "Connection refused", "timed out",
])

export function logPairingOutput(output: string, exitCode: number | "rejected") {
  // Buffered stdout can arrive after stderr. Group progress before the stack.
  const progress: string[] = []
  const report: string[] = []
  let detail = ""
  for (const raw of output.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith("[pairdiag] ")) {
      const field = line.slice("[pairdiag] ".length)
      if (marker.test(field) || hostFormat.test(field) || comparison.test(field) || lookupFailure.test(field)) {
        progress.push(field)
      }
      continue
    }
    if (exitCode === 0) continue
    if (line === "Traceback (most recent call last):") {
      report.push("Traceback")
      continue
    }
    const frame = /^File "([^"]+)", line (\d+)(?:, in ([\w.<>]+))?/.exec(line)
    if (frame) {
      const file = frame[1].split("/").pop()!
      const label = /^(?:[a-zA-Z_]\w*\.py|<string>|<frozen [\w.]+>)$/.test(file) ? file : "<runtime>"
      report.push(`  ${label}:${frame[2]} ${frame[3] || ""}`.trimEnd())
      continue
    }
    const exception = /^(?:Error: )?([A-Za-z]*Error|[A-Za-z]*Exception|Timeout|gaierror|SystemExit):\s*(?:\[Errno (-?\d+)\]\s*)?(.*)$/.exec(line)
    if (exception) {
      const [, kind, errno, message] = exception
      const reason = message.split(": ")[0]
      detail = kind + (errno ? ` [Errno ${errno}]` : "") + (safeReasons.has(reason) ? " " + reason : "")
      if (message.endsWith("/pairing_local.py'")) detail += " (pairing_local.py)"
      else if (message.endsWith("/python'")) detail += " (python/)"
      report.push(detail)
    }
  }
  if (exitCode !== 0 && progress.includes("stage=hostname") && !progress.includes("stage=socket")) {
    progress.push(bonjourCapabilities())
  }
  if (exitCode !== 0 && !report.some(s => s.startsWith("  "))) {
    report.push("No Python traceback returned")
  }
  if (exitCode !== 0 && !progress.length) progress.push("No Python stage reported")
  debugLog("pairsetup", [`Python.runFile exit=${exitCode}`, ...progress, ...report].join("\n"))
  return detail
}

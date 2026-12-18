// 以 366 点宽的卡片为基准。机身、边框与开孔分别定尺寸，避免放大 Max 的灵动岛。
interface Front {
  width: number;
  radius: number;
  rim: number;
  inset: number;
  cutout: "notch" | "legacyNotch" | "miniNotch" | "island" | "compact" | "duo" | "earpiece" | "none";
  top?: number;
  screenRadius?: number;
  scale?: number;
}

const standard: Front = { width: 108, radius: 18.7, rim: 1.8, inset: 4.3, cutout: "island" };
const wide = 108 * 1.08;
const notch: Front = { ...standard, radius: 17.5, inset: 4.9, cutout: "notch" };
const thin: Front = { ...standard, inset: 3.25 };
const pro: Front = { ...thin, rim: 1.45 };

// 硬件标识与市售代数不同。按正面外观分组，与系统语言和连接状态无关。
function iphoneFront(identifier: string): Front | undefined {
  switch (identifier) {
    case "iPhone14,4": return { ...notch, width: 94, cutout: "miniNotch" }; // 13 mini
    case "iPhone14,2": // 13 Pro
    case "iPhone14,5": // 13
    case "iPhone14,7": return notch; // 14
    case "iPhone14,3": // 13 Pro Max
    case "iPhone14,8": return { ...notch, width: wide }; // 14 Plus
    case "iPhone14,6": return { ...standard, width: 97, radius: 14, inset: 5, top: 20, screenRadius: 1, cutout: "earpiece" }; // SE 3
    case "iPhone15,2": return { ...standard, radius: 17.5 }; // 14 Pro
    case "iPhone15,3": return { ...standard, radius: 17.5, width: wide }; // 14 Pro Max
    case "iPhone15,4": // 15
    case "iPhone17,3": return standard; // 16
    case "iPhone15,5": // 15 Plus
    case "iPhone17,4": return { ...standard, width: wide }; // 16 Plus
    case "iPhone16,1": return { ...standard, inset: 3.7 }; // 15 Pro
    case "iPhone16,2": return { ...standard, inset: 3.7, width: wide }; // 15 Pro Max
    case "iPhone17,1": // 16 Pro
    case "iPhone18,3": return thin; // 17
    case "iPhone17,2": return { ...thin, width: wide }; // 16 Pro Max
    case "iPhone17,5": // 16e
    case "iPhone18,5": return { ...notch, radius: standard.radius }; // 17e
    case "iPhone18,1": return pro; // 17 Pro
    case "iPhone18,2": return { ...pro, width: wide }; // 17 Pro Max
    case "iPhone18,4": return { ...standard, width: 112, rim: 1, inset: 3.05 }; // Air
    case "iPhone19,2": return { ...pro, cutout: "compact" }; // 18 Pro
    case "iPhone19,3":
    case "iPhone19,7": return { ...pro, width: wide, cutout: "compact" }; // 18 Pro Max
    case "iPhone19,4": return { ...standard, width: 126, radius: 18, cutout: "duo" };
  }
}

// 使用硬件标识匹配新机型，旧设备沿用原有轮廓。未知型号只采用系统报告的灵动岛能力。
export function deviceFront(identifier: string, name: string, family: string, hasIsland: boolean): Front {
  const matched = iphoneFront(identifier);
  if (matched) return matched;
  const base = { width: 108, rim: 1.8, radius: 18, inset: 4.5, screenRadius: 14 };
  if (identifier.startsWith("iPad") || family === "iPad") {
    return { ...base, scale: 1.24, radius: 10, inset: 7, top: 8, screenRadius: 6, cutout: "none" };
  }
  const large = /Max|Plus/.test(name);
  if (/^iPhone (8|SE)/.test(name)) {
    return { ...base, scale: large ? 1.08 : 0.92, radius: 13, top: 20, screenRadius: 1, cutout: "none" };
  }
  if (/^iPhone (X|11|12)/.test(name)) {
    return { ...base, scale: large ? 1.08 : /mini/.test(name) ? 0.86 : 1, cutout: "legacyNotch" };
  }
  return { ...base, cutout: hasIsland ? "island" : "none" };
}

import { concat } from "./bytes";
import { IAP2Message, IAP2Parameter } from "./iap2_wire";
import type { Coordinate, TargetLocation } from "../types";

export const NMEAGenerator = {
  formatCoordinate(value: number, isLatitude: boolean): { formatted: string; hemisphere: string } {
    const limit = isLatitude ? 90.0 : 180.0;
    if (!Number.isFinite(value) || value < -limit || value > limit) {
      throw new Error(`Coordinate out of range: ${value}`);
    }
    const units = Math.round(Math.abs(value) * 60.0 * 10000.0);
    const degrees = Math.floor(units / 600_000);
    const minuteUnits = units % 600_000;
    const minutes = minuteUnits / 10000.0;
    const hemisphere = isLatitude ? (value < 0 ? "S" : "N") : (value < 0 ? "W" : "E");

    const degPad = isLatitude ? 2 : 3;
    const degStr = String(degrees).padStart(degPad, "0");
    const minInt = Math.floor(minutes);
    const minFrac = Math.round((minutes - minInt) * 10000);
    const minStr = `${String(minInt).padStart(2, "0")}.${String(minFrac).padStart(4, "0")}`;
    return { formatted: `${degStr}${minStr}`, hemisphere };
  },

  sentence(body: string): string {
    let checksum = 0;
    const bytes = new TextEncoder().encode(body);
    for (let i = 0; i < bytes.length; i++) checksum ^= bytes[i];
    return `$${body}*${checksum.toString(16).toUpperCase().padStart(2, "0")}\r\n`;
  },

  locationSentences(
    location: TargetLocation,
    date = new Date(),
    options?: { hdop?: number; fixQuality?: number; satellites?: number; geoidSeparation?: number },
  ): Record<number, string> {
    const { formatted: lat, hemisphere: north } = this.formatCoordinate(location.latitude, true);
    const { formatted: lon, hemisphere: east } = this.formatCoordinate(location.longitude, false);

    const hh = String(date.getUTCHours()).padStart(2, "0");
    const mm = String(date.getUTCMinutes()).padStart(2, "0");
    const ss = String(date.getUTCSeconds()).padStart(2, "0");
    const cs = String(Math.min(99, Math.max(0, Math.floor(date.getUTCMilliseconds() / 10)))).padStart(2, "0");
    const clock = `${hh}${mm}${ss}.${cs}`;

    const day = String(date.getUTCDate()).padStart(2, "0");
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const year = String(date.getUTCFullYear() % 100).padStart(2, "0");
    const ddmmyy = `${day}${month}${year}`;

    // 同步上游 v1.0.7：海拔/大地水准面限幅、卫星数可变、航向 359.95° 归零、RMC 状态/模式随定位质量变化
    const rawAlt = Number.isFinite(location.altitude) ? Math.min(50_000, Math.max(-500, location.altitude)) : 10.0;
    const altitudeStr = (Math.abs(rawAlt) < 0.05 ? 0 : rawAlt).toFixed(1);
    const fixQuality = Number.isInteger(options?.fixQuality)
      ? Math.max(0, Math.min(8, options!.fixQuality as number))
      : 1;
    const satellites = Number.isFinite(options?.satellites)
      ? Math.max(0, Math.min(12, Math.round(options!.satellites as number)))
      : 12;
    const satStr = String(satellites).padStart(2, "0");
    const hdopStr = (Number.isFinite(options?.hdop) ? Math.max(0.1, options!.hdop as number) : 0.6).toFixed(1);
    const rawGeoid = Number.isFinite(options?.geoidSeparation)
      ? Math.min(150, Math.max(-150, options!.geoidSeparation as number))
      : 0.0;
    const geoidStr = (Math.abs(rawGeoid) < 0.05 ? 0 : rawGeoid).toFixed(1);
    const speedStr = Math.max(0.0, Number.isFinite(location.speedKnots) ? location.speedKnots : 0.0).toFixed(1);
    let courseNorm = Number.isFinite(location.courseDegrees)
      ? (((location.courseDegrees % 360.0) + 360.0) % 360.0)
      : 0.0;
    if (courseNorm >= 359.95) courseNorm = 0.0;
    const courseStr = courseNorm.toFixed(1);
    const rmcStatus = fixQuality === 0 ? "V" : "A";
    const rmcMode = fixQuality === 0 ? "N" : fixQuality === 2 ? "D" : "A";

    const gga = this.sentence(
      `GPGGA,${clock},${lat},${north},${lon},${east},${fixQuality},${satStr},${hdopStr},${altitudeStr},M,${geoidStr},M,,`,
    );
    const rmc = this.sentence(
      `GPRMC,${clock},${rmcStatus},${lat},${north},${lon},${east},${speedStr},${courseStr},${ddmmyy},,,${rmcMode}`,
    );
    return { 1: gga, 2: rmc };
  },

  locationMessage(sentences: string[]): IAP2Message {
    const parts = sentences.map((item) => IAP2Parameter.encodeText(0, item));
    return new IAP2Message(0xfffb, concat(...parts));
  },

  /**
   * 停止定位时下发 NMEA 无效定位报文 (GGA quality=0, RMC status=V)，
   * 提示 iOS `locationd` 立即放弃外设坐标并切回真实 GPS（同步上游 Reloc v1.0.1）。
   */
  voidLocationSentences(date = new Date()): Record<number, string> {
    const hh = String(date.getUTCHours()).padStart(2, "0");
    const mm = String(date.getUTCMinutes()).padStart(2, "0");
    const ss = String(date.getUTCSeconds()).padStart(2, "0");
    const cs = String(Math.min(99, Math.max(0, Math.floor(date.getUTCMilliseconds() / 10)))).padStart(2, "0");
    const clock = `${hh}${mm}${ss}.${cs}`;

    const day = String(date.getUTCDate()).padStart(2, "0");
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const year = String(date.getUTCFullYear() % 100).padStart(2, "0");
    const ddmmyy = `${day}${month}${year}`;

    const gga = this.sentence(`GPGGA,${clock},0000.0000,N,00000.0000,E,0,00,99.9,0.0,M,0.0,M,,`);
    const rmc = this.sentence(`GPRMC,${clock},V,,,,,0.0,0.0,${ddmmyy},,,N`);
    return { 1: gga, 2: rmc };
  },

  identificationMessage(options?: {
    name?: string;
    model?: string;
    manufacturer?: string;
    serialNumber?: string;
    firmwareVersion?: string;
    hardwareVersion?: string;
  }): IAP2Message {
    const name = options?.name ?? "Accessory Location Lab";
    const model = options?.model ?? "AL-1";
    const manufacturer = options?.manufacturer ?? "Local Research";
    const serialNumber = options?.serialNumber ?? "AL-LOCAL-001";
    const firmwareVersion = options?.firmwareVersion ?? "0.1";
    const hardwareVersion = options?.hardwareVersion ?? "1";

    const parts: Uint8Array[] = [
      IAP2Parameter.encodeText(0, name),
      IAP2Parameter.encodeText(1, model),
      IAP2Parameter.encodeText(2, manufacturer),
      IAP2Parameter.encodeText(3, serialNumber),
      IAP2Parameter.encodeText(4, firmwareVersion),
      IAP2Parameter.encodeText(5, hardwareVersion),
      // MessagesSentByAccessory: 0xFFFB (LocationInformation)
      IAP2Parameter.encode(6, new Uint8Array([0xff, 0xfb])),
      // MessagesReceivedFromDevice: 0xFFFA (StartLocation), 0xFFFC (StopLocation)
      IAP2Parameter.encode(7, new Uint8Array([0xff, 0xfa, 0xff, 0xfc])),
      // PowerProvidingCapability = None (0)
      IAP2Parameter.encode(8, new Uint8Array([0x00])),
      // MaximumCurrentDrawnFromDevice = 0 mA
      IAP2Parameter.encode(9, new Uint8Array([0x00, 0x00])),
      // CurrentLanguage & SupportedLanguage
      IAP2Parameter.encodeText(12, "en"),
      IAP2Parameter.encodeText(13, "en"),
    ];

    // USBHostTransportComponent (param 16)
    const transportComponent = concat(
      IAP2Parameter.encode(0, new Uint8Array([0x00, 0x00])),
      IAP2Parameter.encodeText(1, "Location Transport"),
      IAP2Parameter.encode(2, new Uint8Array(0)),
    );
    parts.push(IAP2Parameter.encode(16, transportComponent));

    // LocationInformationComponent (param 22): ID 0, Name "GPS", GGA (17), RMC (18)
    const locationComponent = concat(
      IAP2Parameter.encode(0, new Uint8Array([0x00, 0x00])),
      IAP2Parameter.encodeText(1, "GPS"),
      IAP2Parameter.encode(17, new Uint8Array(0)),
      IAP2Parameter.encode(18, new Uint8Array(0)),
    );
    parts.push(IAP2Parameter.encode(22, locationComponent));

    return new IAP2Message(0x1d01, concat(...parts));
  },
};

/**
 * 30°×30° EGM96 大地水准面粗网格（米），行 lat=+90…-90，列 lon=-180…+180（同步上游 v1.0.7）。
 */
const EGM96_COARSE: number[][] = [
  [13.6, 13.6, 13.6, 13.6, 13.6, 13.6, 13.6, 13.6, 13.6, 13.6, 13.6, 13.6, 13.6],
  [6.0, 15.0, -27.0, -46.0, -10.0, 61.0, 48.0, 17.0, -13.0, -35.0, -26.0, 15.0, 6.0],
  [-10.0, -22.0, -36.0, -26.0, -44.0, 33.0, 36.0, 15.0, -21.0, -37.0, 10.0, 32.0, -10.0],
  [22.0, -6.0, -12.0, 12.0, -8.0, 10.0, 17.0, -13.0, -45.0, -76.0, 55.0, 75.0, 22.0],
  [34.0, -12.0, -10.0, 2.0, 18.0, -4.0, 22.0, 30.0, 23.0, -28.0, -29.0, 27.0, 34.0],
  [-51.0, -56.0, -37.0, -10.0, 19.0, 17.0, 21.0, 26.0, 36.0, 4.0, -23.0, -33.0, -51.0],
  [-29.5, -29.5, -29.5, -29.5, -29.5, -29.5, -29.5, -29.5, -29.5, -29.5, -29.5, -29.5, -29.5],
];

/** 双线性插值估算 EGM96 大地水准面起伏（米） */
export function estimatedGeoidSeparation(latitude: number, longitude: number): number {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return 0;
  const lat = Math.min(90, Math.max(-90, latitude));
  let lon = ((((longitude + 180) % 360) + 360) % 360) - 180;
  if (lon < -180) lon = -180;
  const rowPos = (90 - lat) / 30;
  const colPos = (lon + 180) / 30;
  const r0 = Math.min(5, Math.max(0, Math.floor(rowPos)));
  const c0 = Math.min(11, Math.max(0, Math.floor(colPos)));
  const ty = rowPos - r0;
  const tx = colPos - c0;
  const top = EGM96_COARSE[r0][c0] * (1 - tx) + EGM96_COARSE[r0][c0 + 1] * tx;
  const bot = EGM96_COARSE[r0 + 1][c0] * (1 - tx) + EGM96_COARSE[r0 + 1][c0 + 1] * tx;
  return top * (1 - ty) + bot * ty;
}

const randInt = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));
const normCourse = (deg: number) => {
  if (!Number.isFinite(deg)) return 0;
  const w = ((deg % 360) + 360) % 360;
  return w >= 359.95 ? 0 : w;
};

export interface NMEATelemetryFrame {
  location: TargetLocation;
  hdop: number;
  satellites: number;
  geoidSeparation: number;
}

/**
 * 拟真卫星遥测（同步上游 v1.0.7 NMEATelemetrySynthesizer）：
 * 卫星数 8–12、HDOP 0.5–0.9 缓慢随机游走，EGM96 大地水准面 ±0.1 m 漂移，
 * 静止时 RMC 速度/航向加入接收机残余噪声；锁定前保持高置信度数值以便快速首锁。
 */
export class NMEATelemetrySynthesizer {
  private satellites = randInt(10, 12);
  private hdop = 0.5;
  private geoidJitter = 0;
  private trackedCourse = 1 + Math.random() * 358;
  private ticksSat = randInt(10, 22);
  private ticksHdop = randInt(5, 12);
  private ticksGeoid = randInt(12, 26);

  synthesize(raw: TargetLocation, confirmed: boolean, microJitterEnabled: boolean): NMEATelemetryFrame {
    const loc: TargetLocation = { ...raw };

    const baseGeoid = estimatedGeoidSeparation(loc.latitude, loc.longitude);
    if (confirmed && --this.ticksGeoid <= 0) {
      const next = Math.min(0.1, Math.max(-0.1, this.geoidJitter + (Math.random() < 0.5 ? 0.1 : -0.1)));
      this.geoidJitter = Math.round(next * 10) / 10;
      this.ticksGeoid = randInt(12, 26);
    }
    const geoidSeparation = baseGeoid + (confirmed ? this.geoidJitter : 0);

    let sats: number;
    let hdop: number;
    if (confirmed) {
      if (--this.ticksSat <= 0) {
        const delta = this.satellites <= 8 ? 1 : this.satellites >= 12 ? -1 : Math.random() < 0.5 ? 1 : -1;
        this.satellites = Math.min(12, Math.max(8, this.satellites + delta));
        this.ticksSat = randInt(12, 28);
      }
      if (--this.ticksHdop <= 0) {
        const target = this.satellites >= 11 ? 0.6 : this.satellites >= 10 ? 0.7 : 0.8;
        const biasUp = this.hdop < target;
        let delta: number;
        if (this.hdop <= 0.5) delta = 0.1;
        else if (this.hdop >= 0.9) delta = -0.1;
        else if (Math.random() < 0.65) delta = biasUp ? 0.1 : -0.1;
        else delta = biasUp ? -0.1 : 0.1;
        this.hdop = Math.round(Math.min(0.9, Math.max(0.5, this.hdop + delta)) * 10) / 10;
        this.ticksHdop = randInt(6, 14);
      }
      sats = this.satellites;
      hdop = this.hdop;
    } else {
      sats = Math.max(10, this.satellites);
      hdop = 0.5;
    }

    if (loc.speedKnots > 0.01) {
      this.trackedCourse = normCourse(loc.courseDegrees);
    } else if (confirmed) {
      const choices = microJitterEnabled ? [0.0, 0.1, 0.1, 0.2] : [0.0, 0.0, 0.1, 0.1, 0.2];
      const residual = choices[Math.floor(Math.random() * choices.length)];
      if (residual > 0) this.trackedCourse = normCourse(this.trackedCourse + (Math.random() * 7 - 3.5));
      loc.speedKnots = residual;
      loc.courseDegrees = this.trackedCourse;
    } else if (loc.courseDegrees === 0) {
      loc.courseDegrees = this.trackedCourse;
    }

    return { location: loc, hdop, satellites: sats, geoidSeparation };
  }
}

const A = 6378245.0;
const EE = 0.00669342162296594323;

function transformLat(x: number, y: number): number {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin((y / 3.0) * Math.PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * Math.PI) + 320.0 * Math.sin((y * Math.PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLon(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin((x / 3.0) * Math.PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * Math.PI) + 300.0 * Math.sin((x / 30.0) * Math.PI)) * 2.0) / 3.0;
  return ret;
}

function gcjDelta(lat: number, lon: number): { dLat: number; dLon: number } {
  let dLat = transformLat(lon - 105.0, lat - 35.0);
  let dLon = transformLon(lon - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * Math.PI;
  let magic = Math.sin(radLat);
  magic = 1.0 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A * (1.0 - EE)) / (magic * sqrtMagic)) * Math.PI);
  dLon = (dLon * 180.0) / ((A / sqrtMagic) * Math.cos(radLat) * Math.PI);
  return { dLat, dLon };
}

/** 中国大陆外轮廓（lon, lat），不含台湾、日韩、东南亚等（同步上游 v1.0.6/1.0.7） */
const MAINLAND_CHINA_POLYGON: [number, number][] = [
  [134.85, 48.42], [133.90, 47.60], [133.20, 46.20], [133.15, 45.10],
  [131.25, 44.95], [131.15, 43.30], [130.65, 42.42], [129.80, 42.95],
  [128.05, 41.98], [126.90, 41.40], [125.95, 40.95], [124.42, 40.02],
  [124.32, 39.82], [122.90, 39.20], [121.65, 38.75], [121.10, 38.80],
  [122.80, 37.55], [122.70, 36.85], [120.70, 36.00], [119.80, 34.80],
  [121.20, 33.40], [122.40, 31.80], [122.90, 30.80], [122.50, 29.70],
  [121.80, 28.40], [121.10, 27.20], [120.40, 26.25], [119.85, 25.80],
  [119.82, 25.45], [119.65, 25.25], [119.15, 24.80], [118.26, 24.55],
  [118.18, 24.38], [117.65, 23.60], [117.15, 23.30], [115.80, 22.65],
  [114.65, 22.45], [114.32, 22.48], [113.85, 22.40], [113.70, 22.05],
  [112.90, 21.70], [111.30, 21.30], [110.80, 20.10], [110.65, 19.10],
  [109.90, 18.25], [109.10, 18.15], [108.55, 18.60], [109.00, 19.85],
  [109.50, 20.50], [109.25, 21.35], [108.05, 21.48], [106.75, 22.05],
  [105.80, 22.95], [104.00, 22.50], [102.15, 22.40], [101.60, 21.15],
  [100.10, 21.45], [98.90, 23.10], [97.55, 23.95], [98.75, 26.00],
  [98.60, 27.80], [97.35, 28.20], [95.30, 28.95], [92.00, 27.90],
  [88.90, 27.35], [88.15, 27.85], [85.90, 28.05], [83.90, 29.25],
  [81.05, 30.20], [79.10, 31.50], [78.60, 33.40], [78.10, 35.40],
  [75.50, 36.90], [73.60, 39.45], [75.30, 40.55], [78.15, 41.35],
  [80.15, 42.30], [80.25, 44.30], [82.40, 45.20], [82.80, 46.80],
  [85.55, 47.25], [85.75, 48.35], [87.35, 49.15], [90.90, 47.80],
  [91.05, 45.10], [95.80, 44.30], [96.40, 42.70], [100.80, 42.65],
  [105.00, 41.60], [111.95, 43.70], [115.60, 45.20], [119.65, 46.70],
  [116.70, 47.85], [115.50, 49.85], [119.35, 50.10], [121.45, 53.35],
  [124.20, 53.50], [126.60, 51.70], [127.25, 50.32], [127.55, 50.255], [130.30, 48.95],
  [130.95, 47.75], [132.95, 47.90], [134.25, 48.48],
];

/** 香港、澳门、金门、马祖：保持 WGS-84，不做 GCJ-02 偏移 */
const NON_GCJ02_EXCLUSIONS: [number, number][][] = [
  [
    [113.83, 22.14], [113.83, 22.40], [113.96, 22.475], [114.05, 22.506],
    [114.115, 22.518], [114.170, 22.540], [114.235, 22.540], [114.34, 22.51],
    [114.46, 22.44], [114.46, 22.14],
  ],
  [
    [113.524, 22.105], [113.524, 22.180], [113.528, 22.214],
    [113.562, 22.214], [113.605, 22.185], [113.605, 22.105],
  ],
  [[118.21, 24.37], [118.21, 24.53], [118.50, 24.53], [118.50, 24.37]],
  [[119.85, 25.90], [119.85, 26.45], [120.55, 26.45], [120.55, 25.90]],
];

function pointInPolygon(lon: number, lat: number, polygon: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export const CoordinateTransform = {
  /** 是否位于中国大陆（GCJ-02 适用范围），港澳台及海外一律 false */
  isInMainlandChina(lat: number, lon: number): boolean {
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
    if (lon < 73.4 || lon > 135.1 || lat < 18.0 || lat > 53.6) return false;
    if (!pointInPolygon(lon, lat, MAINLAND_CHINA_POLYGON)) return false;
    for (const ex of NON_GCJ02_EXCLUSIONS) {
      if (pointInPolygon(lon, lat, ex)) return false;
    }
    return true;
  },

  isOutsideChina(lat: number, lon: number): boolean {
    return !this.isInMainlandChina(lat, lon);
  },

  /** 有国家码时优先判定（非 CN 一律不偏移） */
  shouldApplyGCJ02(lat: number, lon: number, isoCountryCode?: string | null): boolean {
    const code = (isoCountryCode ?? "").trim().toUpperCase();
    if (code && code !== "CN") return false;
    return this.isInMainlandChina(lat, lon);
  },

  wgs84ToGCJ02(lat: number, lon: number): Coordinate {
    if (this.isOutsideChina(lat, lon)) return { latitude: lat, longitude: lon };
    const { dLat, dLon } = gcjDelta(lat, lon);
    return { latitude: lat + dLat, longitude: lon + dLon };
  },

  gcj02ToWGS84(lat: number, lon: number): Coordinate {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lon < 73.3 || lon > 135.2 || lat < 17.9 || lat > 53.7) {
      return { latitude: lat, longitude: lon };
    }
    // 固定点迭代后在 WGS-84 空间判定大陆边界，保证边界附近双向转换一致
    let wgsLat = lat;
    let wgsLon = lon;
    for (let i = 0; i < 3; i++) {
      const { dLat, dLon } = gcjDelta(wgsLat, wgsLon);
      wgsLat = lat - dLat;
      wgsLon = lon - dLon;
    }
    if (!this.isInMainlandChina(wgsLat, wgsLon)) return { latitude: lat, longitude: lon };
    return { latitude: wgsLat, longitude: wgsLon };
  },

  applyMicroJitter(location: TargetLocation, radiusMeters = 0.6): TargetLocation {
    if (radiusMeters <= 0) return location;
    const angle = Math.random() * 2.0 * Math.PI;
    const radius = radiusMeters * Math.sqrt(Math.random());
    const dLat = (radius * Math.cos(angle)) / 111_320.0;
    const cosLat = Math.max(0.01, Math.cos((location.latitude * Math.PI) / 180.0));
    const dLon = (radius * Math.sin(angle)) / (111_320.0 * cosLat);
    const baseAlt = Number.isFinite(location.altitude) ? location.altitude : 10.0;
    return {
      ...location,
      latitude: Math.min(90.0, Math.max(-90.0, location.latitude + dLat)),
      longitude: Math.min(180.0, Math.max(-180.0, location.longitude + dLon)),
      altitude: Math.min(50_000, Math.max(-500, baseAlt + (Math.random() * 0.6 - 0.3))),
    };
  },
};

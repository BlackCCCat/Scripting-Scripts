/**
 * 补充翻译层：给本移植新增的功能（轨迹 / 摇杆 / 快捷指令命令 / 防回弹规则 / 收藏分组等）使用。
 * 作者原有界面继续走 utils/i18n.ts 的 getStrings；这里以简体中文原文作 key：`t("开始模拟")`。
 * 语言（简体中文 / 繁體中文 / English）跟随设置里的「应用语言」（App 渲染时调用 setTrLanguage 同步）。
 */
import type { AppLanguage } from "../types";
import { loadActiveLanguage, resolveLanguageCode } from "./i18n";
import { EN } from "../tr/en";
import { ZH_HANT } from "../tr/zh_hant";

export type TrLang = "zh-Hans" | "zh-Hant" | "en";

type Arg = string | number | boolean | null | undefined;

let active: TrLang = resolve(loadActiveLanguage());

function resolve(language: AppLanguage): TrLang {
  return resolveLanguageCode(language);
}

/** 在 App 根组件渲染时同步；设置里切换语言后立即生效。 */
export function setTrLanguage(language: AppLanguage): void {
  active = resolve(language);
}

export function getTrLanguage(): TrLang {
  return active;
}

function fill(template: string, args: Arg[]): string {
  if (args.length === 0) return template;
  return template.replace(/\{(\d+)\}/g, (m, i) => {
    const idx = Number(i);
    if (idx >= args.length) return m;
    const v = args[idx];
    return v === null || v === undefined ? "" : String(v);
  });
}

/** 翻译：key 为简体中文原文；缺失时退回原文。 */
export function t(source: string, ...args: Arg[]): string {
  if (active === "en") return fill(EN[source] ?? source, args);
  if (active === "zh-Hant") return fill(ZH_HANT[source] ?? source, args);
  return fill(source, args);
}

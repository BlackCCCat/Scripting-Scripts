// ScriptSession 服务命令的「不支持」应答。
//
// 单独抽一份，是为了能脱机断言契约：不必把 index.tsx 整个跑起来（它会注册服务、
// 可能弹页面），也能验证服务返回的字段。

import { unsupportedMessage } from "./apiSupport";

export type UnsupportedReply = {
  status: "unsupported";
  supported: false;
  ready: false;
  released?: false;
  stage?: "api";
  missing: string[];
  message: string;
};

/** 缺接口时统一返回的形状：明说版本不支持，并把缺口交出去。 */
export function unsupportedReply(command: string, missing: string[]): UnsupportedReply {
  const reply: UnsupportedReply = {
    status: "unsupported",
    supported: false,
    ready: false,
    missing,
    message: unsupportedMessage(missing),
  };
  if (command === "releaseTunnel") reply.released = false;
  if (command === "ensureDeveloperImage") reply.stage = "api";
  return reply;
}

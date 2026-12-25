export function formatModuleHttpStatus(status: number, statusText = ""): string {
  const code = status > 0 ? `HTTP ${status}` : "未取得 HTTP 状态码"
  const reason =
    status === 404 ? "下载地址未找到，文件可能已删除或迁移" :
    status === 410 ? "远程文件已移除" :
    status === 401 ? "服务器要求身份验证" :
    status === 403 ? "服务器拒绝访问，请检查链接权限" :
    status === 429 ? "服务器限制请求频率，请稍后重试" :
    status >= 500 ? "服务器暂时无法处理请求" :
    statusText.trim()
  return reason ? `${code}：${reason}` : code
}

"""Read battery diagnostics using the RSD-advertised diagnostics relay shim."""
import plistlib


async def read_exact(inner, size):
    buf = bytearray()
    while len(buf) < size:
        chunk = await inner.recv(min(size - len(buf), 16384))
        if not chunk:
            raise EOFError("诊断服务提前关闭")
        buf.extend(chunk)
    return bytes(buf)


async def send_plist(inner, obj):
    body = plistlib.dumps(obj, sort_keys=False)
    frame = len(body).to_bytes(4, "big") + body
    offset = 0
    while offset < len(frame):
        sent = await inner.send(frame[offset:])
        if sent <= 0:
            raise EOFError("无法写入诊断服务")
        offset += sent


async def recv_plist(inner):
    size = int.from_bytes(await read_exact(inner, 4), "big")
    if not 0 < size <= 4 * 1024 * 1024:
        raise ValueError("诊断响应长度异常")
    msg = plistlib.loads(await read_exact(inner, size))
    if not isinstance(msg, dict) or msg.get("Error"):
        raise ValueError("设备拒绝请求：" + str(msg.get("Error") if isinstance(msg, dict) else "无效回包"))
    return msg


async def battery(inner, server, port):
    await inner.connect((server, port))
    await send_plist(inner, {"Label": "CDTunnel Probe", "ProtocolVersion": "2", "Request": "RSDCheckin"})
    for expected in ("RSDCheckin", "StartService"):
        if (await recv_plist(inner)).get("Request") != expected:
            raise ValueError(f"未收到 {expected} 回包")
    await send_plist(inner, {"Request": "IORegistry", "EntryClass": "IOPMPowerSource"})
    reply = await recv_plist(inner)
    payload = reply.get("Diagnostics", {}).get("IORegistry")
    if reply.get("Status") != "Success" or not isinstance(payload, dict) or not payload:
        raise ValueError(f"IORegistry 未返回电池数据（{reply.get('Status', '无状态')}）")
    return {"checkin": True, "status": "Success", "fields": len(payload)}

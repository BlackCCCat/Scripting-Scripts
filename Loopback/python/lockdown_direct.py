"""Independent Lockdownd direct transport for Loopback (pure Python stdlib).

Uses no JS FFI, no ctypes, and no native library bindings. Interface candidates
are supplied by Scripting's Device.networkInterfaces() API; socket binding to
lo0 and mutual TLS both rely solely on Python's standard library.
"""

import base64
import ipaddress
import json
import os
import plistlib
import re
import select
import socket
import ssl
import struct
import sys
import tempfile
import threading
import time

LOCKDOWN_PORT = 62078
DIRECT_BOUND_IF = 125  # Darwin IPV6_BOUND_IF
DIRECT_MSS = 16000
DIRECT_RECORD = 8192
MAX_PLIST_FRAME = 4 * 1024 * 1024
IPV6_HEADER = 40
RELAY_CHUNK = 262144
VIRTUAL_PREFIXES = ("utun", "ipsec", "awdl", "llw", "nan", "anpi", "lo", "pdp_ip")
DEFINITIVE_ERRORS = (
    "InvalidHostID",
    "PairingDialogResponsePending",
    "device certificate mismatch",
    "session SSL required",
    "cancelled",
)
THREAD_STACK = 1 << 20

threading.stack_size(THREAD_STACK)

_UUID_RE = re.compile(r"\b[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\b")
_IPV4_RE = re.compile(r"\b(\d{1,3}\.\d{1,3})\.\d{1,3}\.\d{1,3}\b")
_B64_RE = re.compile(r"[A-Za-z0-9+/]{32,}={0,2}")
_PEM_RE = re.compile(r"-----BEGIN [A-Z ]+-----.*?-----END [A-Z ]+-----", re.S)


# ── Sanitization & interfaces ───────────────────────────────────────────────

def sanitize_error(error, secrets=()):
    text = error if isinstance(error, str) else f"{type(error).__name__}: {error}"
    for secret in secrets:
        if isinstance(secret, str) and len(secret) >= 4:
            text = text.replace(secret, "[redacted]")
    text = _PEM_RE.sub("[pem]", text)
    text = _B64_RE.sub("[data]", text)
    text = _UUID_RE.sub("[id]", text)
    text = _IPV4_RE.sub(r"\1.x.x", text)
    return text[:300]


def _field_secrets(field):
    return tuple(
        v for v in (field.get("hostId"), field.get("systemBuid"), field.get("udid"))
        if isinstance(v, str) and v
    )


def interface_kind(name):
    if name == "en0":
        return "wifi"
    if name == "bridge100":
        return "hotspot"
    return "other"


def _interface_rank(name):
    if name == "en0":
        return 0
    if name == "bridge100":
        return 1
    return 2


def parse_interfaces(raw):
    """Validate and sort interface candidates received from JS."""
    if not isinstance(raw, list):
        return []
    seen = set()
    found = []
    for item in raw:
        if not isinstance(item, dict):
            continue
        name = item.get("name")
        ip = item.get("ip")
        if not isinstance(name, str) or not isinstance(ip, str):
            continue
        name = name.strip()
        ip = ip.strip()
        if not name or name.startswith(VIRTUAL_PREFIXES):
            continue
        try:
            addr = ipaddress.IPv4Address(ip)
        except ValueError:
            continue
        if addr.is_loopback or addr.is_unspecified:
            continue
        key = (name, str(addr))
        if key in seen:
            continue
        seen.add(key)
        found.append(key)
    return sorted(found, key=lambda pair: (_interface_rank(pair[0]), pair[0]))


# ── Framing, loopback sockets & stdlib TLS ──────────────────────────────────

def _exact(sock, count):
    data = bytearray()
    while len(data) < count:
        part = sock.recv(count - len(data))
        if not part:
            raise EOFError("connection closed")
        data.extend(part)
    return bytes(data)


def direct_talk(sock, message):
    body = plistlib.dumps(message)
    sock.sendall(struct.pack(">I", len(body)) + body)
    size = struct.unpack(">I", _exact(sock, 4))[0]
    if size == 0 or size > MAX_PLIST_FRAME:
        raise ValueError("invalid lockdownd frame size")
    return plistlib.loads(_exact(sock, size))


def direct_mapped(ip, port, timeout=10):
    sock = socket.socket(socket.AF_INET6, socket.SOCK_STREAM)
    try:
        sock.settimeout(timeout)
        sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        sock.setsockopt(socket.IPPROTO_IPV6, DIRECT_BOUND_IF, socket.if_nametoindex("lo0"))
        sock.connect(("::ffff:" + ip, port))
        return sock
    except Exception:
        _close_quietly(sock)
        raise


def _pem_der(pem):
    body = b"".join(line for line in pem.splitlines() if not line.startswith(b"-----"))
    return base64.b64decode(body)


def _wipe_and_unlink(path):
    try:
        size = os.path.getsize(path)
        if size > 0:
            with open(path, "r+b") as handle:
                handle.write(b"\x00" * size)
                handle.flush()
    except OSError:
        pass
    try:
        os.unlink(path)
    except OSError:
        pass


def _write_private_file(path, data):
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(data)
    except Exception:
        try:
            os.close(fd)
        except OSError:
            pass
        raise


def _build_ssl_context(field):
    folder = tempfile.mkdtemp(prefix="lb-ld-")
    cert_path = os.path.join(folder, "host.pem")
    key_path = os.path.join(folder, "host.key")
    try:
        os.chmod(folder, 0o700)
        _write_private_file(cert_path, base64.b64decode(field["hostCertificate"]))
        _write_private_file(key_path, base64.b64decode(field["hostPrivateKey"]))
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.maximum_version = ssl.TLSVersion.TLSv1_3
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        context.options |= getattr(ssl, "OP_LEGACY_SERVER_CONNECT", 0x4)
        context.load_cert_chain(cert_path, key_path)
        return context
    finally:
        _wipe_and_unlink(cert_path)
        _wipe_and_unlink(key_path)
        try:
            os.rmdir(folder)
        except OSError:
            pass


def direct_tls(field, raw, timeout=10):
    context = _build_ssl_context(field)
    raw.settimeout(timeout)
    tls = context.wrap_socket(raw, server_hostname=None)
    peer = tls.getpeercert(binary_form=True)
    expected = _pem_der(base64.b64decode(field["deviceCertificate"]))
    if peer != expected:
        _close_quietly(tls)
        raise ValueError("device certificate mismatch")
    return tls


class _ClientTls:
    """Chunked stdlib TLS wrapper for CoreDeviceProxy data relay."""

    def __init__(self, field):
        self.context = _build_ssl_context(field)
        self.expected = _pem_der(base64.b64decode(field["deviceCertificate"]))
        self.raw = None
        self.tls = None

    def connect(self, raw, timeout=10.0):
        self.raw = raw
        raw.settimeout(timeout)
        self.tls = self.context.wrap_socket(raw, server_hostname=None)
        peer = self.tls.getpeercert(binary_form=True)
        if peer != self.expected:
            self.close()
            raise ValueError("device certificate mismatch")
        # Non-blocking after handshake prevents recv_into from deadlocking on
        # TLS 1.3 post-handshake control records (e.g. NewSessionTicket).
        self.tls.setblocking(False)
        return self.tls

    def pending(self):
        return self.tls is not None and self.tls.pending() > 0

    def receive(self, view):
        try:
            return self.tls.recv_into(view)
        except (ssl.SSLWantReadError, ssl.SSLWantWriteError):
            return None

    def send(self, view):
        length = len(view)
        offset = 0
        while offset < length:
            chunk = view[offset:min(offset + DIRECT_RECORD, length)]
            sent = 0
            while sent < len(chunk):
                try:
                    written = self.tls.send(chunk[sent:])
                    if written == 0:
                        raise EOFError("TLS write closed")
                    sent += written
                except ssl.SSLWantWriteError:
                    select.select([], [self.tls], [], 0.5)
                except ssl.SSLWantReadError:
                    select.select([self.tls], [], [], 0.5)
            offset += len(chunk)

    def close(self):
        target = self.tls if self.tls is not None else self.raw
        self.tls = None
        self.raw = None
        _close_quietly(target)


def _tls_read_exact(tls, remote, scratch_view, count, seconds=10.0):
    deadline = time.monotonic() + seconds
    out = bytearray()
    while len(out) < count:
        need = count - len(out)
        got = tls.receive(scratch_view[:need])
        if got is None:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([remote], [], [], left)[0]:
                raise TimeoutError("CDTunnel handshake timed out")
            continue
        if got == 0:
            raise EOFError("CDTunnel closed during handshake")
        out.extend(scratch_view[:got])
    return bytes(out)


def _stop_session(sock, session_id):
    if sock is None or not session_id:
        return True
    try:
        sock.settimeout(2.0)
        reply = direct_talk(sock, {"Label": "Loopback", "Request": "StopSession", "SessionID": session_id})
        return not reply.get("Error")
    except Exception:
        return False


def _close_quietly(obj):
    if obj is None:
        return
    try:
        obj.close()
    except Exception:
        pass


# ── Phase 1: independent 4-stage verification ───────────────────────────────

def verify_on_connection(sock, field, cancel_event, kind, wrap_tls=direct_tls):
    """Run the 4-stage lockdownd verification protocol on an open socket.

    Returns a sanitized dict with trust, readOnly, and close outcomes.
    """
    secrets = _field_secrets(field)
    result = {
        "interface": kind,
        "reachable": True,
        "unauthorizedBlocked": None,
        "trust": {"ok": False, "error": ""},
        "readOnly": {"ok": False, "key": "", "error": ""},
        "close": {"ok": False, "error": ""},
    }
    session_id = None
    active_sock = sock
    try:
        if cancel_event.is_set():
            result["trust"]["error"] = "cancelled"
            return result

        # Negative control: query a protected diagnostic before StartSession.
        try:
            unauth = direct_talk(active_sock, {
                "Label": "Loopback",
                "Request": "GetValue",
                "Domain": "com.apple.mobile.battery",
                "Key": "BatteryCurrentCapacity",
            })
            result["unauthorizedBlocked"] = bool(unauth.get("Error")) or ("Value" not in unauth)
        except Exception:
            result["unauthorizedBlocked"] = True

        if cancel_event.is_set():
            result["trust"]["error"] = "cancelled"
            return result

        start = direct_talk(active_sock, {
            "Label": "Loopback",
            "Request": "StartSession",
            "HostID": field["hostId"],
            "SystemBUID": field["systemBuid"],
        })
        session_id = start.get("SessionID")
        if not session_id:
            err = str(start.get("Error") or "session refused")
            result["trust"]["error"] = sanitize_error(err, secrets)
            return result
        if not start.get("EnableSessionSSL", False):
            result["trust"]["error"] = "session SSL required"
            return result
        if cancel_event.is_set():
            result["trust"]["error"] = "cancelled"
            return result

        try:
            active_sock = wrap_tls(field, active_sock, timeout=8)
        except ValueError as error:
            if "device certificate mismatch" in str(error):
                # direct_tls already closed the untrusted TLS socket; do not send StopSession.
                session_id = None
                result["trust"]["error"] = "device certificate mismatch"
                return result
            raise
        result["trust"]["ok"] = True

        if cancel_event.is_set():
            result["readOnly"]["error"] = "cancelled"
            return result

        # Authorized read-only query (non-sensitive; never returns the value itself).
        last_error = "no value returned"
        for domain, key in (("com.apple.mobile.battery", "BatteryCurrentCapacity"), (None, "TimeZone")):
            req = {"Label": "Loopback", "Request": "GetValue", "Key": key}
            if domain is not None:
                req["Domain"] = domain
            resp = direct_talk(active_sock, req)
            if resp.get("Error"):
                last_error = sanitize_error(str(resp.get("Error")), secrets)
                break
            if "Value" in resp:
                result["readOnly"]["ok"] = True
                result["readOnly"]["key"] = f"{domain}.{key}" if domain else key
                last_error = ""
                break
        if not result["readOnly"]["ok"]:
            result["readOnly"]["error"] = last_error
    except Exception as error:
        message = "cancelled" if cancel_event.is_set() else sanitize_error(error, secrets)
        if not result["trust"]["ok"]:
            result["trust"]["error"] = message
        elif not result["readOnly"]["ok"]:
            result["readOnly"]["error"] = message
    finally:
        stopped = _stop_session(active_sock, session_id) if session_id else True
        close_ok = stopped
        try:
            active_sock.close()
        except Exception as error:
            close_ok = False
            result["close"]["error"] = sanitize_error(error, secrets)
        result["close"]["ok"] = close_ok
        if not close_ok and not result["close"]["error"]:
            result["close"]["error"] = "StopSession failed"
    return result


# ── Phase 2: control bridge & CoreDeviceProxy IPv6 relay ────────────────────

class Bridge:
    def __init__(self, control):
        self.control = control
        self.send_lock = threading.Lock()
        self.state_lock = threading.Lock()
        self.stop_event = threading.Event()
        self.active_verify = None
        self.active_direct = None

    def send(self, payload):
        line = (json.dumps(payload) + "\n").encode()
        with self.send_lock:
            try:
                self.control.sendall(line)
            except OSError:
                self.stop_event.set()

    def _untrack_socket(self, bucket, sock):
        if sock is None:
            return
        with self.state_lock:
            try:
                bucket["sockets"].remove(sock)
            except ValueError:
                pass

    def _track_socket(self, bucket, sock):
        with self.state_lock:
            bucket["sockets"].append(sock)

    def _listen_local(self):
        server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        server.bind(("127.0.0.1", 0))
        server.listen(1)
        server.settimeout(20)
        return server, server.getsockname()[1]

    def _accept_authorized(self, server, data_token, bucket):
        local, _ = server.accept()
        _close_quietly(server)
        try:
            local.settimeout(5)
            if _exact(local, len(data_token)) != data_token:
                raise RuntimeError("invalid local data token")
            local.settimeout(None)
            local.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            self._track_socket(bucket, local)
            return local
        except Exception:
            _close_quietly(local)
            raise

    def _cancel_bucket(self, bucket):
        if bucket is None:
            return
        bucket["cancel"].set()
        with self.state_lock:
            sockets = list(bucket.get("sockets", ()))
            servers = list(bucket.get("servers", ()))
        for sock in sockets:
            _close_quietly(sock)
        for srv in servers:
            _close_quietly(srv)
        hb = bucket.get("heartbeat")
        if hb is not None:
            hb["stop"].set()
            _close_quietly(hb.get("sock"))

    def cancel_all(self):
        with self.state_lock:
            verify_bucket = self.active_verify
            direct_bucket = self.active_direct
        self._cancel_bucket(verify_bucket)
        self._cancel_bucket(direct_bucket)

    def run_verify(self, message):
        msg_id = message["id"]
        field = message.get("fields", {})
        secrets = _field_secrets(field)
        started = time.monotonic()
        bucket = {"cancel": threading.Event(), "sockets": [], "id": msg_id}
        with self.state_lock:
            if self.active_verify is not None:
                self.send({"id": msg_id, "ok": False, "error": "verification already running"})
                return
            self.active_verify = bucket
        try:
            interfaces = parse_interfaces(message.get("interfaces"))
            if not interfaces:
                self.send({
                    "id": msg_id,
                    "ok": True,
                    "reachable": False,
                    "interface": None,
                    "unauthorizedBlocked": None,
                    "trust": {"ok": False, "error": "no Wi-Fi or Personal Hotspot interface"},
                    "readOnly": {"ok": False, "key": "", "error": ""},
                    "close": {"ok": True, "error": ""},
                    "elapsedMs": int((time.monotonic() - started) * 1000),
                })
                return

            best = None
            errors = []
            for name, ip in interfaces:
                if bucket["cancel"].is_set() or self.stop_event.is_set():
                    errors.append("cancelled")
                    break
                kind = interface_kind(name)
                try:
                    sock = direct_mapped(ip, LOCKDOWN_PORT, timeout=4)
                except Exception as error:
                    errors.append(f"{kind}: {sanitize_error(error, secrets)}")
                    continue
                self._track_socket(bucket, sock)
                outcome = verify_on_connection(sock, field, bucket["cancel"], kind)
                best = outcome
                if outcome["trust"]["ok"] or outcome["trust"]["error"] in DEFINITIVE_ERRORS:
                    break
                errors.append(f"{kind}: {outcome['trust']['error']}")

            if best is None:
                best = {
                    "interface": None,
                    "reachable": False,
                    "unauthorizedBlocked": None,
                    "trust": {"ok": False, "error": "; ".join(errors) or "lockdownd unreachable"},
                    "readOnly": {"ok": False, "key": "", "error": ""},
                    "close": {"ok": True, "error": ""},
                }
            best["elapsedMs"] = int((time.monotonic() - started) * 1000)
            self.send({"id": msg_id, "ok": True, **best})
        except Exception as error:
            self.send({"id": msg_id, "ok": False, "error": sanitize_error(error, secrets)})
        finally:
            with self.state_lock:
                if self.active_verify is bucket:
                    self.active_verify = None

    def _start_heartbeat(self, lockdown, field, ip, bucket):
        attrs = direct_talk(lockdown, {
            "Label": "Loopback",
            "Request": "StartService",
            "Service": "com.apple.mobile.heartbeat",
        })
        if not isinstance(attrs.get("Port"), int):
            raise RuntimeError("heartbeat: %s" % attrs.get("Error", "failed to start"))
        raw = direct_mapped(ip, attrs["Port"], timeout=8)
        self._track_socket(bucket, raw)
        sock = direct_tls(field, raw, timeout=8) if attrs.get("EnableServiceSSL", False) else raw
        state = {"stop": threading.Event(), "failed": threading.Event(), "sock": sock}
        bucket["heartbeat"] = state

        def answer():
            try:
                sock.settimeout(None)
                while not state["stop"].is_set() and not self.stop_event.is_set():
                    size = struct.unpack(">I", _exact(sock, 4))[0]
                    if size == 0 or size > MAX_PLIST_FRAME:
                        raise ValueError("invalid heartbeat frame")
                    plistlib.loads(_exact(sock, size))
                    body = plistlib.dumps({"Command": "Polo"})
                    sock.sendall(struct.pack(">I", len(body)) + body)
            except Exception:
                if not state["stop"].is_set():
                    state["failed"].set()
            finally:
                state["stop"].set()

        threading.Thread(target=answer, daemon=True).start()
        return state

    def _open_core_device_proxy(self, lockdown, field, ip, bucket):
        attrs = direct_talk(lockdown, {
            "Label": "Loopback",
            "Request": "StartService",
            "Service": "com.apple.internal.devicecompute.CoreDeviceProxy",
        })
        if not isinstance(attrs.get("Port"), int):
            raise RuntimeError("CoreDeviceProxy: %s" % attrs.get("Error", "failed to start"))
        if not attrs.get("EnableServiceSSL", False):
            raise RuntimeError("CoreDeviceProxy: TLS required")
        raw = direct_mapped(ip, attrs["Port"], timeout=8)
        raw.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self._track_socket(bucket, raw)
        tls = _ClientTls(field)
        try:
            remote = tls.connect(raw, timeout=10.0)
            scratch = bytearray(65536)
            view = memoryview(scratch)
            payload = json.dumps({"type": "clientHandshakeRequest", "mtu": DIRECT_MSS}).encode()
            tls.send(memoryview(b"CDTunnel" + struct.pack(">H", len(payload)) + payload))
            head = _tls_read_exact(tls, remote, view, 10)
            if head[:8] != b"CDTunnel":
                raise RuntimeError("CoreDeviceProxy: invalid CDTunnel header")
            info = json.loads(_tls_read_exact(tls, remote, view, struct.unpack(">H", head[8:10])[0]))
            address = info.get("clientParameters", {}).get("address")
            server = info.get("serverAddress")
            port = info.get("serverRSDPort")
            mtu = int(info.get("clientParameters", {}).get("mtu", 1500))
            if not isinstance(address, str) or not isinstance(server, str) or not isinstance(port, int):
                raise RuntimeError("CoreDeviceProxy: incomplete CDTunnel reply")
            if not (1280 <= mtu <= 16384):
                raise RuntimeError("CoreDeviceProxy: invalid MTU")
            return tls, remote, {
                "address": address,
                "serverAddress": server,
                "serverRSDPort": port,
                "mtu": mtu,
            }
        except Exception:
            tls.close()
            raise

    def _connect_direct(self, interfaces, field, bucket, secrets):
        errors = []
        for name, ip in interfaces:
            if bucket["cancel"].is_set() or self.stop_event.is_set():
                errors.append("cancelled")
                break
            kind = interface_kind(name)
            opened_lockdown = None
            opened_session = None
            opened_hb = None
            opened_tls = None
            try:
                opened_lockdown = direct_mapped(ip, LOCKDOWN_PORT, timeout=8)
                self._track_socket(bucket, opened_lockdown)
                session = direct_talk(opened_lockdown, {
                    "Label": "Loopback",
                    "Request": "StartSession",
                    "HostID": field["hostId"],
                    "SystemBUID": field["systemBuid"],
                })
                opened_session = session.get("SessionID")
                if not opened_session:
                    raise RuntimeError(f"lockdownd: {session.get('Error') or 'session refused'}")
                if not session.get("EnableSessionSSL", False):
                    raise RuntimeError("lockdownd: session SSL required")
                opened_lockdown = direct_tls(field, opened_lockdown, timeout=8)
                opened_hb = self._start_heartbeat(opened_lockdown, field, ip, bucket)
                opened_tls, raw, info = self._open_core_device_proxy(opened_lockdown, field, ip, bucket)
                bucket["ip"] = ip
                return opened_lockdown, opened_session, opened_tls, raw, info, kind, errors
            except Exception as error:
                if opened_hb is not None:
                    opened_hb["stop"].set()
                    _close_quietly(opened_hb.get("sock"))
                _close_quietly(opened_tls)
                if opened_session and "device certificate mismatch" not in str(error):
                    _stop_session(opened_lockdown, opened_session)
                _close_quietly(opened_lockdown)
                err_text = sanitize_error(error, secrets)
                errors.append(f"{kind}: {err_text}")
                if any(code in err_text for code in DEFINITIVE_ERRORS):
                    break
        return None, None, None, None, None, None, errors

    def _relay_ipv6(self, local, tls, raw, heartbeat, cancel_event):
        up = bytearray()
        down = bytearray(RELAY_CHUNK)
        down_view = memoryview(down)
        watched = [local, raw]
        while not self.stop_event.is_set() and not cancel_event.is_set() and not heartbeat["failed"].is_set():
            ready = [raw] if tls.pending() else select.select(watched, [], [], 0.4)[0]
            if not ready:
                continue
            for end in ready:
                if end is local:
                    chunk = local.recv(RELAY_CHUNK)
                    if not chunk:
                        return
                    up.extend(chunk)
                    pos = 0
                    filled = len(up)
                    while filled - pos >= IPV6_HEADER:
                        if up[pos] >> 4 != 6:
                            raise ValueError("non-IPv6 packet from local stack")
                        total = IPV6_HEADER + ((up[pos + 4] << 8) | up[pos + 5])
                        if filled - pos < total:
                            break
                        pos += total
                    if pos:
                        tls.send(memoryview(up)[:pos])
                        del up[:pos]
                else:
                    length = tls.receive(down_view)
                    if length is None:
                        continue
                    if length == 0:
                        return
                    local.sendall(down_view[:length])

    def _relay_stream(self, local, remote_sock, tls, cancel_event):
        down = bytearray(RELAY_CHUNK)
        down_view = memoryview(down)
        watched = [local, remote_sock]
        while not self.stop_event.is_set() and not cancel_event.is_set():
            ready = [remote_sock] if (tls is not None and tls.pending()) else select.select(watched, [], [], 0.4)[0]
            if not ready:
                continue
            for end in ready:
                if end is local:
                    chunk = local.recv(RELAY_CHUNK)
                    if not chunk:
                        return
                    if tls is not None:
                        tls.send(memoryview(chunk))
                    else:
                        remote_sock.sendall(chunk)
                elif tls is not None:
                    length = tls.receive(down_view)
                    if length is None:
                        continue
                    if length == 0:
                        return
                    local.sendall(down_view[:length])
                else:
                    chunk = remote_sock.recv(RELAY_CHUNK)
                    if not chunk:
                        return
                    local.sendall(chunk)

    def _open_direct_afc(self, bucket, ip, lockdown, lockdown_lock, field):
        with lockdown_lock:
            attrs = direct_talk(lockdown, {
                "Label": "Loopback",
                "Request": "StartService",
                "Service": "com.apple.afc",
            })
        if not isinstance(attrs.get("Port"), int):
            raise RuntimeError(f"afc: {attrs.get('Error') or 'failed to start'}")
        use_ssl = bool(attrs.get("EnableServiceSSL", False))
        raw = direct_mapped(ip, attrs["Port"], timeout=8)
        raw.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self._track_socket(bucket, raw)
        if not use_ssl:
            raw.settimeout(None)
            return raw, None, False
        tls = _ClientTls(field)
        try:
            remote = tls.connect(raw, timeout=10.0)
            return remote, tls, True
        except Exception:
            self._untrack_socket(bucket, raw)
            tls.close()
            raise

    def run_afc(self, message):
        msg_id = message["id"]
        data_token = str(message.get("dataToken") or "").encode("ascii")
        if not data_token:
            self.send({"id": msg_id, "ok": False, "error": "missing data token"})
            return
        with self.state_lock:
            bucket = self.active_direct
        if bucket is None or bucket.get("lockdown") is None:
            self.send({"id": msg_id, "ok": False, "error": "direct session not active"})
            return
        secrets = bucket["secrets"]
        raw = None
        tls = None
        server = None
        local = None
        sent_reply = False
        try:
            raw, tls, use_ssl = self._open_direct_afc(
                bucket, bucket["ip"], bucket["lockdown"], bucket["lockdown_lock"], bucket["field"]
            )
            server, data_port = self._listen_local()
            with self.state_lock:
                bucket["servers"].append(server)
            sent_reply = True
            self.send({"id": msg_id, "ok": True, "port": data_port, "ssl": use_ssl})
            local = self._accept_authorized(server, data_token, bucket)
            with self.state_lock:
                if server in bucket["servers"]:
                    bucket["servers"].remove(server)
            server = None
            self._relay_stream(local, raw, tls, bucket["cancel"])
        except Exception as error:
            if not sent_reply:
                self.send({"id": msg_id, "ok": False, "error": sanitize_error(error, secrets)})
        finally:
            if server is not None:
                with self.state_lock:
                    if server in bucket["servers"]:
                        bucket["servers"].remove(server)
                _close_quietly(server)
            if local is not None:
                self._untrack_socket(bucket, local)
                _close_quietly(local)
            if tls is not None:
                self._untrack_socket(bucket, raw)
                tls.close()
            elif raw is not None:
                self._untrack_socket(bucket, raw)
                _close_quietly(raw)

    def run_direct(self, message):
        msg_id = message["id"]
        field = message.get("fields", {})
        data_token = str(message.get("dataToken") or "").encode("ascii")
        secrets = _field_secrets(field)
        if not data_token:
            self.send({"id": msg_id, "ok": False, "error": "missing data token"})
            return
        bucket = {
            "cancel": threading.Event(),
            "sockets": [],
            "servers": [],
            "heartbeat": None,
            "lockdown": None,
            "lockdown_lock": threading.Lock(),
            "field": field,
            "ip": None,
            "secrets": secrets,
            "id": msg_id,
        }
        with self.state_lock:
            if self.active_direct is not None:
                self.send({"id": msg_id, "ok": False, "error": "direct tunnel already active"})
                return
            self.active_direct = bucket

        lockdown = None
        session_id = None
        tls = None
        server = None
        local = None
        sent_reply = False
        try:
            interfaces = parse_interfaces(message.get("interfaces"))
            if not interfaces:
                sent_reply = True
                self.send({"id": msg_id, "ok": False, "error": "no Wi-Fi or Personal Hotspot interface"})
                return

            lockdown, session_id, tls, raw, info, kind_used, errors = self._connect_direct(
                interfaces, field, bucket, secrets
            )
            if info is None or tls is None or raw is None:
                sent_reply = True
                self.send({"id": msg_id, "ok": False, "error": "; ".join(errors) or "direct connection failed"})
                return

            bucket["lockdown"] = lockdown
            server, data_port = self._listen_local()
            with self.state_lock:
                bucket["servers"].append(server)

            sent_reply = True
            self.send({
                "id": msg_id,
                "ok": True,
                "port": data_port,
                "interface": kind_used,
                "address": info["address"],
                "serverAddress": info["serverAddress"],
                "serverRSDPort": info["serverRSDPort"],
                "mtu": info["mtu"],
            })

            local = self._accept_authorized(server, data_token, bucket)
            with self.state_lock:
                if server in bucket["servers"]:
                    bucket["servers"].remove(server)
            server = None

            self._relay_ipv6(local, tls, raw, bucket["heartbeat"], bucket["cancel"])
        except Exception as error:
            if not sent_reply:
                self.send({"id": msg_id, "ok": False, "error": sanitize_error(error, secrets)})
        finally:
            bucket["lockdown"] = None
            bucket["cancel"].set()
            if bucket.get("heartbeat") is not None:
                bucket["heartbeat"]["stop"].set()
                _close_quietly(bucket["heartbeat"].get("sock"))
            if server is not None:
                _close_quietly(server)
            _close_quietly(local)
            _close_quietly(tls)
            if session_id:
                with bucket["lockdown_lock"]:
                    _stop_session(lockdown, session_id)
            _close_quietly(lockdown)
            with self.state_lock:
                if self.active_direct is bucket:
                    self.active_direct = None


def main():
    params = json.loads(os.environ["SCRIPTING_QUERY_PARAMETERS"])
    control_port = int(params["controlPort"])
    control_token = str(params["controlToken"])
    control = socket.create_connection(("127.0.0.1", control_port), timeout=5)
    control.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
    control.settimeout(None)
    control.sendall((control_token + "\n").encode("ascii"))
    bridge = Bridge(control)
    reader = control.makefile("r")
    threads = []
    try:
        for line in reader:
            try:
                message = json.loads(line)
            except ValueError:
                continue
            cmd = message.get("cmd")
            if cmd == "ping":
                bridge.send({"id": message.get("id"), "ok": True})
            elif cmd in ("verify", "direct", "afc"):
                target = (
                    bridge.run_verify if cmd == "verify"
                    else bridge.run_direct if cmd == "direct"
                    else bridge.run_afc
                )
                thread = threading.Thread(target=target, args=(message,), daemon=True)
                thread.start()
                threads.append(thread)
            elif cmd == "cancel":
                target_id = message.get("targetId")
                with bridge.state_lock:
                    verify_bucket = bridge.active_verify
                    direct_bucket = bridge.active_direct
                if verify_bucket is not None and (target_id is None or verify_bucket.get("id") == target_id):
                    bridge._cancel_bucket(verify_bucket)
                if direct_bucket is not None and (target_id is None or direct_bucket.get("id") == target_id):
                    bridge._cancel_bucket(direct_bucket)
                bridge.send({"id": message.get("id"), "ok": True})
            elif cmd == "close":
                bridge.stop_event.set()
                bridge.cancel_all()
                for thread in threads:
                    thread.join(2.0)
                bridge.send({"id": message.get("id"), "ok": True, "closed": True})
                return
            else:
                bridge.send({"id": message.get("id"), "ok": False, "error": "unknown command"})
    finally:
        bridge.stop_event.set()
        bridge.cancel_all()
        for thread in threads:
            thread.join(2.0)
        _close_quietly(reader)
        _close_quietly(control)


if __name__ == "__main__":
    main()

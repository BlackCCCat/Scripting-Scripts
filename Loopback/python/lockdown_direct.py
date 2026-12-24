"""Independent Lockdownd direct transport for Loopback.

Adapted from SideInstaller's direct lockdownd host. Runs on demand over an
authenticated 127.0.0.1 control socket, with no VPN, proxy, or WireGuard
reflector. Never prints or returns pairing credentials, session IDs, or full
device identifiers.
"""

import base64
import ctypes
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
TLS1_2_VERSION = 0x0303
SSL_CTRL_SET_MIN_PROTO_VERSION = 123
SSL_CTRL_SET_MAX_PROTO_VERSION = 124
SSL_CTRL_SET_MAX_SEND_FRAGMENT = 52
SSL_ERROR_WANT_READ = 2
SSL_ERROR_WANT_WRITE = 3
VIRTUAL_PREFIXES = ("utun", "ipsec", "awdl", "llw", "nan", "anpi", "lo", "pdp_ip")
THREAD_STACK = 1 << 20

threading.stack_size(THREAD_STACK)
libc = ctypes.CDLL(None, use_errno=True)


def _load_libssl():
    try:
        lib = ctypes.CDLL(None)
        lib.OpenSSL_version_num.restype = ctypes.c_ulong
        if lib.OpenSSL_version_num() < 0x10101000:
            return None
        lib.TLS_client_method.restype = ctypes.c_void_p
        lib.SSL_CTX_new.restype = ctypes.c_void_p
        lib.SSL_CTX_new.argtypes = [ctypes.c_void_p]
        lib.SSL_CTX_ctrl.restype = ctypes.c_long
        lib.SSL_CTX_ctrl.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_long, ctypes.c_void_p]
        lib.SSL_CTX_set_cipher_list.argtypes = [ctypes.c_void_p, ctypes.c_char_p]
        lib.SSL_CTX_set_cipher_list.restype = ctypes.c_int
        lib.SSL_CTX_use_certificate_file.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
        lib.SSL_CTX_use_certificate_file.restype = ctypes.c_int
        lib.SSL_CTX_use_PrivateKey_file.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_int]
        lib.SSL_CTX_use_PrivateKey_file.restype = ctypes.c_int
        lib.SSL_CTX_check_private_key.argtypes = [ctypes.c_void_p]
        lib.SSL_CTX_check_private_key.restype = ctypes.c_int
        lib.SSL_CTX_set_verify.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_void_p]
        lib.SSL_CTX_free.argtypes = [ctypes.c_void_p]
        lib.SSL_new.restype = ctypes.c_void_p
        lib.SSL_new.argtypes = [ctypes.c_void_p]
        lib.SSL_set_fd.argtypes = [ctypes.c_void_p, ctypes.c_int]
        lib.SSL_connect.argtypes = [ctypes.c_void_p]
        lib.SSL_get_error.argtypes = [ctypes.c_void_p, ctypes.c_int]
        lib.SSL_write.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int]
        lib.SSL_read.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_int]
        lib.SSL_pending.argtypes = [ctypes.c_void_p]
        lib.SSL_get1_peer_certificate.argtypes = [ctypes.c_void_p]
        lib.SSL_get1_peer_certificate.restype = ctypes.c_void_p
        lib.X509_free.argtypes = [ctypes.c_void_p]
        lib.i2d_X509.argtypes = [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)]
        lib.i2d_X509.restype = ctypes.c_int
        lib.SSL_free.argtypes = [ctypes.c_void_p]
        return lib
    except (AttributeError, OSError):
        return None


LIBSSL = _load_libssl()

_UUID_RE = re.compile(r"\b[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}\b")
_IPV4_RE = re.compile(r"\b(\d{1,3}\.\d{1,3})\.\d{1,3}\.\d{1,3}\b")
_B64_RE = re.compile(r"[A-Za-z0-9+/]{32,}={0,2}")
_PEM_RE = re.compile(r"-----BEGIN [A-Z ]+-----.*?-----END [A-Z ]+-----", re.S)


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


class _SockaddrIn(ctypes.Structure):
    _fields_ = [
        ("sin_len", ctypes.c_uint8),
        ("sin_family", ctypes.c_uint8),
        ("sin_port", ctypes.c_uint16),
        ("sin_addr", ctypes.c_uint32),
        ("sin_zero", ctypes.c_char * 8),
    ]


class _IfAddrs(ctypes.Structure):
    pass


_IfAddrs._fields_ = [
    ("ifa_next", ctypes.POINTER(_IfAddrs)),
    ("ifa_name", ctypes.c_char_p),
    ("ifa_flags", ctypes.c_uint),
    ("ifa_addr", ctypes.POINTER(_SockaddrIn)),
    ("ifa_netmask", ctypes.POINTER(_SockaddrIn)),
    ("ifa_dstaddr", ctypes.POINTER(_SockaddrIn)),
    ("ifa_data", ctypes.c_void_p),
]


def direct_interfaces():
    try:
        libc.getifaddrs.argtypes = [ctypes.POINTER(ctypes.POINTER(_IfAddrs))]
        libc.getifaddrs.restype = ctypes.c_int
        libc.freeifaddrs.argtypes = [ctypes.POINTER(_IfAddrs)]
        head = ctypes.POINTER(_IfAddrs)()
        if libc.getifaddrs(ctypes.byref(head)) != 0:
            return []
    except AttributeError:
        return []
    found = []
    node = head
    try:
        while node:
            entry = node.contents
            if entry.ifa_addr and entry.ifa_addr.contents.sin_family == socket.AF_INET:
                flags = entry.ifa_flags
                if (flags & 0x1) and not (flags & 0x8) and not (flags & 0x10):
                    ip = socket.inet_ntoa(struct.pack("<I", entry.ifa_addr.contents.sin_addr))
                    name = entry.ifa_name.decode() if entry.ifa_name else ""
                    if ip != "0.0.0.0" and not ip.startswith("127.") and not name.startswith(VIRTUAL_PREFIXES):
                        found.append((name, ip))
            node = entry.ifa_next
    finally:
        libc.freeifaddrs(head)
    return sorted(found, key=lambda item: 0 if item[0] == "en0" else 1 if item[0] == "bridge100" else 2)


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
        try:
            sock.close()
        except OSError:
            pass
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


def _with_host_key_files(field, loader):
    folder = tempfile.mkdtemp(prefix="lb-ld-")
    cert_path = os.path.join(folder, "host.pem")
    key_path = os.path.join(folder, "host.key")
    try:
        os.chmod(folder, 0o700)
        _write_private_file(cert_path, base64.b64decode(field["hostCertificate"]))
        _write_private_file(key_path, base64.b64decode(field["hostPrivateKey"]))
        return loader(cert_path, key_path)
    finally:
        _wipe_and_unlink(cert_path)
        _wipe_and_unlink(key_path)
        try:
            os.rmdir(folder)
        except OSError:
            pass


def _ssl_context(field):
    def load(cert_path, key_path):
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.minimum_version = ssl.TLSVersion.TLSv1_2
        context.maximum_version = ssl.TLSVersion.TLSv1_3
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        context.options |= getattr(ssl, "OP_LEGACY_SERVER_CONNECT", 0x4)
        context.load_cert_chain(cert_path, key_path)
        return context
    return _with_host_key_files(field, load)


def direct_tls(field, raw, timeout=10):
    context = _ssl_context(field)
    raw.settimeout(timeout)
    tls = context.wrap_socket(raw, server_hostname=None)
    peer = tls.getpeercert(binary_form=True)
    expected = _pem_der(base64.b64decode(field["deviceCertificate"]))
    if peer != expected:
        try:
            tls.close()
        except OSError:
            pass
        raise ValueError("device certificate mismatch")
    return tls


class _NativeClientTls:
    def __init__(self, lib, field):
        self.lib = lib
        self.session = None
        self.raw = None
        self.context = None
        self.expected = _pem_der(base64.b64decode(field["deviceCertificate"]))

        def load(cert_path, key_path):
            ctx = lib.SSL_CTX_new(lib.TLS_client_method())
            if not ctx:
                raise OSError("SSL_CTX_new failed")
            try:
                lib.SSL_CTX_ctrl(ctx, SSL_CTRL_SET_MIN_PROTO_VERSION, TLS1_2_VERSION, None)
                lib.SSL_CTX_ctrl(ctx, SSL_CTRL_SET_MAX_PROTO_VERSION, TLS1_2_VERSION, None)
                if lib.SSL_CTX_set_cipher_list(ctx, b"ALL:!aNULL:!eNULL:@SECLEVEL=0") != 1:
                    raise OSError("SSL_CTX_set_cipher_list failed")
                if lib.SSL_CTX_ctrl(ctx, SSL_CTRL_SET_MAX_SEND_FRAGMENT, DIRECT_RECORD, None) != 1:
                    raise OSError("SSL_CTX_set_max_send_fragment failed")
                lib.SSL_CTX_set_verify(ctx, 0, None)
                if lib.SSL_CTX_use_certificate_file(ctx, cert_path.encode(), 1) != 1:
                    raise OSError("SSL_CTX_use_certificate_file failed")
                if lib.SSL_CTX_use_PrivateKey_file(ctx, key_path.encode(), 1) != 1:
                    raise OSError("SSL_CTX_use_PrivateKey_file failed")
                if lib.SSL_CTX_check_private_key(ctx) != 1:
                    raise OSError("SSL_CTX_check_private_key failed")
                return ctx
            except Exception:
                lib.SSL_CTX_free(ctx)
                raise

        self.context = _with_host_key_files(field, load)

    def connect(self, raw, timeout=10.0):
        self.raw = raw
        self.session = self.lib.SSL_new(self.context)
        if not self.session or self.lib.SSL_set_fd(self.session, raw.fileno()) != 1:
            raise OSError("SSL_new failed")
        deadline = time.monotonic() + timeout
        result = self.lib.SSL_connect(self.session)
        while result != 1:
            code = self.lib.SSL_get_error(self.session, result)
            left = deadline - time.monotonic()
            if code not in (SSL_ERROR_WANT_READ, SSL_ERROR_WANT_WRITE) or left <= 0:
                raise OSError("SSL_connect failed (error %d)" % code)
            if code == SSL_ERROR_WANT_READ:
                select.select([raw], [], [], min(0.5, left))
            else:
                select.select([], [raw], [], min(0.5, left))
            result = self.lib.SSL_connect(self.session)
        cert = self.lib.SSL_get1_peer_certificate(self.session)
        if not cert:
            raise ValueError("device sent no certificate")
        try:
            length = self.lib.i2d_X509(cert, None)
            if length <= 0:
                raise ValueError("device certificate encoding failed")
            buf = ctypes.create_string_buffer(length)
            ptr = ctypes.c_void_p(ctypes.addressof(buf))
            self.lib.i2d_X509(cert, ctypes.byref(ptr))
            if buf.raw[:length] != self.expected:
                raise ValueError("device certificate mismatch")
        finally:
            self.lib.X509_free(cert)
        return raw

    def pending(self):
        return self.lib.SSL_pending(self.session) > 0

    def receive(self, _buffer, view):
        result = self.lib.SSL_read(self.session, _buffer, len(view))
        if result > 0:
            return result
        if self.lib.SSL_get_error(self.session, result) in (SSL_ERROR_WANT_READ, SSL_ERROR_WANT_WRITE):
            return None
        return 0

    def send(self, buffer, _view, length):
        if self.lib.SSL_write(self.session, buffer, length) != length:
            raise EOFError("TLS write failed")

    def send_bytes(self, data):
        if self.lib.SSL_write(self.session, ctypes.cast(ctypes.c_char_p(data), ctypes.c_void_p), len(data)) != len(data):
            raise EOFError("TLS write failed")

    def close(self):
        if self.session is not None:
            self.lib.SSL_free(self.session)
            self.session = None
        if self.context:
            self.lib.SSL_CTX_free(self.context)
            self.context = None
        if self.raw is not None:
            try:
                self.raw.close()
            except OSError:
                pass
            self.raw = None


class _PythonClientTls:
    def __init__(self, field):
        self.context = _ssl_context(field)
        self.raw = None
        self.tls = None
        self.expected = _pem_der(base64.b64decode(field["deviceCertificate"]))

    def connect(self, raw, timeout=10.0):
        self.raw = raw
        raw.settimeout(timeout)
        self.tls = self.context.wrap_socket(raw, server_hostname=None)
        peer = self.tls.getpeercert(binary_form=True)
        if peer != self.expected:
            self.close()
            raise ValueError("device certificate mismatch")
        return self.tls

    def pending(self):
        return self.tls.pending() > 0

    def receive(self, _buffer, view):
        return self.tls.recv_into(view)

    def send(self, _buffer, view, length):
        for at in range(0, length, DIRECT_RECORD):
            self.tls.sendall(view[at:min(at + DIRECT_RECORD, length)])

    def send_bytes(self, data):
        self.tls.sendall(data)

    def close(self):
        if self.tls is not None:
            try:
                self.tls.close()
            except OSError:
                pass
            self.tls = None
            self.raw = None
        elif self.raw is not None:
            try:
                self.raw.close()
            except OSError:
                pass
            self.raw = None


def _open_service_tls(field, raw, timeout=10.0):
    tls = None
    if LIBSSL is not None:
        try:
            tls = _NativeClientTls(LIBSSL, field)
        except Exception:
            tls = None
    if tls is None:
        tls = _PythonClientTls(field)
    try:
        remote = tls.connect(raw, timeout=timeout)
    except Exception:
        tls.close()
        raise
    return tls, remote


def _tls_read_exact(tls, remote, scratch, view, count, seconds=10.0):
    deadline = time.monotonic() + seconds
    out = bytearray()
    while len(out) < count:
        need = count - len(out)
        got = tls.receive(scratch, view[:need])
        if got is None:
            left = deadline - time.monotonic()
            if left <= 0 or not select.select([remote], [], [], left)[0]:
                raise TimeoutError("CDTunnel handshake timed out")
            continue
        if got == 0:
            raise EOFError("CDTunnel closed during handshake")
        out.extend(view[:got])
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
        queries = (
            ("com.apple.mobile.battery", "BatteryCurrentCapacity"),
            (None, "TimeZone"),
        )
        last_error = "no value returned"
        for domain, key in queries:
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

    def _track_socket(self, bucket, sock):
        with self.state_lock:
            bucket["sockets"].append(sock)

    def _cancel_bucket(self, bucket):
        if bucket is None:
            return
        bucket["cancel"].set()
        with self.state_lock:
            sockets = list(bucket.get("sockets", ()))
        for sock in sockets:
            _close_quietly(sock)
        server = bucket.get("server")
        if server is not None:
            _close_quietly(server)
        hb = bucket.get("heartbeat")
        if hb is not None:
            hb["stop"].set()
            _close_quietly(hb.get("sock"))

    def cancel_all(self):
        with self.state_lock:
            v = self.active_verify
            d = self.active_direct
        self._cancel_bucket(v)
        self._cancel_bucket(d)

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
            interfaces = direct_interfaces()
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
                if outcome["trust"]["ok"]:
                    break
                # InvalidHostID / cert mismatch / pending trust are definitive responses from lockdownd.
                err = outcome["trust"]["error"]
                if err in ("InvalidHostID", "PairingDialogResponsePending", "device certificate mismatch", "session SSL required", "cancelled"):
                    break
                errors.append(f"{kind}: {err}")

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

        thread = threading.Thread(target=answer, daemon=True)
        thread.start()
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
        tls, remote = _open_service_tls(field, raw, timeout=10.0)
        try:
            scratch = ctypes.create_string_buffer(65536)
            view = memoryview(scratch).cast("B")
            payload = json.dumps({"type": "clientHandshakeRequest", "mtu": DIRECT_MSS}).encode()
            tls.send_bytes(b"CDTunnel" + struct.pack(">H", len(payload)) + payload)
            head = _tls_read_exact(tls, remote, scratch, view, 10)
            if head[:8] != b"CDTunnel":
                raise RuntimeError("CoreDeviceProxy: invalid CDTunnel header")
            info = json.loads(_tls_read_exact(tls, remote, scratch, view, struct.unpack(">H", head[8:10])[0]))
            address = info.get("clientParameters", {}).get("address")
            server = info.get("serverAddress")
            port = info.get("serverRSDPort")
            mtu = int(info.get("clientParameters", {}).get("mtu", 1500))
            if not isinstance(address, str) or not isinstance(server, str) or not isinstance(port, int):
                raise RuntimeError("CoreDeviceProxy: incomplete CDTunnel reply")
            if not (1280 <= mtu <= 16384):
                raise RuntimeError("CoreDeviceProxy: invalid MTU")
            remote.settimeout(None)
            return tls, remote, {
                "address": address,
                "serverAddress": server,
                "serverRSDPort": port,
                "mtu": mtu,
            }
        except Exception:
            tls.close()
            raise

    def run_direct(self, message):
        msg_id = message["id"]
        field = message.get("fields", {})
        data_token = str(message.get("dataToken") or "").encode("ascii")
        secrets = _field_secrets(field)
        if not data_token:
            self.send({"id": msg_id, "ok": False, "error": "missing data token"})
            return
        bucket = {"cancel": threading.Event(), "sockets": [], "heartbeat": None, "server": None, "id": msg_id}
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
        kind_used = None
        sent_reply = False
        try:
            interfaces = direct_interfaces()
            if not interfaces:
                sent_reply = True
                self.send({"id": msg_id, "ok": False, "error": "no Wi-Fi or Personal Hotspot interface"})
                return
            errors = []
            info = None
            raw = None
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
                        err = str(session.get("Error") or "session refused")
                        raise RuntimeError(f"lockdownd: {err}")
                    if not session.get("EnableSessionSSL", False):
                        raise RuntimeError("lockdownd: session SSL required")
                    opened_lockdown = direct_tls(field, opened_lockdown, timeout=8)
                    opened_hb = self._start_heartbeat(opened_lockdown, field, ip, bucket)
                    opened_tls, raw, info = self._open_core_device_proxy(opened_lockdown, field, ip, bucket)
                    lockdown = opened_lockdown
                    session_id = opened_session
                    tls = opened_tls
                    kind_used = kind
                    break
                except Exception as error:
                    if opened_hb is not None:
                        opened_hb["stop"].set()
                        _close_quietly(opened_hb.get("sock"))
                    _close_quietly(opened_tls)
                    if opened_session:
                        _stop_session(opened_lockdown, opened_session)
                    _close_quietly(opened_lockdown)
                    err_text = sanitize_error(error, secrets)
                    errors.append(f"{kind}: {err_text}")
                    if any(code in err_text for code in ("InvalidHostID", "PairingDialogResponsePending", "device certificate mismatch")):
                        break

            if info is None or tls is None or raw is None:
                sent_reply = True
                self.send({"id": msg_id, "ok": False, "error": "; ".join(errors) or "direct connection failed"})
                return

            server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            server.bind(("127.0.0.1", 0))
            server.listen(1)
            server.settimeout(20)
            bucket["server"] = server
            data_port = server.getsockname()[1]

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

            local, _ = server.accept()
            _close_quietly(server)
            server = None
            bucket["server"] = None
            local.settimeout(5)
            received_token = _exact(local, len(data_token))
            if received_token != data_token:
                raise RuntimeError("invalid local data token")
            local.settimeout(None)
            local.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
            self._track_socket(bucket, local)

            heartbeat = bucket["heartbeat"]
            up = ctypes.create_string_buffer(RELAY_CHUNK)
            up_view = memoryview(up).cast("B")
            up_base = ctypes.addressof(up)
            carry = 0
            down = ctypes.create_string_buffer(RELAY_CHUNK)
            down_view = memoryview(down).cast("B")
            watched = [local, raw]
            while not self.stop_event.is_set() and not bucket["cancel"].is_set() and not heartbeat["failed"].is_set():
                if tls.pending():
                    ready = [raw]
                else:
                    ready = select.select(watched, [], [], 0.4)[0]
                    if not ready:
                        continue
                closed = False
                for end in ready:
                    if end is local:
                        length = local.recv_into(up_view[carry:])
                        if length == 0:
                            closed = True
                            break
                        filled = carry + length
                        pos = 0
                        while filled - pos >= IPV6_HEADER:
                            if up_view[pos] >> 4 != 6:
                                raise ValueError("non-IPv6 packet from local stack")
                            total = IPV6_HEADER + ((up_view[pos + 4] << 8) | up_view[pos + 5])
                            if filled - pos < total:
                                break
                            pos += total
                        if pos:
                            tls.send(up, up_view, pos)
                        carry = filled - pos
                        if carry and pos:
                            ctypes.memmove(up_base, up_base + pos, carry)
                    else:
                        length = tls.receive(down, down_view)
                        if length is None:
                            continue
                        if length == 0:
                            closed = True
                            break
                        local.sendall(down_view[:length])
                if closed:
                    break
        except Exception as error:
            if not sent_reply:
                self.send({"id": msg_id, "ok": False, "error": sanitize_error(error, secrets)})
        finally:
            if bucket.get("heartbeat") is not None:
                bucket["heartbeat"]["stop"].set()
                _close_quietly(bucket["heartbeat"].get("sock"))
            _close_quietly(server)
            _close_quietly(local)
            _close_quietly(tls)
            if session_id:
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
            elif cmd == "verify":
                t = threading.Thread(target=bridge.run_verify, args=(message,), daemon=True)
                t.start()
                threads.append(t)
            elif cmd == "direct":
                t = threading.Thread(target=bridge.run_direct, args=(message,), daemon=True)
                t.start()
                threads.append(t)
            elif cmd == "cancel":
                target_id = message.get("targetId")
                with bridge.state_lock:
                    v = bridge.active_verify
                    d = bridge.active_direct
                if v is not None and (target_id is None or v.get("id") == target_id):
                    bridge._cancel_bucket(v)
                if d is not None and (target_id is None or d.get("id") == target_id):
                    bridge._cancel_bucket(d)
                bridge.send({"id": message.get("id"), "ok": True})
            elif cmd == "close":
                bridge.stop_event.set()
                bridge.cancel_all()
                for t in threads:
                    t.join(2.0)
                bridge.send({"id": message.get("id"), "ok": True, "closed": True})
                return
            else:
                bridge.send({"id": message.get("id"), "ok": False, "error": "unknown command"})
    finally:
        bridge.stop_event.set()
        bridge.cancel_all()
        for t in threads:
            t.join(2.0)
        _close_quietly(reader)
        _close_quietly(control)


if __name__ == "__main__":
    main()

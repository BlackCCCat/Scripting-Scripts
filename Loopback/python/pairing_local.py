"""Short-lived DNS-SD announcement for the pairing listener on this phone only."""
import ctypes
import json
import os
import select
import socket
import struct
import sys
import time
import uuid

LOOPBACK = "127.0.0.1"
GROUP = "224.0.0.251"
SERVICE = "_remotepairing-pairable-host._tcp.local"


def hostname_shape(host):
    normalized = host.lower()
    suffix = normalized.endswith(".local")
    dots = host.count(".")
    valid = suffix and dots == 1
    return valid, (f"length={len(host)} dots={dots} local={suffix} valid={valid} "
                   f"isLocalhost={normalized == 'localhost'}")


def compare_hostnames(host, timeout=1.5):
    # getfqdn can block in the system resolver. Only the caller writes logs,
    # so a late result cannot leak into a later Python invocation.
    import threading

    results = {}

    def collect():
        previous = None
        for source in ("gethostname", "getfqdn"):
            try:
                value = getattr(socket, source)().rstrip(".")
                key = value.lower()
                _, shape = hostname_shape(value)
                match = key == host.lower() if key and host else "Unknown"
                row = f"{shape} sameAsNS={match}"
                if source == "getfqdn":
                    same = key == previous if key and previous else "Unknown"
                    row += f" sameAsHostname={same}"
                previous = key
                results[source] = row
            except Exception as error:
                code = getattr(error, "errno", None)
                results[source] = f"error errno={code if isinstance(code, int) else 'Unknown'}"

    worker = threading.Thread(target=collect, daemon=True)
    worker.start()
    worker.join(timeout)
    for source in ("gethostname", "getfqdn"):
        print(f"[pairdiag] {source} {results.get(source, 'timeout')}")


def checked_hostname(raw, on_localhost=None):
    host = (raw or b"").decode().rstrip(".")
    valid, shape = hostname_shape(host)
    print(f"[pairdiag] hostname {shape}")
    if host.lower() == "localhost" and on_localhost is not None:
        return on_localhost()
    if not valid:
        try:
            compare_hostnames(host)
        except Exception:
            # Diagnostics must never replace the original validation error.
            print("[pairdiag] comparison unavailable")
        raise RuntimeError("No local Bonjour hostname")
    return host


def local_hostname(on_localhost=None):
    objc = ctypes.CDLL("/usr/lib/libobjc.A.dylib")
    pointer = ctypes.c_void_p
    for lookup in (objc.objc_getClass, objc.sel_registerName):
        lookup.argtypes = [ctypes.c_char_p]
        lookup.restype = pointer

    def send(receiver, name, result=pointer):
        selector = objc.sel_registerName(name)
        if not receiver or not selector:
            raise RuntimeError("NSProcessInfo unavailable")
        invoke = ctypes.CFUNCTYPE(result, pointer, pointer)(("objc_msgSend", objc))
        return invoke(receiver, selector)

    info = send(objc.objc_getClass(b"NSProcessInfo"), b"processInfo")
    raw = send(send(info, b"hostName"), b"UTF8String", ctypes.c_char_p)
    return checked_hostname(raw, on_localhost)


def resolved_hostname(control):
    # Request a fresh name on the existing authenticated local control stream.
    # The temporary Bonjour lookup has its own 15-second deadline.
    previous = control.gettimeout()
    control.settimeout(20)
    try:
        control.sendall(b"H")
        size = control.recv(1)
        if not size or not 7 <= size[0] <= 69:
            raise RuntimeError("No local Bonjour hostname")
        data = bytearray()
        while len(data) < size[0]:
            chunk = control.recv(size[0] - len(data))
            if not chunk:
                raise RuntimeError("No local Bonjour hostname")
            data.extend(chunk)
    finally:
        control.settimeout(previous)
    label, _, suffix = data.partition(b".")
    if (suffix != b"local" or not label or label.lower() == b"localhost"
            or label.startswith(b"-") or label.endswith(b"-") or not label.replace(b"-", b"").isalnum()):
        raise RuntimeError("No local Bonjour hostname")
    print("[pairdiag] stage=resolved")
    return data.decode("ascii")


def name(value):
    labels = [label.encode() for label in value.split(".")]
    if not all(0 < len(label) <= 63 for label in labels):
        raise ValueError("Invalid DNS label")
    return b"".join(bytes([len(label)]) + label for label in labels) + b"\0"


def announcement(txt, port, host, ttl):
    identity = str(uuid.UUID(txt["identifier"])).upper()
    instance = name(identity + "." + SERVICE)
    fields = [f"{key}={value}".encode() for key, value in txt.items()]
    data = b"".join(bytes([len(field)]) + field for field in fields)
    target = struct.pack("!HHH", 0, 0, port) + name(host)

    def record(owner, kind, payload):
        # PTR is shared. SRV and TXT belong exclusively to this random instance.
        flags = 1 if kind == 12 else 0x8001
        return owner + struct.pack("!HHIH", kind, flags, ttl, len(payload)) + payload

    return (struct.pack("!6H", 0, 0x8400, 0, 3, 0, 0)
            + record(name(SERVICE), 12, instance)
            + record(instance, 33, target)
            + record(instance, 16, data))


def advertise(control, udp, host, args):
    txt = json.loads(args["txt"])
    port = int(args["port"])
    packet = announcement(txt, port, host, 8)
    goodbye = announcement(txt, port, host, 0)
    question = name(SERVICE).lower() + b"\x00\x0c"
    destination = (GROUP, 5353)
    deadline = time.monotonic() + 190
    try:
        udp.sendto(packet, destination)
        control.sendall(b"R")
        last = time.monotonic()
        while time.monotonic() < deadline:
            ready, _, _ = select.select([control, udp], [], [], max(0, last + 2 - time.monotonic()))
            if control in ready:
                break  # Stop on EOF as well as explicit cancellation.
            now = time.monotonic()
            if now - last >= 2:
                udp.sendto(packet, destination)
                last = now
            if udp in ready:
                message, peer = udp.recvfrom(2048)
                # Only respond to local PTR requests for our service. Leave
                # hostname/address records entirely to the system resolver.
                if (peer[0] == LOOPBACK and now - last >= 0.25 and len(message) >= 12
                        and not message[2] & 0x80 and message[4:6] != b"\0\0"
                        and message[12:].lower().startswith(question)):
                    udp.sendto(packet, destination)
                    last = now
    finally:
        try:
            udp.sendto(goodbye, destination)
        except OSError:
            pass


def main(args):
    print("[pairdiag] python=" + sys.version.split()[0])
    try:
        matches = os.path.samefile(os.getcwd(), os.path.dirname(os.path.abspath(__file__)))
        print(f"[pairdiag] cwdMatchesEntry={matches}")
    except (OSError, NameError, TypeError, ValueError) as error:
        print(f"[pairdiag] cwdCheckErrno={getattr(error, 'errno', None)}")
    print("[pairdiag] stage=control")
    with socket.create_connection((LOOPBACK, int(args["control"])), timeout=5) as control:
        control.sendall(args["token"].encode("ascii"))
        if control.recv(1) != b"Y":
            return
        print("[pairdiag] stage=hostname")
        host = local_hostname(lambda: resolved_hostname(control))
        print("[pairdiag] stage=socket")
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
            udp.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            udp.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
            # Darwin IP_BOUND_IF confines the shared mDNS socket to lo0.
            udp.setsockopt(socket.IPPROTO_IP, getattr(socket, "IP_BOUND_IF", 25),
                           socket.if_nametoindex("lo0"))
            interface = socket.inet_aton(LOOPBACK)
            udp.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_IF, interface)
            udp.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_LOOP, 1)
            udp.setsockopt(socket.IPPROTO_IP, socket.IP_MULTICAST_TTL, 255)
            udp.bind(("", 5353))
            udp.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, socket.inet_aton(GROUP) + interface)
            print("[pairdiag] stage=publish")
            advertise(control, udp, host, args)


def run(args):
    if args.get("operation") == "checkHostname":
        # The app performs any Bonjour lookup. No pairing listener or credentials here.
        print("[pairdiag] stage=hostname")
        local_hostname(lambda: print("[pairdiag] stage=localhost"))
        return
    main(args)


if __name__ == "__main__":
    run(json.loads(os.environ["SCRIPTING_QUERY_PARAMETERS"]))

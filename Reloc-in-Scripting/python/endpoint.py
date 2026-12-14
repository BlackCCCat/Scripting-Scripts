"""The host bridge lacks a type for the endpoint's asynchronous Objective-C Block."""
import ctypes as c
import json
import os
import queue
import sys
import time
from pathlib import Path

from check import inspect_client, ENDPOINT


def setup(site):
    sys.path.insert(0, site)
    try:
        import rubicon.objc as objc
        from rubicon.objc.runtime import autoreleasepool
        return objc, autoreleasepool
    finally:
        sys.path.remove(site)


def handler(objc, receive):
    # The hidden Block argument is supplied by Rubicon. The three explicit
    # Objective-C objects are NSString, NSString and NSData (return type void).
    def incoming(connection, endpoint, payload):
        try:
            values = tuple(objc.py_from_ns(objc.ObjCInstance(x))
                           for x in (connection, endpoint, payload))
            if not isinstance(values[2], bytes):
                raise TypeError("Expected NSData")
            receive(values)
        except BaseException as error:
            # Never propagate a Python exception through the native callback.
            receive(RuntimeError(f"Block: {type(error).__name__}: {error}"))

    return objc.Block(incoming, None, objc.objc_id, objc.objc_id, objc.objc_id)


def selftest(objc):
    result = []
    block = handler(objc, result.append)
    sample = ("test-connection", "test-endpoint", b"\x00\xff\x80\x01")
    objc.ObjCBlock(block.block)(*(objc.ns_from_py(x) for x in sample))
    if result != [sample]:
        raise RuntimeError(str(result[0]) if result else "No Block callback")
    return {"version": objc.__version__, "ok": True}


def serve(objc, options):
    root = Path(options["work"])
    live = root / "live"
    connection = options["connection"]
    if not live.exists():
        return {"ok": True}
    inspect_client()
    client = objc.send_message(objc.ObjCClass("ACCTransportClient"), "sharedClient",
                               restype=objc.objc_id, argtypes=[])
    if not client:
        raise RuntimeError("ACCTransportClient.sharedClient unavailable")

    pending = queue.Queue(maxsize=64)
    closed = False
    overflow = False

    def enqueue(value):
        nonlocal overflow
        if closed:
            return
        try:
            pending.put_nowait(value)
        except queue.Full:
            overflow = True

    # Keep a strong reference throughout registration, callbacks and teardown.
    block = handler(objc, enqueue)
    if not live.exists():
        return {"ok": True}
    endpoint = objc.send_message(
        client, ENDPOINT, 5, 4, objc.ns_from_py(options["identifier"]), block,
        objc.ns_from_py(connection), False,
        restype=objc.objc_id,
        argtypes=[c.c_int, c.c_int, objc.objc_id, objc.objc_block, objc.objc_id, c.c_bool],
    )
    if not endpoint:
        raise RuntimeError("createEndpoint returned nil")

    # Publish complete records by atomic rename. No listener or network port.
    def write(name, data):
        tmp = root / "pending"
        tmp.write_bytes(data)
        tmp.replace(root / name)

    try:
        endpoint_id = objc.py_from_ns(objc.ObjCInstance(endpoint))
        if not isinstance(endpoint_id, str) or not endpoint_id:
            raise RuntimeError("Expected endpoint UUID string")
        write("ready", endpoint_id.encode("utf-8"))
        # The JS session owns the lifetime. Release orphaned endpoints if the
        # script disappears without deleting the live marker.
        heartbeat = root / "heartbeat"
        last_seen = time.monotonic()
        stamp = None
        check_at = last_seen
        count = 0
        while live.exists():
            now = time.monotonic()
            if now >= check_at:
                check_at = now + 5
                if heartbeat.exists():
                    current = heartbeat.stat().st_mtime_ns
                    if current != stamp:
                        stamp, last_seen = current, now
                if now - last_seen > 60:
                    raise TimeoutError("Virtual accessory client stopped responding")
            if overflow:
                raise BufferError("Callback queue full")
            try:
                item = pending.get(timeout=0.025)
            except queue.Empty:
                continue
            if isinstance(item, BaseException):
                raise item
            source, target, data = item
            if (source, target) != (connection, endpoint_id):
                raise RuntimeError("Unexpected connection or endpoint UUID")
            if not data:
                continue
            # Bound unread traffic, not the total traffic over a long session.
            if len(data) > 65536 or (count >= 128 and (root / str(count - 128)).exists()):
                raise BufferError("Virtual accessory receive backlog exceeded")
            write(str(count), data)
            count += 1
    finally:
        closed = True
        released = objc.send_message(client, "destroyEndpointWithUUID:", endpoint,
                                     restype=c.c_bool, argtypes=[objc.objc_id])
        if not released:
            raise RuntimeError("destroyEndpointWithUUID returned false")
        # Report teardown even if a callback error is about to be re-raised.
        if root.is_dir():
            write("released", b"1")
    return {"ok": True, "released": True}


def main(options):
    objc, pool = setup(options["site"])
    with pool():
        if options["mode"] == "selftest":
            return selftest(objc)
        if options["mode"] == "listen":
            return serve(objc, options)
        raise ValueError("Invalid test mode")


if __name__ == "__main__":
    try:
        result = main(json.loads(os.environ["SCRIPTING_QUERY_PARAMETERS"]))
    except Exception as exc:
        result = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    print("VAP_RESULT=" + json.dumps(result))

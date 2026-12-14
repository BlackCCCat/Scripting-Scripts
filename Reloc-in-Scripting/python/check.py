"""Check the known Objective-C interface only. No native callbacks or message sends here."""
import json
import re
import sys

FRAMEWORK = "/System/Library/PrivateFrameworks/CoreAccessories.framework/CoreAccessories"
ENDPOINT = "createEndpointWithTransportType:andProtocol:andIdentifier:andDataOutHandler:forConnectionWithUUID:publishConnection:"
EXPECTED = {
    "sharedClient": "@@:",
    "createConnectionWithType:andIdentifier:": "@@:i@",
    ENDPOINT: "@@:ii@@?@B",
    "publishConnectionWithUUID:": "B@:@",
    "processIncomingData:forEndpointWithUUID:": "B@:@@",
    "destroyEndpointWithUUID:": "B@:@",
    "destroyConnectionWithUUID:": "B@:@",
}


def inspect_client():
    import ctypes as c
    if sys.platform not in ("ios", "darwin"):
        raise RuntimeError("Requires iOS or iPadOS")
    framework = c.CDLL(FRAMEWORK)
    objc = c.CDLL("/usr/lib/libobjc.A.dylib")
    ptr = c.c_void_p

    def bind(name, result, *args):
        function = getattr(objc, name)
        function.restype = result
        function.argtypes = args
        return function

    cls = bind("objc_getClass", ptr, c.c_char_p)(b"ACCTransportClient")
    if not cls:
        raise RuntimeError("ACCTransportClient classNotFound")
    selector = bind("sel_registerName", ptr, c.c_char_p)
    class_method = bind("class_getClassMethod", ptr, ptr, ptr)
    instance_method = bind("class_getInstanceMethod", ptr, ptr, ptr)
    encoding = bind("method_getTypeEncoding", c.c_char_p, ptr)
    for name, expected in EXPECTED.items():
        lookup = class_method if name == "sharedClient" else instance_method
        method = lookup(cls, selector(name.encode("ascii")))
        if not method:
            raise RuntimeError("selectorNotFound " + name)
        raw = (encoding(method) or b"").decode("ascii", "replace")
        # The numeric offsets vary by architecture. Keep @? distinct from @.
        actual = re.sub(r'[0-9]+|"[^"]*"', "", raw)
        if actual != expected:
            raise RuntimeError(f"unsupportedSignature {name} {raw} (expected {expected})")
    return {"ok": True, "methods": len(EXPECTED), "python": sys.version.split()[0]}


if __name__ == "__main__":
    try:
        result = inspect_client()
    except Exception as exc:
        result = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    print("VAP_RESULT=" + json.dumps(result))

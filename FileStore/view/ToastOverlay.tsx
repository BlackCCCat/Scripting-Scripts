// 自定义 Toast 弹窗 ToastOverlay

import { Device, VStack, HStack, ZStack, Text, Spacer, useRef, EmptyView, useState, useEffect } from "scripting";
import { setToastListener } from "../manager/ToastManager";

export function ToastOverlay() {
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const unsub = setToastListener((msg: string) => {
      if (timerRef.current != null) clearTimeout(timerRef.current);
      const next = { message: msg };
      setToast(next);
      const timer = setTimeout(() => {
        if (timerRef.current !== timer) return;
        timerRef.current = null;
        setToast(current => current === next ? null : current);
      }, 2000);
      timerRef.current = timer;
    });
    return () => {
      if (timerRef.current != null) clearTimeout(timerRef.current);
      unsub();
    };
  }, []);

  if (!toast) return <EmptyView />;
  const supportsGlass = Number.parseInt(Device.systemVersion, 10) >= 26;

  return (
    <ZStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }} allowsHitTesting={false}>
      <VStack frame={{ maxWidth: "infinity", maxHeight: "infinity" }}>
        <HStack
          padding={{ top: 40 }}
          shadow={{
            color: "rgba(0,0,0,0.12)",
            radius: 12,
            x: 0,
            y: 4,
          }}
        >
          <Text padding={15} glassEffect={supportsGlass ? true : undefined}
            background={supportsGlass ? undefined : "regularMaterial"} clipShape={supportsGlass ? undefined : "capsule"}
            font={15} fontWeight="bold" opacity={0.9} multilineTextAlignment="center">
            {toast.message}
          </Text>
        </HStack>
        <Spacer />
      </VStack>
    </ZStack>
  );
}

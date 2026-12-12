import { deviceHub } from "../kit/hub";
import { HStack, ProgressView, Spacer, Text, useEffect, useState, type Color } from "scripting";
import { serial, snapshot, subscribe } from "../kit/python";
import { tx } from "../core/i18n";

export function connectionLocked() {
  return deviceHub.connected || deviceHub.busy || snapshot().busy;
}

export function useSession() {
  const [, redraw] = useState(0);
  const refresh = () => redraw((value) => value + 1);
  useEffect(() => {
    const off = subscribe(refresh);
    const offHub = deviceHub.subscribe(refresh);
    return () => {
      off();
      offHub();
    };
  }, []);
  const state = snapshot();
  return { ...state, busy: state.busy || deviceHub.busy, active: deviceHub.current, refresh };
}
export const run = (action: () => Promise<unknown>) => {
  void serial(action).catch(() => undefined);
};

export function Row({ label, value, color = "secondaryLabel" }: { label: string; value: string; color?: Color }) {
  return (
    <HStack>
      <Text>{label}</Text>
      <Spacer />
      <Text foregroundStyle={color} multilineTextAlignment="trailing">
        {value}
      </Text>
    </HStack>
  );
}
export function Working({ note }: { note: string }) {
  return (
    <HStack spacing={10}>
      <ProgressView />
      <Text foregroundStyle="secondaryLabel">{note || tx("处理中…", "Working…")}</Text>
    </HStack>
  );
}

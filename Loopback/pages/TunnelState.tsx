import { deviceHub, type Session } from "../kit/hub";
import { lockdownPreview } from "../kit/settings";
import { HStack, ProgressView, Spacer, Text, useEffect, useState, type Color } from "scripting";
import { sdkBusy, sdkSetup, subscribeSdk } from "../kit/sdkSetup";
import { serial, snapshot, subscribe } from "../kit/python";
import { tx } from "../core/i18n";

export function connectionLocked() {
  return deviceHub.connected || deviceHub.busy || snapshot().busy || sdkBusy();
}

// The home and pairing pages follow the active session. A pairing request
// from another script always opens RP, regardless of the saved selection.
export function connectionDisplay(active: Session | null, pairingOnly: boolean) {
  const directActive = active?.backend === "python" && active.engine === "lockdown";
  const idle = !pairingOnly && !active;
  const selected = idle && lockdownPreview();
  const route = idle && !selected ? deviceHub.currentRoute() : null;
  const autoDirect = route !== null && route.kind !== "rp";
  return {
    directActive,
    directMode: !pairingOnly && (directActive || selected || autoDirect),
    autoDirect,
    routeError: route?.kind === "error" ? route.message : "",
  };
}

export function useSession() {
  const [, redraw] = useState(0);
  const refresh = () => redraw((value) => value + 1);
  useEffect(() => {
    const off = subscribe(refresh);
    const offSdk = subscribeSdk(refresh);
    const offHub = deviceHub.subscribe(refresh);
    return () => {
      off();
      offSdk();
      offHub();
    };
  }, []);
  const state = snapshot();
  return {
    ...state,
    sdk: sdkSetup(),
    busy: state.busy || deviceHub.busy || sdkBusy(),
    active: deviceHub.current,
    refresh,
  };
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

import { Button, Divider, HStack, Image, Spacer, Text, Toggle, VStack, useEffect, useMemo, useState } from "scripting"
import { batteries, batteryAddress, type Batteries, type Metric } from "../macos/Battery"
import { currentDevice, deviceIcon, listDevices, type AudioDevice } from "../macos/Device"
import { deviceLocks } from "../services/DeviceLocks"

function snapshot() {
  return {output: currentDevice("outp"), input: currentDevice("inpt"),
    inputLock: deviceLocks.input.lock, outputLock: deviceLocks.output.lock,
    outputs: listDevices("outp"), inputs: listDevices("inpt")}
}

function DeviceRow({device, input, active, battery, choose}: {
  device: AudioDevice, input: boolean, active: boolean, battery?: Metric[], choose: () => void
}) {
  const icon = useMemo(() => deviceIcon(device, input), [device.uid, device.id, input])
  return <Button buttonStyle="plain" action={choose}
    accessibilityLabel={device.name + (active ? "，当前" : "") + (battery ? "，" + battery.map(m => m.label).join("，") : "")}>
    <HStack spacing={9} frame={{maxWidth: "infinity", minHeight: !input && batteryAddress(device.uid) ? 34 : 30}} contentShape="rect">
      <Image systemName={icon} font={15} foregroundStyle={active ? "accentColor" : "secondaryLabel"}
        frame={{width: 26}} accessibilityHidden />
      <VStack alignment="leading" spacing={2}>
        <Text font="body" fontWeight={active ? "medium" : "regular"} lineLimit={1} help={device.name}>{device.name}</Text>
        {!!battery && <HStack spacing={10} foregroundStyle="secondaryLabel" font="caption">
          {battery.map(m => <HStack key={m.icon} spacing={3}>
            <Image systemName={m.icon} accessibilityHidden />
            <Text>{m.label}</Text>
          </HStack>)}
        </HStack>}
      </VStack>
      <Spacer minLength={0} />
      {active && <Image systemName="checkmark" foregroundStyle="accentColor" accessibilityHidden />}
    </HStack>
  </Button>
}

export function DevicePanel() {
  const [devices, update] = useState(snapshot)
  const {outputs} = devices
  const [levels, setLevels] = useState<Batteries>(() => batteries(outputs, true))
  const [error, setError] = useState("")
  const [request, setRequest] = useState<{uid: string, mic: boolean} | null>(null)
  useEffect(() => {
    const reload = () => update(snapshot())
    if (deviceLocks.ready) return deviceLocks.subscribe(reload)
    const timer = setInterval(reload, 2000)
    return () => clearInterval(timer)
  }, [])
  useEffect(() => {
    // Clear readings from the previous connection, including reused UIDs.
    setLevels(batteries(outputs, true))
    const bluetooth = outputs.filter(d => batteryAddress(d.uid))
    if (!bluetooth.length) return
    // Bluetooth IPC starts after the rows appear and stops when collapsed.
    let timer: number
    function read(attempt = 0) {
      const values = batteries(outputs)
      setLevels(values)
      const missing = bluetooth.some(d => !values[d.uid])
      const retry = missing && attempt < 2
      timer = setTimeout(() => read(retry ? attempt + 1 : 2), retry ? (attempt ? 3500 : 1500) : 60000)
    }
    timer = setTimeout(read, 200)
    return () => clearTimeout(timer)
  }, [outputs.map(d => d.id + d.uid).join("|")])
  useEffect(() => {
    if (!request) return
    const timer = setTimeout(() => {
      const state = snapshot()
      const match = request.mic ? state.inputs.find(d => d.id === state.input)
        : state.outputs.find(d => d.id === state.output)
      if (match?.uid !== request.uid) setError("切换失败，请重试")
      update(state)
      setRequest(null)
    }, 2500)
    return () => clearTimeout(timer)
  }, [request])
  function group(mic: boolean) {
    const list = mic ? devices.inputs : outputs
    const current = list.find(d => d.id === (mic ? devices.input : devices.output))
    const lock = mic ? devices.inputLock : devices.outputLock
    const controller = mic ? deviceLocks.input : deviceLocks.output
    const label = mic ? "锁定麦克风" : "锁定输出"
    function choose(device: AudioDevice) {
      const ok = controller.choose(device)
      setError(ok ? "" : "切换失败，请重试")
      setRequest(ok ? {uid: device.uid, mic} : null)
      update(snapshot())
    }
    return <>
      <HStack>
        <Text font="subheadline" fontWeight="semibold" foregroundStyle="secondaryLabel">{mic ? "输入" : "输出"}</Text>
        <Spacer />
        <Toggle title={label} value={!!lock} disabled={!lock && (!current || !deviceLocks.ready)} toggleStyle="switch"
          onChanged={on => {
            const ok = on ? current && controller.lockCurrent(current) : controller.lockCurrent()
            setError(ok ? "" : "无法" + label)
            update(snapshot())
          }} />
      </HStack>
      {list.map(d => <DeviceRow key={(mic ? "in:" : "out:") + d.uid} device={d} input={mic} active={d.id === current?.id}
        battery={mic ? undefined : levels[d.uid]} choose={() => choose(d)} />)}
      {lock && lock.uid !== current?.uid && <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>
        {"等待恢复 · " + lock.name}
      </Text>}
    </>
  }
  return <VStack alignment="leading" spacing={7} padding={{vertical: 10}}>
    {group(false)}
    <Divider />
    {group(true)}
    {!!error && <Text font="caption" foregroundStyle="systemOrange">{error}</Text>}
  </VStack>
}

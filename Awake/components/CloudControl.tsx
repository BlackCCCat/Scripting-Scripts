import { Button, Text, VStack, useState } from 'scripting'
import { binding, disableCloud, selectCloud } from '../services/cloud'
export default function CloudControl({saved}:{saved?:()=>void}) {
  const [enabled,set]=useState(!!binding()),[message,note]=useState(''),[busy,work]=useState(false)
  async function toggle(){
    work(true);note('')
    try {
      if(enabled){disableCloud();set(false);return}
      if(await selectCloud()){set(true);saved?.()}
    } catch(e){note(String(e))}finally{work(false)}
  }
  return <VStack spacing={8} padding={8}>
    <Button title={busy?'正在配置…':enabled?'停用 iCloud 控制':'启用 iCloud 控制'} disabled={busy} action={toggle} buttonStyle="bordered"/>
    <Text font="caption" foregroundStyle="secondaryLabel">{message || (Device.isMac?'请选择私有专用库并保持菜单栏运行。':'选择 Mac 上的同一私有库，无需填写 SSH 密码。')+' 同步设备名、电源状态及防休眠进程，请勿共享。'}</Text>
  </VStack>
}

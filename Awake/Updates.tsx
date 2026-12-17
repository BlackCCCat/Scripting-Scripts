import {Button, Markdown, NavigationStack, Script, ScrollView, VStack, useState, useEffect} from 'scripting'
import Panel from './Panel'
const key='awake.changelog.seen'
export default function Updates({compact=false,changed}:{compact?:boolean,changed?:()=>void}){
 const [text,setText]=useState('')
 const [visible,show]=useState(false)
 useEffect(()=>{
   let mounted=true
   FileManager.readAsString(`${Script.directory}/changelog.md`).then(body=>{
     if(mounted && body.trim() && Storage.get<string>(key)!==body){setText(body);show(true)}
   }).catch(console.warn)
   return ()=>{mounted=false}
 },[])
 return <VStack spacing={0} sheet={{isPresented:visible,onChanged:show,content:
   <NavigationStack presentationDragIndicator="visible">
     <ScrollView navigationTitle="更新日志" toolbar={{confirmationAction:<Button title="完成" action={()=>show(false)}/>}}
       frame={Device.isMac?{width:440,height:420}:undefined}
       onAppear={()=>{if(text && !Storage.set(key,text)) console.warn('未能保存更新日志阅读记录')}}>
       <Markdown content={text} theme="github" padding={20}/>
     </ScrollView>
   </NavigationStack>
 }}><Panel compact={compact} changed={changed}/></VStack>
}

const format='novelai-archive-backup/v1'
const decoder=new TextDecoder()
export function createBackup(images,settings){
  const files=images.map(({blob,...entry})=>({entry,size:blob?.size??0}))
  const data=new TextEncoder().encode(JSON.stringify({format,settings,files}))
  const length=new DataView(new ArrayBuffer(4))
  length.setUint32(0,data.length)
  return new Blob([length.buffer,data,...images.flatMap(image=>image.blob?[image.blob]:[])],{type:'application/octet-stream'})
}
export async function readBackup(file){
  const header=new DataView(await file.slice(0,4).arrayBuffer())
  const size=header.getUint32(0)
  if(!size||size>file.size-4||size>64*1024*1024) throw new Error('备份文件无效')
  const {format:version,settings,files}=JSON.parse(decoder.decode(await file.slice(4,4+size).arrayBuffer()))
  if(version!==format||!Array.isArray(files)||!settings||typeof settings!=='object') throw new Error('备份文件格式不受支持')
  let offset=4+size
  const images=files.map(({entry,size})=>{
    if(typeof entry?.id!=='string'||typeof entry.name!=='string'||typeof entry.positive!=='string'||
       typeof entry.negative!=='string'||!Number.isSafeInteger(size)||size<0||offset+size>file.size||
       (!size&&(!Number.isInteger(entry.sample)||entry.sample<0||entry.sample>2))) throw new Error('备份中的图片记录无效')
    const blob=size?file.slice(offset,offset+size,entry.referenceArtist&&['image/png','image/jpeg','image/webp'].includes(entry.imageType)?entry.imageType:'image/png'):undefined
    offset+=size
    return {...entry,blob}
  })
  if(offset!==file.size) throw new Error('备份文件大小不匹配')
  return {settings,images}
}

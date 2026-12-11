const decode = bytes => new TextDecoder().decode(bytes)
async function unpack(bytes, format) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format))
  const reader = stream.getReader()
  const parts = []
  let size = 0
  try {
    for (;;) {
      const {done, value} = await reader.read()
      if (done) break
      size += value.length
      if (size > 4_000_000) throw new Error('元数据过大')
      parts.push(value)
    }
    return decode(await new Blob(parts).arrayBuffer().then(b => new Uint8Array(b)))
  } finally { await reader.cancel() }
}
async function stealth(file) {
  const bitmap = await createImageBitmap(file)
  try {
    if (bitmap.width * bitmap.height > 25_000_000) return {}
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(bitmap,0,0)
    const pixels = ctx.getImageData(0,0,bitmap.width,bitmap.height).data
    const channels = [3]
    let index = 0
    const read = length => {
      if ((index + length * 8) > bitmap.width * bitmap.height * channels.length) throw new Error('隐藏元数据长度无效')
      const bytes = new Uint8Array(length)
      for(let bit = 0; bit < length * 8; bit++, index++){
        const pixel = Math.floor(index / channels.length)
        const x = Math.floor(pixel / bitmap.height), y = pixel % bitmap.height
        bytes[bit >> 3] |= (pixels[(y * bitmap.width + x) * 4 + channels[index % channels.length]] & 1) << (7 - bit % 8)
      }
      return bytes
    }
    for (const mode of ['alpha','rgb']) {
      channels.splice(0,channels.length,...(mode === 'alpha' ? [3] : [0,1,2]))
      index = 0
      if (bitmap.width * bitmap.height * channels.length < 152) continue
      const signature = decode(read(15))
      const prefix = mode === 'alpha' ? 'stealth_png' : 'stealth_rgb'
      if (![prefix + 'comp', prefix + 'info'].includes(signature)) continue
      const bits = new DataView(read(4).buffer).getUint32(0)
      if (bits % 8 || bits > 32_000_000) continue
      const bytes = read(bits / 8)
      return json(signature.endsWith('comp') ? await unpack(bytes,'gzip') : decode(bytes))
    }
    return {}
  } finally { bitmap.close() }
}
function json(value){
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  try { const parsed = JSON.parse(value); return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {} }
  catch { return {} }
}
export async function parsePNG(file) {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const view = new DataView(bytes.buffer)
  if(bytes.length < 33 || view.getUint32(0)!==0x89504e47 || view.getUint32(4)!==0x0d0a1a0a) throw new Error('文件不是有效的 PNG')
  const fields = Object.create(null)
  for(let p=8; p+12<=bytes.length;){
    const n=view.getUint32(p), type=decode(bytes.subarray(p+4,p+8))
    if(p+12+n>bytes.length) throw new Error('PNG 文件不完整')
    if(type==='IEND') break
    if(['tEXt','zTXt','iTXt'].includes(type) && n<4_000_000){
      const b=bytes.subarray(p+8,p+8+n), sep=b.indexOf(0)
      if(sep>0){
        const key=decode(b.subarray(0,sep))
        try {
          if(type==='tEXt') fields[key]=decode(b.subarray(sep+1))
          if(type==='zTXt' && b[sep+1]===0) fields[key]=await unpack(b.subarray(sep+2),'deflate')
          if(type==='iTXt'){
            const language=b.indexOf(0,sep+3), translated=b.indexOf(0,language+1)
            if(language>=0 && translated>=0) fields[key]=b[sep+1] ? await unpack(b.subarray(translated+1),'deflate') : decode(b.subarray(translated+1))
          }
        } catch { /* Continue with intact metadata chunks. */ }
      }
    }
    p+=n+12
  }
  let raw=fields
  if(!fields.Comment && !fields.parameters) {
    try { raw={...fields,...await stealth(file)} } catch { /* The PNG can still be archived. */ }
  }
  const meta={...json(raw),...json(raw.Comment),...json(raw.comment)}
  const caption = meta.v5_prompt?.caption ?? meta.v4_prompt?.caption
  const negativeCaption = meta.v5_negative_prompt?.caption ?? meta.v4_negative_prompt?.caption
  const firstText = (...values) => values.find(x=>typeof x==='string' && x.trim()) || ''
  let positive = firstText(caption?.base_caption,meta.prompt,meta.Description,meta.description)
  let negative = firstText(negativeCaption?.base_caption,meta.uc,meta.negative_prompt,meta.negative)
  const characters = [caption,negativeCaption].map(c => Array.isArray(c?.char_captions) ? c.char_captions.map(x=>x?.char_caption).filter(x=>typeof x==='string' && x.trim()) : [])
  if (!positive && typeof raw.parameters === 'string') {
    const [prompt,uc] = raw.parameters.split(/\nNegative prompt:\s*/i)
    positive=prompt.split(/\nSteps:/i)[0]
    negative ||= uc?.split(/\nSteps:/i)[0] || ''
  }
  const params={model:meta.model || meta.Source,seed:meta.seed,steps:meta.steps,sampler:meta.sampler,scale:meta.scale,width:meta.width || view.getUint32(16),height:meta.height || view.getUint32(20)}
  return {positive,negative,characters,params,raw}
}
export const tagKey = tag => tag.trim().toLowerCase()
export function splitTags(prompt) {
  const seen=new Set()
  return prompt
    .replace(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)\s*::|::/g,'')
    .replace(/\(([^()]*)\s*:[+-]?(?:\d+(?:\.\d+)?|\.\d+)\)/g,'$1')
    .replace(/[{}\[\]]/g,'')
    .split(/[,，\r\n]+/)
    .map(t=>t.trim().replace(/^\(+|\)+$/g,'').trim())
    .filter(t=>t && !seen.has(tagKey(t)) && seen.add(tagKey(t)))
}

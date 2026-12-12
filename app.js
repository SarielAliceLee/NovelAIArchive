import {parsePNG, splitTags, tagKey} from './parser.js'
import {presetStyles} from './styles.js'
import {createBackup, readBackup} from './backup.js'
const $ = s => document.querySelector(s)
const labels={library:'图片库',tags:'标签库',artists:'画师串',styles:'风格标签管理',quality:'质量词规则',blocked:'画师词屏蔽',backup:'备份与恢复'}
const categories={'':'未分类',subject:'主体',scene:'场景',style:'风格',artist:'画师',other:'其他'}
const samples=[
  {name:'霜夜来信',style:'冷调幻想',positive:'silver hair, snow, portrait, 1.2::artist: winterglass::, masterpiece',negative:'lowres, blurry',params:{model:'NovelAI Diffusion V4',seed:402612,steps:28}},
  {name:'林间旧径',style:'森系氛围',positive:'misty forest, stone gate, overgrown, artist: fernlight',negative:'lowres, blurry',params:{model:'NovelAI Diffusion V4',seed:114681,steps:28}},
  {name:'霓虹雨季',style:'赛博霓虹',positive:'neon lights, rainy street, night, artist: orchidline',negative:'lowres, blurry',params:{model:'NovelAI Diffusion V4',seed:922104,steps:28}}
].map((x,i)=>({...x,id:'sample-'+i,sample:i,created:3-i,characters:[[],[]],raw:{}}))
let items=[], state={quality:[],categories:{},chain:[],saved:[],hiddenSamples:[],blockedArtists:[],artistStyles:{},styleOrder:[],hiddenPresetStyles:[]}, view='library', selected, tagQuery='', tagCategory='', showQuality=false
const urls=new Map()
const promptLabels={positive:'正面提示词',negative:'负面提示词'}
let tagSide='positive', tagStyle='', inspectedArtist=null, selecting=false, deleting=false, visibleIds=[], detailSaving=false
const selection=new Set()
const artistStyleFilters=new Map()
let artistStyleMatch='any', blockedArtistQuery='', quickArtistStyle=''
state.promptCategories={positive:{},negative:{}}
state.chainWeights={}
const esc = s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]))
const db = new Promise((resolve,reject)=>{
  const req=indexedDB.open('novelai-archive',1)
  req.onupgradeneeded=()=>{req.result.createObjectStore('images',{keyPath:'id'});req.result.createObjectStore('settings')}
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(req.error)
})
async function storage(store,method,args=[],mode='readonly'){
  const conn=await db
  return new Promise((resolve,reject)=>{
    const tx=conn.transaction(store,mode), req=tx.objectStore(store)[method](...args)
    tx.oncomplete=()=>resolve(req.result)
    tx.onabort=()=>reject(tx.error)
    tx.onerror=()=>reject(tx.error)
  })
}
let noticeTimer
function toast(message){
  $('#toast').textContent=message
  clearTimeout(noticeTimer)
  noticeTimer=setTimeout(()=>{$('#toast').textContent=''},4300)
}
async function saveState(){
  try {await storage('settings','put',[state,'main'],'readwrite');return true}
  catch {toast('设置保存失败，请检查浏览器存储');return false}
}
function all(){return [...items.filter(e=>!e.referenceArtist),...samples.filter(e=>!state.hiddenSamples.includes(e.id)&&!items.some(x=>x.id===e.id))]}
function prompts(e){return [splitTags([e.positive,...(e.characters?.[0]||[])].join(',')),splitTags([e.negative,...(e.characters?.[1]||[])].join(','))]}
function isQuality(t){return state.quality.some(q=>tagKey(q)===tagKey(t))}
function visible(tags){return tags.filter(t=>!isQuality(t))}
function category(t, side){
  const key=tagKey(t), assignments=state.promptCategories[side]
  if(Object.hasOwn(assignments,key)) return assignments[key]
  if(Object.hasOwn(state.categories,key)) return state.categories[key]
  return /^artist\s*:/i.test(t) ? 'artist' : ''
}
function stylesOf(entry){
  return entry.styles??(entry.style?[entry.style]:[])
}
function imageStyles(){
  return [...new Set(all().flatMap(stylesOf))].sort()
}
function styleOptions(styles){
  return styles.map(style=>'<option value="'+esc(style)+'">'+esc(style)+'</option>').join('')
}
function availableStyles(){
  const existing=new Set([...presetStyles.filter(style=>!state.hiddenPresetStyles.includes(style)),...imageStyles(),
    ...Object.values(state.artistStyles).flat(),...(state.customStyles||[])])
  return [...state.styleOrder.filter(style=>existing.delete(style)),...existing]
}
function canonicalStyle(value){
  const trimmed=value.trim()
  return availableStyles().find(style=>tagKey(style)===tagKey(trimmed))??trimmed
}
async function rememberStyle(style){
  if(!style||(presetStyles.includes(style)&&!state.hiddenPresetStyles.includes(style))||(state.customStyles||[]).includes(style)) return true
  state.customStyles=[...(state.customStyles||[]),style]
  if(await saveState()) return true
  state.customStyles=state.customStyles.filter(value=>value!==style)
  return false
}
function imageUrl(e){
  if(!urls.has(e.id)) urls.set(e.id,URL.createObjectURL(e.blob))
  return urls.get(e.id)
}
function cover(e){
  if(e.sample!=null) return '<div class="cover sample sample-'+e.sample+'" role="img" aria-label="'+esc(e.name)+'"></div>'
  return '<img class="cover" src="'+imageUrl(e)+'" alt="'+esc(e.name)+'" loading="lazy">'
}
function renderLibrary(){
  const style=$('#style-filter').value
  const styles=availableStyles()
  $('#style-filter').innerHTML='<option value="">全部风格</option>'+styleOptions(styles)
  if(styles.includes(style)) $('#style-filter').value=style
  const query=tagKey($('#search').value)
  const list=all().filter(e=>(!$('#style-filter').value||stylesOf(e).includes($('#style-filter').value))&&tagKey([e.name,...stylesOf(e),...visible(prompts(e).flat()),...prompts(e).flatMap((tags,i)=>visible(tags).map(t=>categories[category(t,i?'negative':'positive')]))].join(' ')).includes(query))
  list.sort((a,b)=>$('#sort').value==='old'?a.created-b.created:b.created-a.created)
  $('#count').textContent=list.length+' 张'
  visibleIds=list.map(e=>e.id)
  renderSelection()
  $('#grid').innerHTML=list.map(e=>{
    const [pos,neg]=prompts(e).map(visible)
    const checked=selection.has(e.id)
    const checkbox=selecting?'<label class="pick-image" title="选择图片"><input type="checkbox" data-select-image="'+esc(e.id)+'" aria-label="选择 '+esc(e.name)+'" '+(checked?'checked':'')+'></label>':''
    const styleBadges=(stylesOf(e).length?stylesOf(e):[e.sample!=null?'示例':'未分类']).map(style=>'<span class="badge">'+esc(style)+'</span>').join('')
    return '<div class="card-slot '+(selecting&&checked?'picked':'')+'">'+checkbox+'<button class="card" data-image="'+esc(e.id)+'">'+cover(e)+'<div class="card-body"><div class="card-title"><strong>'+esc(e.name)+'</strong></div><div class="row tag-styles">'+styleBadges+'</div><div class="tags">'+pos.slice(0,3).map(t=>'<span class="tag">'+esc(t)+'</span>').join('')+'</div><div class="card-foot">'+(e.sample!=null?'示例 · ':'')+pos.length+' 个正面标签　·　'+neg.length+' 个负面标签</div></div></button></div>'
  }).join('')||'<div class="empty">没有符合条件的图片</div>'
}
function renderSelection(){
  $('#select-mode').textContent=selecting?'退出批量管理':'批量管理'
  $('#select-mode').setAttribute('aria-pressed',selecting)
  $('#selection-tools').hidden=!selecting
  $('#selection-count').textContent='已选 '+selection.size+' 张'
  $('#select-visible').disabled=deleting||!visibleIds.some(id=>!selection.has(id))
  $('#clear-selection').disabled=$('#delete-selection').disabled=deleting||!selection.size
}
const title=(name,description)=>'<div class="intro"><h1>'+esc(name)+'</h1><p>'+esc(description)+'</p></div>'
function catalog(side, entries=all()){
  const result=new Map()
  for(const e of entries){
    for(const t of prompts(e)[side==='negative'?1:0]){
      const key=tagKey(t), entry=result.get(key)||{tag:t,count:0,styles:new Set()}
      entry.count++
      for(const label of stylesOf(e)) entry.styles.add(label)
      result.set(key,entry)
    }
  }
  return [...result.values()].sort((a,b)=>b.count-a.count||a.tag.localeCompare(b.tag))
}
function choices(t, side){
  return Object.entries(categories).map(([key,label])=>'<option value="'+key+'" '+(category(t,side)===key?'selected':'')+'>'+label+'</option>').join('')
}
function renderTags(){
  $('#tags').innerHTML=title('标签库','按图片风格筛选正面或负面提示词。')+'<div class="panel stack"><div class="row" aria-label="提示词类型">'+Object.entries(promptLabels).map(([side,label])=>'<button class="secondary direction" data-side="'+side+'" aria-pressed="'+(tagSide===side)+'">'+label+'</button>').join('')+'</div><div class="row"><input id="tag-query" aria-label="搜索标签" placeholder="搜索标签…" value="'+esc(tagQuery)+'"><select id="tag-category" aria-label="按分类筛选"><option value="">全部分类</option>'+Object.entries(categories).map(([key,label])=>'<option value="'+(key||'none')+'">'+label+'</option>').join('')+'</select><select id="tag-style" aria-label="标签风格筛选"><option value="">全部风格</option>'+styleOptions(availableStyles())+'</select></div><div id="tag-list"></div></div>'
  $('#tag-category').value=tagCategory
  if(!availableStyles().includes(tagStyle)) tagStyle=''
  $('#tag-style').value=tagStyle
  renderTagList()
}
function isBlockedArtist(tag){
  return state.blockedArtists.some(value=>tagKey(value)===tagKey(tag))
}
function artistTagActions(tag){
  if(tagSide!=='positive'||category(tag,tagSide)!=='artist') return ''
  if(isBlockedArtist(tag)) return '<span class="muted">已屏蔽</span>'
  return '<button class="secondary" data-add="'+esc(tag)+'" '+(hasChainTag(tag)?'disabled':'')+'>'+
    (hasChainTag(tag)?'已在当前组合':'加入当前组合')+'</button>'
}
function renderTagList(){
  $('#tag-list').innerHTML=catalog(tagSide,all().filter(e=>!tagStyle||stylesOf(e).includes(tagStyle))).filter(({tag})=>!isQuality(tag)&&tagKey(tag).includes(tagKey(tagQuery))&&(!tagCategory||(category(tag,tagSide)||'none')===tagCategory)).map(({tag,count,styles})=>'<div class="rule"><div><span>'+esc(tag)+' <small class="muted">· '+count+' 张</small></span>'+(styles.size?'<div class="row tag-styles">'+[...styles].map(style=>'<span class="badge">'+esc(style)+'</span>').join('')+'</div>':'')+'</div><div class="row"><select aria-label="标签分类" data-category="'+esc(tag)+'">'+choices(tag,tagSide)+'</select>'+artistTagActions(tag)+'<button class="secondary" data-quality="'+esc(tag)+'">设为质量词</button></div></div>').join('')||'<p class="muted">没有符合条件的标签</p>'
}
let editingStyle=null, savingStyleChange=false
function renderStyles(){
  const styles=availableStyles()
  const counts=new Map()
  for(const entry of all()){
    for(const style of new Set(stylesOf(entry))) counts.set(style,(counts.get(style)||0)+1)
  }
  const rows=styles.map((style,index)=>{
    const controls='<div class="row style-management-actions"><button class="secondary" data-shift-style="'+esc(style)+'" data-step="-1" aria-label="上移 '+esc(style)+'" '+(index===0?'disabled':'')+'>↑</button><button class="secondary" data-shift-style="'+esc(style)+'" data-step="1" aria-label="下移 '+esc(style)+'" '+(index===styles.length-1?'disabled':'')+'>↓</button><button class="secondary" data-edit-style="'+esc(style)+'">改名</button><button class="danger" data-delete-style="'+esc(style)+'">删除</button></div>'
    return '<div class="rule style-management-row"><div><strong>'+esc(style)+'</strong> <span class="muted">'+(counts.get(style)||0)+' 张图片</span></div>'+controls+
      (editingStyle===style?'<form id="rename-style-form" class="row style-rename"><input name="newStyle" required maxlength="60" value="'+esc(style)+'" aria-label="新的风格名称"><button class="primary">保存名称</button><button type="button" class="secondary" data-cancel-style-edit>取消</button></form>':'')+'</div>'
  }).join('')
  $('#styles').innerHTML=title('风格标签管理','改名、删除或调整标签顺序。排序会用于导入时的标签选项和各页的风格筛选。')+
    '<div class="panel">'+(rows||'<p class="muted">还没有风格标签。你可以在导入图片时新增。</p>')+'</div>'
}
async function saveStyleChanges(next,changes=[]){
  if(savingStyleChange) return false
  savingStyleChange=true
  try{
    const conn=await db
    await new Promise((resolve,reject)=>{
      const tx=conn.transaction(['images','settings'],'readwrite')
      for(const entry of changes) tx.objectStore('images').put(entry)
      tx.objectStore('settings').put(next,'main')
      tx.oncomplete=resolve
      tx.onabort=()=>reject(tx.error)
    })
    const changed=new Map(changes.map(entry=>[entry.id,entry]))
    items=[...items.map(entry=>{
      const updated=changed.get(entry.id)
      changed.delete(entry.id)
      return updated??entry
    }),...changed.values()]
    state=next
    return true
  }catch{toast('风格标签保存失败，请重试');return false}
  finally{savingStyleChange=false}
}
async function shiftStyle(style,step){
  const order=availableStyles(), index=order.indexOf(style), next=index+step
  if(index<0||next<0||next>=order.length) return
  order.splice(index,1)
  order.splice(next,0,style)
  if(!await saveStyleChanges({...state,styleOrder:order})) return
  render()
  const control=[...document.querySelectorAll('[data-shift-style]')].find(button=>button.dataset.shiftStyle===style&&Number(button.dataset.step)===step)
  if(control&&!control.disabled) control.focus({preventScroll:true})
  else [...document.querySelectorAll('[data-edit-style]')].find(button=>button.dataset.editStyle===style)?.focus({preventScroll:true})
}
async function changeStyle(style,replacement){
  const order=availableStyles()
  if(!order.includes(style)||style===replacement) return
  if(replacement&&order.some(name=>name!==style&&tagKey(name)===tagKey(replacement))){toast('已存在同名风格标签');return}
  const replace=values=>[...new Set(values.flatMap(value=>value===style?(replacement?[replacement]:[]):[value]))]
  const affected=all().filter(entry=>stylesOf(entry).includes(style))
  const artistStyles=Object.fromEntries(Object.entries(state.artistStyles).map(([key,values])=>[key,replace(values)]))
  const artistCount=Object.values(state.artistStyles).filter(values=>values.includes(style)).length
  if(!replacement&&!confirm('删除风格「'+style+'」？将从 '+affected.length+' 张图片和 '+artistCount+' 个画师的风格中移除。')) return
  const changed=affected.map(entry=>({...entry,styles:replace(stylesOf(entry))}))
  const customStyles=replace(state.customStyles||[])
  if(replacement&&!customStyles.includes(replacement)) customStyles.push(replacement)
  const hiddenPresetStyles=presetStyles.includes(style)?[...new Set([...state.hiddenPresetStyles,style])]:state.hiddenPresetStyles
  const next={...state,artistStyles,customStyles,hiddenPresetStyles,styleOrder:replace(order)}
  if(!await saveStyleChanges(next,changed)) return
  const filter=$('#style-filter')
  if(filter.value===style){
    if(replacement&&!Array.from(filter.options).some(option=>option.value===replacement)) filter.add(new Option(replacement,replacement))
    filter.value=replacement
  }
  if(tagStyle===style) tagStyle=replacement
  const artistFilter=artistStyleFilters.get(style)
  artistStyleFilters.delete(style)
  if(artistFilter&&replacement) artistStyleFilters.set(replacement,artistFilter)
  editingStyle=null
  render()
  toast(replacement?'已更新风格名称':'已删除风格标签')
}
function renderQuality(){
  $('#quality').innerHTML=title('质量词规则','被标记的质量词将从标签视图中自动隐藏，原始提示词仍可查看。')+'<div class="panel stack"><form class="row" id="quality-form"><input name="tag" required placeholder="输入质量词，例如 masterpiece" aria-label="质量词"><button class="primary">添加规则</button></form><div>'+state.quality.map(t=>'<div class="rule"><span>'+esc(t)+'</span><button class="secondary" data-restore="'+esc(t)+'">取消屏蔽</button></div>').join('')+(state.quality.length?'':'<p class="muted">还没有规则。导入图片后，也可以从提取出的标签里选择质量词。</p>')+'</div></div>'
}
function artistCatalog(){
  return catalog('positive').map(({tag})=>tag).filter(tag=>category(tag,'positive')==='artist')
}
function renderBlockedArtists(){
  const available=artistCatalog().filter(tag=>!isBlockedArtist(tag))
  $('#blocked').innerHTML=title('画师词屏蔽','集中管理屏蔽规则。屏蔽的词不会出现在可选画师中，复制或载入组合时也会跳过。')+
    '<div class="panel stack"><form class="row" id="block-artist-form"><input name="tag" list="artist-block-options" required placeholder="输入或选择一个画师词" aria-label="要屏蔽的画师词"><datalist id="artist-block-options">'+styleOptions(available)+'</datalist><button class="primary">添加屏蔽</button></form>'+
    '<div class="row"><strong>已屏蔽</strong><span id="blocked-artist-count" class="muted" aria-live="polite"></span><input id="blocked-artist-query" type="search" placeholder="搜索已屏蔽画师词…" aria-label="搜索已屏蔽画师词" value="'+esc(blockedArtistQuery)+'"></div><div id="blocked-artist-results"></div></div>'
  renderBlockedArtistList()
}
function renderBlockedArtistList(){
  const query=tagKey(blockedArtistQuery)
  const entries=state.blockedArtists.filter(tag=>tagKey(tag).includes(query)).sort((a,b)=>a.localeCompare(b))
  $('#blocked-artist-count').textContent=entries.length+' / '+state.blockedArtists.length+' 个'
  $('#blocked-artist-results').innerHTML=entries.map(tag=>'<div class="rule"><span>'+esc(tag)+'</span><button class="secondary" data-unblock-artist="'+esc(tag)+'" aria-label="恢复 '+esc(tag)+'">恢复</button></div>').join('')+
    (entries.length?'':'<p class="muted">'+(state.blockedArtists.length?'没有匹配的已屏蔽画师词。':'还没有屏蔽画师词。')+'</p>')
}
let restoringBackup=false
function renderBackup(){
  $('#backup').innerHTML=title('备份与恢复','把图片原件、提示词、风格、画师参考图、屏蔽规则和画师串一起保存。更换网址或浏览器时，用同一个文件恢复。')+
    '<div class="panel stack"><p>当前图片库已保存 '+items.filter(item=>!item.referenceArtist).length+' 条记录。</p><div class="row"><button class="primary" id="backup-download">导出图库备份</button><button class="secondary" id="backup-pick" '+(restoringBackup?'disabled':'')+'>导入备份</button><input type="file" id="backup-file" accept=".naiarchive" hidden></div></div>'
}
function downloadArchive(){
  const url=URL.createObjectURL(createBackup(items,state))
  const link=document.createElement('a')
  link.href=url
  link.download='novelai-archive-'+new Date().toISOString().slice(0,10)+'.naiarchive'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1500)
}
async function restoreArchive(file){
  if(restoringBackup||!file) return
  restoringBackup=true
  renderBackup()
  try{
    const {images,settings}=await readBackup(file)
    const list=(value)=>Array.isArray(value)?value:[]
    const unite=(left,right)=>[...new Set([...list(left),...list(right)])]
    const saved=[...new Map([...list(settings.saved),...state.saved].map(combo=>[JSON.stringify(combo),combo])).values()]
    const localDb=await db
    const urlIds=new Set(items.map(item=>item.id))
    const referenceCounts=new Map()
    for(const image of items) if(image.referenceArtist) referenceCounts.set(image.referenceArtist,(referenceCounts.get(image.referenceArtist)||0)+1)
    const additions=images.filter(image=>{
      if(urlIds.has(image.id)) return false
      if(image.referenceArtist){
        const count=referenceCounts.get(image.referenceArtist)||0
        if(count>=6) return false
        referenceCounts.set(image.referenceArtist,count+1)
      }
      urlIds.add(image.id)
      return true
    })
    const merged={...state,saved,artistStyles:{...settings.artistStyles,...state.artistStyles},categories:{...settings.categories,...state.categories},promptCategories:{
      positive:{...settings.promptCategories?.positive,...state.promptCategories.positive},
      negative:{...settings.promptCategories?.negative,...state.promptCategories.negative}
    }}
    for(const key of ['quality','hiddenSamples','blockedArtists','customStyles','hiddenPresetStyles','styleOrder']) merged[key]=unite(state[key],settings[key])
    if(!state.chain.length){
      merged.chain=list(settings.chain)
      merged.chainWeights={...settings.chainWeights}
    }
    const blockedKeys=new Set(merged.blockedArtists.map(tagKey))
    merged.chain=merged.chain.filter(tag=>!blockedKeys.has(tagKey(tag)))
    merged.chainWeights=Object.fromEntries(Object.entries(merged.chainWeights).filter(([key])=>!blockedKeys.has(key)))
    await new Promise((resolve,reject)=>{
      const tx=localDb.transaction(['images','settings'],'readwrite')
      for(const image of additions) tx.objectStore('images').put(image)
      tx.objectStore('settings').put(merged,'main')
      tx.oncomplete=resolve
      tx.onabort=()=>reject(tx.error)
    })
    items=[...items,...additions]
    state=merged
    toast('备份已恢复，新增 '+additions.length+' 条图片记录')
  }catch(error){toast('无法恢复备份：'+error.message)}
  finally{restoringBackup=false;if(view==='backup') renderBackup()}
}
function formatChain(tags, weights={}){
  return tags.map(tag=>{
    const weight=weights[tagKey(tag)]
    return typeof weight==='number'?weight.toFixed(2)+'::'+tag+' ::':tag
  }).join(', ')
}
function hasChainTag(tag){
  return state.chain.some(value=>tagKey(value)===tagKey(tag))
}
function associationCount(matches,total){
  return matches.length+(matches.length===total.length?' 张':' / '+total.length+' 张')
}
function renderArtistFilters(){
  const rows=availableStyles().map(style=>{
    const value=artistStyleFilters.get(style)||'none'
    const [icon,label,next]={none:['＋','未选','正选'],include:['✓','正选','反选'],exclude:['−','反选','取消选择']}[value]
    return '<button type="button" class="artist-style-chip" data-artist-style="'+esc(style)+'" data-condition="'+value+'" aria-label="'+esc(style)+'，'+label+'，点击'+next+'" title="'+label+' · 点击'+next+'"><span class="style-chip-icon" aria-hidden="true">'+icon+'</span><span>'+esc(style)+'</span></button>'
  }).join('')
  const includeCount=[...artistStyleFilters.values()].filter(value=>value==='include').length
  const excludeCount=artistStyleFilters.size-includeCount
  return '<div class="panel stack artist-filters"><div class="row artist-filter-toolbar"><strong>图片风格</strong><span class="muted">正选 '+includeCount+' · 反选 '+excludeCount+'</span><button type="button" class="secondary" data-clear-artist-styles '+(!artistStyleFilters.size?'disabled':'')+'>清空筛选</button></div>'+
    '<div class="artist-style-chips" role="group" aria-label="风格筛选">'+rows+'</div><label class="row artist-filter">正选匹配<select id="artist-match"><option value="any" '+(artistStyleMatch==='any'?'selected':'')+'>包含任一项</option><option value="all" '+(artistStyleMatch==='all'?'selected':'')+'>包含全部</option></select></label><p class="muted">点击标签循环切换：正选 → 反选 → 未选。</p></div>'
}
function findArtistImages(indexed,tags){
  const keys=tags.map(tagKey)
  return keys.length?indexed.filter(({positive})=>keys.every(key=>positive.has(key))).map(({entry})=>entry):[]
}
function artistImageIndex(){
  return all().map(entry=>({entry,positive:new Set(prompts(entry)[0].map(tagKey))}))
}
function artistStyleMatcher(){
  const include=[], exclude=[]
  for(const [style,condition] of artistStyleFilters) (condition==='include'?include:exclude).push(style)
  return labels=>{
    if(exclude.some(style=>labels.includes(style))) return false
    if(!include.length) return true
    const matches=style=>labels.includes(style)
    return artistStyleMatch==='all'?include.every(matches):include.some(matches)
  }
}
function referenceImages(tags){
  const keys=new Set(tags.map(tagKey))
  return items.filter(image=>keys.has(image.referenceArtist)).sort((a,b)=>a.created-b.created)
}
function artistStyleOverrides(tag){
  const key=tagKey(tag)
  return Object.hasOwn(state.artistStyles,key)?state.artistStyles[key]:undefined
}
function renderArtistGallery(indexed=artistImageIndex()){
  const {combo,tag,draft}=inspectedArtist
  const tags=draft?state.chain:combo?.tags??[tag]
  const total=findArtistImages(indexed,tags)
  const custom=tag?artistStyleOverrides(tag):undefined
  const matches=artistStyleMatcher()
  const associated=(custom||draft?total:total.filter(entry=>matches(stylesOf(entry)))).sort((a,b)=>b.created-a.created)
  const refs=referenceImages(tags)
  const dialog=$('#artist-gallery')
  const form=$('#artist-style-form')
  const previousScroll=dialog.querySelector('.artist-gallery-body')?.scrollTop||0
  const suggested=[...new Set(total.flatMap(stylesOf))]
  const styleEditor=tag?'<form class="stack artist-style-editor" id="artist-style-form">'+styleControl(form?readStyles(form):custom??suggested,'画师风格（可多选）')+
    '<div class="row"><span class="muted">'+(custom?'正在使用手动风格':'正在沿用关联图片的风格')+'</span><button class="secondary" type="submit">保存画师风格</button>'+
    (custom?'<button class="secondary" type="button" data-reset-artist-style>恢复图片风格</button>':'')+'</div></form>':''
  const referenceUpload=tag?'<div class="row"><input id="artist-reference-files" type="file" accept="image/png,image/jpeg,image/webp" multiple hidden><button class="secondary" type="button" data-pick-artist-references '+(refs.length>=6||workingArtistReferences?'disabled':'')+'>添加参考图</button><span class="muted">'+refs.length+' / 6</span></div>':''
  const referenceCards=refs.map(e=>'<div class="artist-reference-card"><a class="card" href="'+esc(imageUrl(e))+'" target="_blank" rel="noopener">'+cover(e)+'<span class="artist-image-name">'+esc(e.referenceName)+'</span></a>'+
    (tag?'<button class="secondary" type="button" data-remove-artist-reference="'+esc(e.id)+'">移除参考图</button>':'')+'</div>').join('')
  const galleryCards=associated.map(e=>'<button class="card" data-image="'+esc(e.id)+'">'+cover(e)+'<span class="artist-image-name">'+esc(e.name)+'</span></button>').join('')
  dialog.innerHTML='<header><div class="artist-gallery-title"><h2 id="association-heading">'+esc(draft?'当前组合':combo?.name??tag)+'</h2><span class="muted">'+associationCount(associated,total)+'</span></div><button class="secondary" type="button" data-close-artist-gallery autofocus>关闭预览</button></header><div class="artist-gallery-body stack">'+styleEditor+
    ((tag||refs.length)?'<section class="stack artist-gallery-group"><div class="row"><h3>画师参考图</h3>'+referenceUpload+'</div>'+(refs.length?'<div class="artist-gallery">'+referenceCards+'</div>':'<p class="muted">还没有参考图。</p>')+'</section>':'')+
    '<section class="stack artist-gallery-group"><h3>图库关联图片</h3>'+(associated.length?'<div class="artist-gallery">'+galleryCards+'</div>':'<p class="muted">当前筛选范围内没有关联图片。</p>')+'</section></div>'
  dialog.querySelector('.artist-gallery-body').scrollTop=previousScroll
}
function eligibleArtistWords(entries,styleMatches){
  const filtered=catalog('positive',entries.filter(entry=>styleMatches(stylesOf(entry))))
  const counts=new Map(filtered.map(entry=>[tagKey(entry.tag),entry.count]))
  return catalog('positive',entries).flatMap(({tag,count,styles})=>{
    if(category(tag,'positive')!=='artist'||isQuality(tag)||isBlockedArtist(tag)) return []
    const custom=artistStyleOverrides(tag)
    const visibleCount=custom?(styleMatches(custom)?count:0):counts.get(tagKey(tag))
    return visibleCount?[{tag,visibleCount,custom,effective:custom??[...styles]}]:[]
  })
}
function randomArtistChain(words){
  const pool=words.map(({tag})=>tag)
  const size=3+Math.floor(Math.random()*(Math.min(7,pool.length)-2))
  for(let i=0;i<size;i++){
    const j=i+Math.floor(Math.random()*(pool.length-i))
    const current=pool[i]
    pool[i]=pool[j]
    pool[j]=current
  }
  return pool.slice(0,size)
}
function renderArtists(){
  const draftName=$('#chain-form [name=name]')?.value || ''
  const chainButtons='<button type="button" class="secondary" data-random-weights '+(!state.chain.length?'disabled':'')+'>随机权重 · V5</button><button type="button" class="secondary" data-reset-weights '+(!Object.keys(state.chainWeights).length?'disabled':'')+'>清除权重</button>'
  const indexed=artistImageIndex()
  const styleMatches=artistStyleMatcher()
  const words=eligibleArtistWords(indexed.map(({entry})=>entry),styleMatches)
  const randomButton='<button class="secondary" type="button" data-random-chain '+(words.length<3?'disabled':'')+'>随机组串</button>'+
    (words.length<3?'<span class="muted">至少需要 3 个可用画师词。</span>':'')
  const options=availableStyles()
  if(!options.includes(quickArtistStyle)) quickArtistStyle=''
  const quickSelector='<label class="row artist-quick-picker">快捷打标签<select id="artist-quick-style"><option value="">选择风格</option>'+styleOptions(options)+'</select></label>'
  const artistRows=words.map(({tag,visibleCount,custom,effective})=>{
    const assigned=effective.includes(quickArtistStyle)
    const quickAction=quickArtistStyle?'<button class="artist-quick-toggle" type="button" data-quick-artist-style="'+esc(tag)+'" aria-label="'+(assigned?'取消':'添加')+' '+esc(quickArtistStyle)+' · '+esc(tag)+'"><span aria-hidden="true">'+(assigned?'−':'+')+'</span> '+(assigned?'取消':'添加')+' '+esc(quickArtistStyle)+'</button>':''

    const styles=custom?.length?'<span class="muted artist-manual-styles" title="'+esc(custom.join('、'))+'">'+esc(custom.join(' · '))+'</span>':''
    return '<div class="artist-word"><button class="artist-word-name" data-inspect-tag="'+esc(tag)+'" title="'+esc(tag)+'"><span>'+esc(tag)+'</span><small>'+visibleCount+' 张</small>'+styles+'</button><button class="artist-word-copy" type="button" data-copy-artist="'+esc(tag)+'" aria-label="复制 '+esc(tag)+'" title="复制画师词"><span class="copy-glyph" aria-hidden="true"></span></button><button class="artist-word-toggle" data-chain="'+esc(tag)+'" aria-label="'+(hasChainTag(tag)?'从当前组合移除':'加入当前组合')+'" title="'+(hasChainTag(tag)?'从当前组合移除':'加入当前组合')+'">'+(hasChainTag(tag)?'−':'+')+'</button>'+quickAction+'</div>'
  }).join('')
  const savedRows=state.saved.map((combo,i)=>{
    const total=findArtistImages(indexed,combo.tags), matches=total.filter(entry=>styleMatches(stylesOf(entry)))
    if(artistStyleFilters.size&&!matches.length) return ''
    const styles=[...new Set(matches.flatMap(stylesOf))]
    const availableTags=combo.tags.filter(tag=>!isBlockedArtist(tag))
    const hasBlocked=availableTags.length!==combo.tags.length
    const disabled=availableTags.length?'':' disabled'
    return '<div class="rule"><div><button class="association-link" data-inspect-combo="'+i+'">'+esc(combo.name)+' <span class="muted">· '+associationCount(matches,total)+'</span></button><p>'+esc(formatChain(combo.tags,combo.weights))+'</p>'+(hasBlocked?'<p class="muted">含 '+(combo.tags.length-availableTags.length)+' 个已屏蔽词，复制和载入时跳过。</p>':'')+
      (styles.length?'<div class="row tag-styles">'+styles.map(style=>'<span class="badge">'+esc(style)+'</span>').join('')+'</div>':'')+
      '</div><div class="row"><button class="secondary" data-use="'+i+'"'+disabled+'>'+(hasBlocked?'载入可用词':'载入编辑')+'</button><button class="secondary" data-copy="'+i+'"'+disabled+'>'+(hasBlocked?'复制可用词':'复制')+'</button><button class="secondary" data-remove-combo="'+i+'">删除</button></div></div>'
  }).join('')
  const draftRows=state.chain.map((tag,i)=>'<div class="rule"><span>'+esc(tag)+'</span><div class="row"><button class="secondary" data-move="'+i+'" data-step="-1" aria-label="上移" '+(!i?'disabled':'')+'>↑</button><button class="secondary" data-move="'+i+'" data-step="1" aria-label="下移" '+(i===state.chain.length-1?'disabled':'')+'>↓</button><button class="secondary" data-chain="'+esc(tag)+'">移除</button></div></div>').join('')
  const composer='<section class="panel stack artist-composer" id="artist-composer"><div class="row artist-composer-heading"><h2>当前组合</h2><span class="badge">'+state.chain.length+' 个画师词</span></div>'+
    '<div class="row">'+randomButton+'</div><div class="artist-draft-rows">'+(draftRows||'<p class="muted">点画师词旁的 ＋ 加入组合。</p>')+'</div>'+
    '<textarea readonly aria-label="当前画师串" rows="3">'+esc(formatChain(state.chain,state.chainWeights))+'</textarea>'+
    '<button class="secondary" type="button" data-inspect-draft '+(!state.chain.length?'disabled':'')+'>查看组合预览</button>'+
    '<form class="stack" id="chain-form"><div class="row">'+chainButtons+'<button type="button" class="secondary" data-copy="chain" '+(!state.chain.length?'disabled':'')+'>复制画师串</button></div><div class="row composer-save"><input name="name" required placeholder="组合名称" aria-label="组合名称" value="'+esc(draftName)+'"><button class="primary" '+(!state.chain.length?'disabled':'')+'>保存组合</button></div></form></section>'
  const mobileOpen=$('#artist-composer-dialog').open
  $('#artists').innerHTML=title('画师串','按风格找画师和组合，点名称查看用过它的图片。')+
    '<div class="artist-workspace"><div class="artist-browse">'+renderArtistFilters()+
    '<div class="collection"><h2>画师词</h2>'+quickSelector+'</div><div class="panel">'+(artistRows?'<div class="artist-word-grid">'+artistRows+'</div>':'<p class="muted">当前风格下没有画师词。可以在标签库中把正面提示词分类为「画师」。</p>')+'</div>'+
    '<div class="collection"><h2>已保存组合</h2></div><div class="panel">'+(savedRows||'<p class="muted">'+(artistStyleFilters.size?'当前风格下没有关联的已保存组合。':'还没有保存的画师组合。')+'</p>')+'</div>'+
    '<p class="muted artist-match-note">组合中的画师词都出现在同一张图的正面提示词里，就计为关联。</p></div>'+
    '<div id="artist-composer-slot">'+(mobileOpen?'':composer)+'</div></div>'+
    '<div class="artist-composer-dock"><button type="button" class="primary" data-open-composer>当前组合 <span>· '+state.chain.length+' 个词</span></button></div>'
  $('#artist-quick-style').value=quickArtistStyle
  if(mobileOpen) $('#artist-composer-sheet').innerHTML=composer
  if($('#artist-gallery').open && inspectedArtist) renderArtistGallery(indexed)
}
function render(){({library:renderLibrary,tags:renderTags,artists:renderArtists,quality:renderQuality,blocked:renderBlockedArtists,backup:renderBackup,styles:renderStyles})[view]()}
function navigate(next){
  view=next
  for(const key of Object.keys(labels)) $('#'+key).hidden=key!==view
  document.querySelectorAll('[data-view]').forEach(button=>{
    const active=button.dataset.view===view
    button.classList.toggle('active',active)
    if(active) button.setAttribute('aria-current','page')
    else button.removeAttribute('aria-current')
  })
  $('.crumb').textContent=['styles','quality','blocked','backup'].includes(view)?'管理':'工作台'
  $('#page-label').textContent=labels[view]
  render()
}
function filteredDetailPrompt(prompt){
  const tags=splitTags(prompt)
  const allowed=tags.filter(tag=>!isBlockedArtist(tag))
  return allowed.length===tags.length?{text:prompt,filtered:false}:{text:allowed.join(', '),filtered:true}
}
function renderDetail(){
  const e=selected
  const tagGroups=prompts(e).map((tags,i)=>{
    const list=(showQuality?tags:visible(tags)).filter(tag=>!isBlockedArtist(tag))
    return '<div><strong>'+(i?'负面标签':'正面标签')+'</strong> <span class="muted">'+list.length+'</span><div class="tags">'+(list.map(t=>'<button type="button" class="tag '+(isQuality(t)?'on':'')+'" data-quality="'+esc(t)+'" aria-pressed="'+isQuality(t)+'" title="切换质量词屏蔽">'+esc(t)+'</button>').join('')||'<span class="muted">无标签</span>')+'</div></div>'
  })
  const promptFields=Object.entries(promptLabels).map(([side,label],i)=>{
    const {text,filtered}=filteredDetailPrompt(e[side])
    const attributes=filtered?'readonly aria-label="'+label+'（已筛选）"':'name="'+side+'"'
    const save=filtered?'<span class="muted">已筛选 · 恢复画师词后可编辑原文</span>':
      '<button type="button" class="secondary" data-save-prompt="'+side+'">保存'+label+'</button>'
    return '<section class="prompt-block"><label>'+label+'<textarea '+attributes+' rows="3">'+esc(text)+'</textarea></label>'+tagGroups[i]+'<div class="row">'+save+
      '<button type="button" class="secondary" data-copy-prompt="'+side+'">复制'+label+'</button></div></section>'
  }).join('')
  const characters=(e.characters||[]).map(group=>group.map(prompt=>filteredDetailPrompt(prompt).text))
  const raw=Object.keys(e.raw||{}).length?JSON.stringify(e.raw,null,2):''
  const rawHasBlocked=state.blockedArtists.some(tag=>tagKey(raw).includes(tagKey(JSON.stringify(tag).slice(1,-1))))
  const rawDetails=raw&&!rawHasBlocked?'<details><summary>原始元数据</summary><pre class="params">'+esc(raw)+'</pre></details>':''
  const params=Object.entries(e.params||{}).filter(([,v])=>v!=null).map(([k,v])=>'<span class="tag">'+esc(({model:'模型',seed:'种子',steps:'步数',sampler:'采样器',scale:'引导系数',width:'宽度',height:'高度'})[k]||k)+' · '+esc(v)+'</span>').join('')
  $('#detail').innerHTML='<header><strong>图片详情'+(e.sample!=null?' · 示例':'')+'</strong><button class="secondary" data-close>关闭</button></header><div class="detail-body"><div>'+cover(e)+'<div class="tags">'+params+'</div></div><form class="stack" id="detail-form"><label>图片名称<input name="name" required value="'+esc(e.name)+'"></label>'+styleControl(stylesOf(e))+'<div class="row"><span class="muted">点击标签可切换质量词屏蔽</span><button type="button" class="secondary" data-show-quality>'+ (showQuality?'隐藏质量词':'显示质量词')+'</button></div>'+promptFields+(e.characters?.flat().length?'<details><summary>角色提示词</summary><pre class="params">'+esc(JSON.stringify({正面:characters[0],负面:characters[1]},null,2))+'</pre></details>':'')+rawDetails+'<div class="row"><button class="primary">保存全部修改</button><button type="button" class="danger" data-delete>删除图片</button></div></form></div>'
}
function openDetail(e){
  selected=e;showQuality=false;renderDetail()
  if(!$('#detail').open) $('#detail').showModal()
}
async function persistImage(e){
  await storage('images','put',[e],'readwrite')
  items=[e,...items.filter(x=>x.id!==e.id)]
}
function toggleSelection(id){
  if(selection.has(id)) selection.delete(id)
  else selection.add(id)
}
async function removeImages(ids){
  if(!ids.length||deleting||detailSaving) return
  const requested=new Set(ids)
  const targets=all().filter(e=>requested.has(e.id))
  if(!targets.length) return
  const message=targets.length===1?'删除「'+targets[0].name+'」？':'删除选中的 '+targets.length+' 张图片？'
  if(!confirm(message)) return
  deleting=true
  renderSelection()
  const removed=new Set(targets.map(e=>e.id))
  const sampleIds=targets.filter(e=>e.sample!=null).map(e=>e.id)
  const hiddenSamples=[...new Set([...state.hiddenSamples,...sampleIds])]
  try{
    const conn=await db
    await new Promise((resolve,reject)=>{
      const tx=conn.transaction(['images','settings'],'readwrite')
      for(const id of removed) tx.objectStore('images').delete(id)
      if(sampleIds.length) tx.objectStore('settings').put({...state,hiddenSamples},'main')
      tx.oncomplete=resolve
      tx.onabort=()=>reject(tx.error)
    })
    state.hiddenSamples=hiddenSamples
    items=items.filter(e=>!removed.has(e.id))
    for(const id of removed){
      selection.delete(id)
      if(urls.has(id)){URL.revokeObjectURL(urls.get(id));urls.delete(id)}
    }
    if(removed.has(selected?.id)) $('#detail').close()
    toast('已删除 '+removed.size+' 张图片')
  }catch{toast('删除失败，请重试')}
  finally{deleting=false;render()}
}
let importing=false, pendingFiles=[], importIndex=0, previewUrl='', reviewingImport=false
const importChoices=new Map()
function stylePills(selected){
  const options=[...new Set([...availableStyles(),...selected])]
  return options.map(style=>'<label class="style-pill"><input type="checkbox" data-style-check value="'+esc(style)+'" '+(selected.includes(style)?'checked':'')+'><span>'+esc(style)+'</span></label>').join('')
}
function styleControl(selected,label='风格标签，可多选'){
  return '<fieldset class="style-control"><legend>'+esc(label)+'</legend><div class="style-pills">'+
    stylePills(selected)+'</div><div class="row custom-style-row"><label>自定义风格<input data-style-custom placeholder="多个风格用逗号隔开"></label>'+
    '<button type="button" class="secondary" data-add-style>新增风格</button></div></fieldset>'
}
function checkedStyles(region){
  return [...region.querySelectorAll('[data-style-check]:checked')].map(input=>input.value)
}
function customStyles(region){
  return region.querySelector('[data-style-custom]').value.split(/[,，、]+/).map(canonicalStyle).filter(Boolean)
}
function readStyles(region){
  const styles=new Map()
  for(const input of [...checkedStyles(region),...customStyles(region)]){
    const style=canonicalStyle(input)
    if(style&&!styles.has(tagKey(style))) styles.set(tagKey(style),style)
  }
  return [...styles.values()]
}
function releaseImportPreview(){
  $('#import-image').removeAttribute('src')
  if(previewUrl) URL.revokeObjectURL(previewUrl)
  previewUrl=''
}
function prepareImport(files){
  if(importing||!files.length||$('#import-dialog').open) return
  pendingFiles=files
  importIndex=0
  reviewingImport=false
  importChoices.clear()
  $('#import-heading').textContent='选择风格标签'
  $('#import-editor').hidden=false
  $('#import-review').hidden=true
  $('#import-back').hidden=true
  $('#import-scroll').scrollTop=0
  $('#import-form').reset()
  $('#import-count').textContent='已选择 '+files.length+' 张图片'
  for(const radio of $('#import-form').elements.mode) radio.disabled=files.length===1
  $('#batch-styles').innerHTML=styleControl([],files.length===1?'风格标签，可多选':'本批风格，可多选')
  $('#current-styles').replaceChildren()
  updateImportMode()
  $('#import-dialog').showModal()
}
function updateImportMode(){
  const mode=pendingFiles.length===1?'batch':$('#import-form').elements.mode.value
  $('#import-mode').hidden=Boolean(mode)
  $('#import-preview-section').hidden=!mode
  $('#import-preview-caption').hidden=mode!=='batch'||pendingFiles.length===1
  if(!$('#individual-styles').hidden) saveCurrentImportChoices()
  $('#batch-styles').hidden=mode!=='batch'
  $('#individual-styles').hidden=mode!=='individual'
  $('#import-navigation').hidden=mode!=='individual'
  $('#import-confirm').hidden=mode!=='batch'
  $('#import-confirm').disabled=mode!=='batch'
  if(mode==='individual') showImportImage()
  else if(mode==='batch') showImportPreview(pendingFiles[0])
  else releaseImportPreview()
}
function saveCurrentImportChoices(){
  if($('#current-styles').childElementCount) importChoices.set(importIndex,readStyles($('#current-styles')))
}
function showImportPreview(file){
  releaseImportPreview()
  previewUrl=URL.createObjectURL(file)
  $('#import-image').src=previewUrl
  setImportZoom(false)
}
function showImportImage(){
  showImportPreview(pendingFiles[importIndex])
  $('#import-position').textContent=(importIndex+1)+' / '+pendingFiles.length
  $('#import-prev').disabled=importIndex===0
  const last=importIndex===pendingFiles.length-1
  $('#import-next').hidden=last
  $('#import-review-button').hidden=!last
  $('#current-styles').innerHTML=styleControl(importChoices.get(importIndex)||[])
}
function stepImportImage(step){
  const next=importIndex+step
  if(next<0||next>=pendingFiles.length) return
  saveCurrentImportChoices()
  importIndex=next
  showImportImage()
  $('#import-scroll').scrollTop=0
}
function reviewImport(){
  saveCurrentImportChoices()
  reviewingImport=true
  const rows=pendingFiles.map((_,index)=>importChoices.get(index)||[])
  const untagged=rows.filter(styles=>!styles.length).length
  $('#import-heading').textContent='核对本批标签'
  $('#import-review-summary').textContent='共 '+rows.length+' 张，'+(rows.length-untagged)+' 张已选标签，'+untagged+' 张暂不分类。'
  $('#import-review-list').innerHTML=rows.map((styles,index)=>'<div class="rule"><strong>第 '+(index+1)+' 张</strong><div class="row">'+
    (styles.length?styles.map(style=>'<span class="badge">'+esc(style)+'</span>').join(''):'<span class="muted">暂不分类</span>')+'</div></div>').join('')
  $('#import-editor').hidden=true
  $('#import-review').hidden=false
  $('#import-navigation').hidden=true
  $('#import-confirm').hidden=false
  $('#import-confirm').disabled=false
  $('#import-back').hidden=false
  $('#import-scroll').scrollTop=0
  $('#import-back').focus()
}
function returnToImportEditor(){
  reviewingImport=false
  $('#import-heading').textContent='选择风格标签'
  $('#import-review').hidden=true
  $('#import-editor').hidden=false
  $('#import-back').hidden=true
  $('#import-navigation').hidden=false
  $('#import-confirm').hidden=true
  $('#import-confirm').disabled=true
  $('#import-review-button').focus()
}
async function importFiles(files){
  if(importing||!files.length) return
  importing=true
  navigate('library')
  let done=0, noMetadata=0, last, failures=[]
  const usedStyles=new Set()
  try{
    for(const {file,styles} of files){
      try{
        const data=await parsePNG(file)
        if(![data.positive,data.negative,...data.characters.flat()].some(value=>value.trim())){
          noMetadata++
          continue
        }
        const entry={...data,id:crypto.randomUUID(),name:file.name.replace(/\.png$/i,''),blob:file,styles,created:Date.now()}
        await persistImage(entry)
        done++
        for(const style of styles) usedStyles.add(style)
        last=entry
      }catch(error){failures.push(file.name+'（'+error.message+'）')}
    }
    for(const style of usedStyles) await rememberStyle(style)
    $('#search').value='';$('#style-filter').value='';$('#sort').value='new'
    render()
    if(done===1&&files.length===1) openDetail(last)
    toast([done?'已导入 '+done+' 张':'',noMetadata?'已跳过 '+noMetadata+' 张没有可读提示词的 PNG':'',failures.length?'导入失败：'+failures.join('、'):''].filter(Boolean).join(' · '))
  }finally{importing=false}
}
async function copy(text, label='画师串'){
  try{await navigator.clipboard.writeText(text);toast('已复制'+label)}
  catch{toast('浏览器未允许剪贴板访问，可选中文本手动复制')}
}
function addChain(t){if(!isBlockedArtist(t)&&!hasChainTag(t)) state.chain.push(t)}
function toggleQuality(t){
  if(isQuality(t)) state.quality=state.quality.filter(q=>tagKey(q)!==tagKey(t))
  else state.quality.push(t)
}
function detailDraft(){
  const f=$('#detail-form')
  if(!f) return selected
  const data=new FormData(f)
  return {...selected,...Object.fromEntries(data),styles:readStyles(f)}
}
async function addCustomStyles(button){
  const editor=button.closest('.style-control')
  const requested=[...new Map(customStyles(editor).map(style=>[tagKey(style),style])).values()]
  if(!requested.length){toast('请输入要新增的风格');return}
  button.disabled=true
  const saved=[]
  try{
    for(const style of requested){
      if(await rememberStyle(style)) saved.push(style)
    }
    if(editor.isConnected){
      const input=editor.querySelector('[data-style-custom]')
      input.value=requested.filter(style=>!saved.includes(style)).join('，')
      for(const control of document.querySelectorAll('dialog .style-control')){
        const selected=checkedStyles(control)
        if(control===editor) selected.push(...saved)
        control.querySelector('.style-pills').innerHTML=stylePills(selected)
      }
      input.focus()
    }
    render()
    if(saved.length===requested.length) toast('风格已保存，下次可直接勾选')
  }finally{button.disabled=false}
}
let artistBlockSaving=false
async function updateArtistBlock(tag,blocked){
  if(artistBlockSaving||isBlockedArtist(tag)===blocked) return
  artistBlockSaving=true
  const previous={blockedArtists:state.blockedArtists,chain:state.chain,chainWeights:state.chainWeights}
  const key=tagKey(tag)
  if(blocked){
    state.blockedArtists=[...state.blockedArtists,tag]
    state.chain=state.chain.filter(value=>tagKey(value)!==key)
    const weights={...state.chainWeights}
    delete weights[key]
    state.chainWeights=weights
  }else state.blockedArtists=state.blockedArtists.filter(value=>tagKey(value)!==key)
  try{
    if(!await saveState()){
      Object.assign(state,previous)
      return
    }
    render()
    if(view==='blocked') $(blocked?'#block-artist-form input':'#blocked-artist-query').focus({preventScroll:true})
    toast(blocked?'已屏蔽画师词':'已恢复画师词')
  }finally{artistBlockSaving=false}
}
let workingArtistReferences=false
async function setManualArtistStyles(tag,styles){
  const key=tagKey(tag), previous=artistStyleOverrides(tag)
  state.artistStyles={...state.artistStyles}
  if(styles===undefined) delete state.artistStyles[key]
  else state.artistStyles={...state.artistStyles,[key]:styles}
  if(await saveState()) return true
  if(artistStyleOverrides(tag)===styles){
    if(previous===undefined) delete state.artistStyles[key]
    else state.artistStyles={...state.artistStyles,[key]:previous}
  }
  return false
}
async function saveArtistStyles(form,reset=false){
  const tag=inspectedArtist?.tag
  if(!tag||!await setManualArtistStyles(tag,reset?undefined:readStyles(form))) return
  form?.remove()
  renderArtists()
  toast(reset?'已恢复使用图片风格':'已保存画师风格')
}
async function toggleQuickArtistStyle(button){
  const tag=button.dataset.quickArtistStyle, style=quickArtistStyle
  if(!style||button.disabled) return
  const labels=artistStyleOverrides(tag)??[...new Set(findArtistImages(artistImageIndex(),[tag]).flatMap(stylesOf))]
  const adding=!labels.includes(style)
  const next=adding?[...labels,style]:labels.filter(label=>label!==style)
  button.disabled=true
  if(!await setManualArtistStyles(tag,next)){button.disabled=false;return}
  if(view==='artists'){
    renderArtists()
    const control=[...document.querySelectorAll('[data-quick-artist-style]')].find(el=>el.dataset.quickArtistStyle===tag)
    const focus=control??$('#artist-quick-style')
    focus.focus({preventScroll:true})
  }
  toast((adding?'已添加「':'已取消「')+style+'」')
}
async function addArtistReferences(files,tag){
  if(!tag||!files.length||workingArtistReferences) return
  workingArtistReferences=true
  const key=tagKey(tag)
  let added=[]
  try{
    const candidates=[]
    for(const file of files){
      if(candidates.length>=6) break
      if(!['image/png','image/jpeg','image/webp'].includes(file.type)) continue
      try { (await createImageBitmap(file)).close() } catch { continue }
      candidates.push({id:crypto.randomUUID(),name:file.name,positive:'',negative:'',blob:file,imageType:file.type,referenceArtist:key,referenceName:tag,created:Date.now()})
    }
    const conn=await db
    await new Promise((resolve,reject)=>{
      const tx=conn.transaction('images','readwrite'), store=tx.objectStore('images'), request=store.getAll()
      request.onsuccess=()=>{
        const used=request.result.filter(entry=>entry.referenceArtist===key).length
        added=candidates.slice(0,Math.max(0,6-used))
        for(const entry of added) store.put(entry)
      }
      tx.oncomplete=resolve
      tx.onabort=()=>reject(tx.error)
    })
    items=[...items,...added]
    toast('已添加 '+added.length+' 张参考图'+(files.length>added.length?'，已跳过超出上限或无法读取的图片':''))
  }catch{toast('参考图保存失败，请重试')}
  finally{workingArtistReferences=false;render()}
}
async function removeArtistReference(id){
  const item=items.find(entry=>entry.id===id&&entry.referenceArtist===tagKey(inspectedArtist?.tag||''))
  if(!item||!confirm('移除这张画师参考图？')) return
  try{
    await storage('images','delete',[id],'readwrite')
    items=items.filter(entry=>entry.id!==id)
    if(urls.has(id)){URL.revokeObjectURL(urls.get(id));urls.delete(id)}
    render()
    toast('已移除参考图')
  }catch{toast('移除参考图失败，请重试')}
}
function openArtistComposer(){
  $('#artist-composer-sheet').append($('#artist-composer'))
  $('#artist-composer-dialog').showModal()
}
document.addEventListener('click',async event=>{
  const button=event.target.closest('button')
  if(!button) return
  const d=button.dataset
  if(d.view) return navigate(d.view)
  if(d.shiftStyle) return shiftStyle(d.shiftStyle,Number(d.step))
  if(d.deleteStyle) return changeStyle(d.deleteStyle,'')
  if(d.editStyle||'cancelStyleEdit' in d){
    editingStyle=d.editStyle||null
    renderStyles()
    $('#rename-style-form input')?.select()
    return
  }
  if(button.id==='backup-download') return downloadArchive()
  if(button.id==='backup-pick') return $('#backup-file').click()
  if(deleting) return
  if(d.unblockArtist) return updateArtistBlock(d.unblockArtist,false)
  if('addStyle' in d) return addCustomStyles(button)
  if(d.quickArtistStyle) return toggleQuickArtistStyle(button)
  if(d.artistStyle){
    const style=d.artistStyle, current=artistStyleFilters.get(style)
    if(current==='exclude') artistStyleFilters.delete(style)
    else artistStyleFilters.set(style,current==='include'?'exclude':'include')
    renderArtists()
    document.querySelector('[data-artist-style="'+CSS.escape(style)+'"]')?.focus({preventScroll:true})
    return
  }
  if('clearArtistStyles' in d){
    artistStyleFilters.clear()
    artistStyleMatch='any'
    renderArtists()
    $('#artist-match').focus({preventScroll:true})
    return
  }
  if('inspectCombo' in d||d.inspectTag||'inspectDraft' in d){
    inspectedArtist='inspectDraft' in d?{draft:true}:'inspectCombo' in d?{combo:state.saved[Number(d.inspectCombo)]}:{tag:d.inspectTag}
    renderArtistGallery()
    $('#artist-gallery').showModal()
    return
  }
  if('pickArtistReferences' in d) return $('#artist-reference-files').click()
  if(d.removeArtistReference) return removeArtistReference(d.removeArtistReference)
  if('resetArtistStyle' in d) return saveArtistStyles($('#artist-style-form'),true)
  if(d.copyArtist) return copy(d.copyArtist,'画师词')
  if('openComposer' in d) return openArtistComposer()
  if('closeComposer' in d) return $('#artist-composer-dialog').close()
  if('closeArtistGallery' in d) return $('#artist-gallery').close()
  if(d.side){tagSide=d.side;return renderTags()}
  if(button.id==='select-mode'){
    selecting=!selecting
    selection.clear()
    return renderLibrary()
  }
  if(button.id==='select-visible'){
    visibleIds.forEach(id=>selection.add(id))
    return renderLibrary()
  }
  if(button.id==='clear-selection'){
    selection.clear()
    return renderLibrary()
  }
  if(button.id==='delete-selection') return removeImages([...selection])
  if(d.image){
    if(view!=='library'||!selecting) return openDetail(all().find(e=>e.id===d.image))
    toggleSelection(d.image)
    return renderLibrary()
  }
  if(button.id==='top-upload'||button.id==='choose') return $('#files').click()
  if('close' in d) return $('#detail').close()
  if('showQuality' in d){selected=detailDraft();showQuality=!showQuality;return renderDetail()}
  if('delete' in d) return removeImages([selected.id])
  if(d.savePrompt){
    if(detailSaving) return
    const side=d.savePrompt, draft=detailDraft()
    const current=all().find(e=>e.id===draft.id)
    detailSaving=true
    try {
      await persistImage({...current,[side]:draft[side]})
      if($('#detail').open && selected.id===draft.id){
        selected=detailDraft()
        renderDetail()
      }
      render()
      toast('已保存'+promptLabels[side])
    }catch{toast('保存失败，请检查浏览器存储')}
    finally{detailSaving=false}
    return
  }
  if(d.copyPrompt) return copy(filteredDetailPrompt(detailDraft()[d.copyPrompt]).text,promptLabels[d.copyPrompt])
  if('copy' in d){
    const combo=d.copy==='chain'?{tags:state.chain,weights:state.chainWeights}:state.saved[Number(d.copy)]
    const tags=combo.tags.filter(tag=>!isBlockedArtist(tag))
    if(tags.length) return copy(formatChain(tags,combo.weights))
    return
  }
  if(d.quality||d.restore){
    toggleQuality(d.quality||d.restore)
    if($('#detail').open){selected=detailDraft();renderDetail()}
  }else if(d.add){addChain(d.add);toast('已加入当前组合，可在画师串页编辑或保存')}
  else if(d.chain){
    if(state.chain.some(t=>tagKey(t)===tagKey(d.chain))){
      state.chain=state.chain.filter(t=>tagKey(t)!==tagKey(d.chain))
      delete state.chainWeights[tagKey(d.chain)]
    }
    else addChain(d.chain)
  }else if('randomChain' in d){
    const words=eligibleArtistWords(all(),artistStyleMatcher())
    if(words.length<3) return
    state.chain=randomArtistChain(words)
    state.chainWeights={}
    toast('已随机组合 '+state.chain.length+' 个画师词')
  }else if('randomWeights' in d){
    state.chainWeights=Object.fromEntries(state.chain.map(tag=>{
      const key=tagKey(tag), previous=Math.round((state.chainWeights[key]??1)*100)
      const withoutPrevious=Math.floor(Math.random()*40)+80
      const next=withoutPrevious>=previous?withoutPrevious+1:withoutPrevious
      return [key,next/100]
    }))
  }else if('resetWeights' in d){state.chainWeights={}}
  else if('move' in d){
    const from=Number(d.move), to=from+Number(d.step)
    const [tag]=state.chain.splice(from,1)
    state.chain.splice(to,0,tag)
  }else if('use' in d){
    const combo=state.saved[Number(d.use)]
    const tags=combo.tags.filter(tag=>!isBlockedArtist(tag))
    if(!tags.length) return
    state.chain=tags
    state.chainWeights=Object.fromEntries(tags.map(tag=>[tagKey(tag),combo.weights?.[tagKey(tag)]]).filter(([,weight])=>typeof weight==='number'))
  }
  else if('removeCombo' in d){if(!confirm('确定删除这个画师组合？'))return;const [removed]=state.saved.splice(Number(d.removeCombo),1);if(inspectedArtist?.combo===removed) inspectedArtist=null}
  else return
  render()
  if('randomChain' in d) $('[data-random-chain]:not([disabled])')?.focus({preventScroll:true})
  if('use' in d && matchMedia('(max-width:850px)').matches) openArtistComposer()
  await saveState()
})
document.addEventListener('submit',async event=>{
  event.preventDefault()
  const form=event.target
  if(form.id==='artist-style-form') return saveArtistStyles(form)
  if(form.id==='rename-style-form'){
    const name=new FormData(form).get('newStyle').trim()
    if(!name||/[,，、]/.test(name)){toast('请输入一个风格名称，名称中不要包含逗号或顿号');return}
    return changeStyle(editingStyle,name)
  }
  if(form.id==='import-form'){
    const individual=form.elements.mode.value==='individual'
    if(event.submitter!==$('#import-confirm')||$('#import-confirm').disabled||(individual&&!reviewingImport)) return
    const batch=individual?[]:readStyles($('#batch-styles'))
    const files=pendingFiles.map((file,index)=>({file,styles:individual?(importChoices.get(index)||[]):batch}))
    pendingFiles=[]
    $('#import-dialog').close()
    await importFiles(files)
  }
  if(form.id==='detail-form'){
    if(detailSaving||deleting) return
    const draft=detailDraft()
    draft.name=draft.name.trim()
    if(!draft.name){toast('请输入图片名称');return}
    detailSaving=true
    try {await persistImage(draft);for(const style of draft.styles) await rememberStyle(style);$('#detail').close();render();toast('已保存图片备注与提示词')}
    catch {toast('保存失败，请检查浏览器存储')}
    finally {detailSaving=false}
  }
  if(form.id==='block-artist-form'){
    const input=new FormData(form).get('tag').trim()
    if(!input) return
    const artists=artistCatalog(), key=tagKey(input)
    const exact=artists.find(tag=>tagKey(tag)===key)
    const aliases=artists.filter(tag=>tagKey(tag.replace(/^artist\s*:\s*/i,''))===key)
    const tag=exact??(aliases.length===1?aliases[0]:input)
    if(isBlockedArtist(tag)){toast('这个画师词已在屏蔽列表中');return}
    await updateArtistBlock(tag,true)
  }
  if(form.id==='quality-form'){
    const tag=new FormData(form).get('tag').trim()
    if(tag&&!isQuality(tag)){state.quality.push(tag);await saveState();render()}
  }
  if(form.id==='chain-form'){
    const name=new FormData(form).get('name').trim()
    if(name&&state.chain.length){state.saved.push({name,tags:[...state.chain],weights:{...state.chainWeights}});if(await saveState()){form.elements.name.value='';render();toast('已保存画师组合')}}
  }
})
document.addEventListener('keydown',event=>{
  if(event.key==='Enter'&&!event.isComposing&&event.target.matches('[data-style-custom]')){
    event.preventDefault()
    event.target.closest('.style-control').querySelector('[data-add-style]').click()
  }
})
document.addEventListener('input',event=>{
  if(event.target.id==='search') renderLibrary()
  if(event.target.id==='blocked-artist-query'){blockedArtistQuery=event.target.value;renderBlockedArtistList()}
  if(event.target.id==='tag-query'){tagQuery=event.target.value;renderTagList()}
})
document.addEventListener('change',async event=>{
  const el=event.target
  if(el.id==='style-filter'||el.id==='sort') renderLibrary()
  if(el.name==='mode'&&el.form?.id==='import-form') updateImportMode()
  if(el.id==='artist-quick-style'){quickArtistStyle=el.value;renderArtists();$('#artist-quick-style').focus({preventScroll:true})}
  if(el.id==='artist-match'){artistStyleMatch=el.value;renderArtists();$('#artist-match').focus({preventScroll:true})}
  if(el.id==='tag-style'){tagStyle=el.value;renderTagList()}
  if(el.id==='tag-category'){tagCategory=el.value;renderTagList()}
  if(el.dataset.category){
    state.promptCategories[tagSide]={...state.promptCategories[tagSide],[tagKey(el.dataset.category)]:el.value}
    await saveState();renderTagList()
  }
  if(el.dataset.selectImage){
    toggleSelection(el.dataset.selectImage)
    el.closest('.card-slot').classList.toggle('picked',el.checked)
    renderSelection()
  }
  if(el.id==='artist-reference-files') return addArtistReferences([...el.files],inspectedArtist?.tag)
  if(el.id==='backup-file') return restoreArchive(el.files[0])
  if(el.id==='files'){const files=[...el.files];el.value='';prepareImport(files)}
})
$('#artist-composer-dialog').addEventListener('close',()=>{
  if($('#artist-composer-dialog').open) return
  const composer=$('#artist-composer-sheet #artist-composer')
  if(composer) $('#artist-composer-slot').append(composer)
  $('[data-open-composer]')?.focus({preventScroll:true})
})
$('#artist-gallery').addEventListener('close',()=>{
  const dialog=$('#artist-gallery')
  if(dialog.open) return
  const selector=inspectedArtist?.combo
    ? '[data-inspect-combo="'+state.saved.indexOf(inspectedArtist.combo)+'"]'
    : inspectedArtist?.tag?'[data-inspect-tag="'+CSS.escape(inspectedArtist.tag)+'"]':inspectedArtist?.draft?'[data-inspect-draft]':null
  if(selector) document.querySelector(selector)?.focus({preventScroll:true})
  inspectedArtist=null
  dialog.replaceChildren()
})
$('#import-review-button').onclick=reviewImport
$('#import-back').onclick=returnToImportEditor
$('#import-prev').onclick=()=>stepImportImage(-1)
$('#import-next').onclick=()=>stepImportImage(1)
function setImportZoom(zoomed){
  const preview=$('#import-preview'), photo=$('#import-photo')
  preview.classList.toggle('zoomed',zoomed)
  photo.setAttribute('aria-pressed',zoomed)
  photo.setAttribute('aria-label',zoomed?'还原图片大小':'放大图片')
  if(!zoomed) preview.scrollTo(0,0)
}
$('#import-photo').onclick=()=>setImportZoom(!$('#import-preview').classList.contains('zoomed'))
$('#cancel-import').addEventListener('click',()=>$('#import-dialog').close())
$('#import-dialog').addEventListener('close',()=>{
  if($('#import-dialog').open) return
  pendingFiles=[]
  releaseImportPreview()
  $('#current-styles').replaceChildren()
})
$('#drop').addEventListener('click',e=>{if(!e.target.closest('button,input'))$('#files').click()})
for(const type of ['dragenter','dragover']) $('#drop').addEventListener(type,e=>{e.preventDefault();$('#drop').classList.add('over')})
for(const type of ['dragleave','drop']) $('#drop').addEventListener(type,e=>{e.preventDefault();$('#drop').classList.remove('over');if(type==='drop')prepareImport([...e.dataTransfer.files])})
try {
  const [savedImages,savedState]=await Promise.all([storage('images','getAll'),storage('settings','get',['main'])])
  items=savedImages
  if(savedState) state={...state,...savedState}
}catch{toast('浏览器存储不可用，图片可能无法保存')}
navigate('library')

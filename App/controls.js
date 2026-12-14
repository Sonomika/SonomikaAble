document.fonts.load('400 16px "IBM Plex Mono"')
const $=q=>document.querySelector(q),c=$('canvas'),screenCtx=c.getContext('2d'),source=document.createElement('canvas'),g=source.getContext('2d'),bar=$('#rail input'),play=$('#play'),meters=document.querySelectorAll('i')
let recording=false,arming=false,passInfo=null,endTimer
let s={},stamp=0,drag=false,busy=false,error=0,w,h
function resize(){if(recording)return;let d=Math.min(devicePixelRatio,1.6);let rect=stage.getBoundingClientRect();w=source.width=c.width=Math.round(rect.width*d);h=source.height=c.height=Math.round(rect.height*d)}
const stage=$('main'),ratios=document.querySelectorAll('#ratios button')
new ResizeObserver(resize).observe(stage)
const rec=$('#record'),notice=$('#notice')
const syncOffset=$('#syncOffset'),syncToggle=$('#syncToggle'),syncPanel=$('#syncPanel')
function showSync(open){
 syncPanel.hidden=!open
 syncToggle.setAttribute('aria-expanded',String(open))
}
function setSync(value,save=false){
 syncOffset.value=value??-80
 const ms=+syncOffset.value
 const text=(ms>0?'+':ms<0?'−':'')+Math.abs(ms)+' ms'
 $('#syncValue').textContent=text
 syncOffset.setAttribute('aria-valuetext',text)
 syncToggle.title='Export audio '+text
 if(save)localStorage.setItem('interlock-audio-offset',syncOffset.value)
}
setSync(localStorage.getItem('interlock-audio-offset'))
syncToggle.onclick=()=>showSync(syncPanel.hidden)
syncOffset.oninput=()=>setSync(syncOffset.value,true)
$('#syncDefault').onclick=()=>setSync(-80,true)
document.addEventListener('pointerdown',e=>{if(!syncPanel.contains(e.target)&&e.target!==syncToggle)showSync(false)})
let take='',started,recTimer,historyFrames=[],saving=false,initial,renderSettings=null
async function capture(op,data=''){
 const headers={'Content-Type':'application/octet-stream','X-Take':take,'X-Request':crypto.randomUUID()}
 const stage=({pass:'Starting capture',render:'Starting encoder',stop:'Saving MP4',chunk:data?'Sending frames':'Checking audio',folder:'Opening folder'})[op]||op
 for(let attempt=0;;attempt++){
  let result
  try{
   const response=await fetch('/capture/'+op,{method:'POST',headers,body:data})
   if(!response.ok)throw Error('HTTP '+response.status)
   result=await response.json()
  }catch(e){
   if(attempt>=3)throw Error(stage+' · Recorder connection failed ('+e.message+')')
   await new Promise(resolve=>setTimeout(resolve,200*2**attempt))
   continue
  }
  if(result.error)throw Error(stage+' · '+result.error)
  return result
 }
}
notice.onclick=()=>capture('folder').catch(e=>notice.textContent=e.message)
function resetCapture(){
 clearInterval(recTimer);clearTimeout(endTimer);passInfo=null;arming=false
 recording=false;saving=false;renderSettings=null;historyFrames=[];take='';resetPatch()
 resize();phase=null
 syncToggle.disabled=false
 rec.classList.remove('running');rec.textContent='REC';rec.disabled=false
 ratios.forEach(btn=>btn.disabled=false)
}
function sample(now,b,run,previewing){
 historyFrames.push({time:now-started,b,run,previewing,...samplePatch()})
}
function scheduleEnd(now,remaining){
 clearTimeout(endTimer)
 passInfo.deadline=now+remaining
 const pass=passInfo
 endTimer=setTimeout(()=>{
  if(pass===passInfo&&!saving)stopCapture(true)
 },max(0,pass.deadline-performance.now()))
}
function checkPass(now,data){
 if(!passInfo||saving||!data.levels)return
 const pass=passInfo
 if(!data.playing||data.record){stopCapture(false);return}
 const wrapped=data.loop&&data.beat<pass.previous-.05
 if(wrapped||data.beat>=pass.end||now>=pass.deadline){stopCapture(true);return}
 pass.previous=data.beat
 if(data.tempo!==pass.tempo){
  pass.tempo=data.tempo
  scheduleEnd(now,((pass.end-data.beat)*60/data.tempo-data.age)*1000)
 }
}
async function stopCapture(atEnd=false){
 if(saving||!take)return
 clearTimeout(endTimer)
 const finish=atEnd?min(performance.now(),passInfo.deadline):performance.now()
 const duration=max(.1,(finish-started)/1000)
 saving=true;clearInterval(recTimer)
 rec.disabled=true;rec.textContent='SAVING'
 notice.textContent='Saving MP4 · Keep tab open'
 if(passInfo?.launch&&s.playing&&!s.record&&!busy)send('pause')
 try{
  await capture('render',JSON.stringify({duration,offsetMs:initial.offsetMs}))
  const vertical=stage.classList.contains('portrait')
  w=source.width=c.width=vertical?1080:1920
  h=source.height=c.height=vertical?1920:1080
  restorePatch(initial)
  const count=Math.ceil(duration*60)
  let j=0,batch=[],bytes=0,pending=Promise.resolve()
  for(let i=0;i<count;i++){
   const time=i*1000/60
   while(j+1<historyFrames.length&&historyFrames[j+1].time<=time)j++
   const a=historyFrames[j],next=historyFrames[j+1],state=a.data.source
   const dt=max(0,time-a.time)
   let beat=a.b
   if(a.run){
    const advance=dt*(state.tempo||140)/60000
    if(next&&next.run&&next.time>a.time&&next.b>=beat&&Math.abs(next.b-beat-(next.time-a.time)*state.tempo/60000)<.35)
     beat+=(next.b-beat)*dt/(next.time-a.time)
    else beat+=advance
    if(state.loop&&beat>=state.start+state.length)beat=state.start+(beat-state.start)%state.length
   }
   renderSettings=a
   drawFrame(started+time,1/60,beat,a.run,a.previewing,state)
   const blob=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',.99))
   if(!blob)throw Error('Could not render video frame')
   batch.push(blob);bytes+=blob.size
   if(bytes>=768*1024||batch.length===3||i===count-1){
    await pending
    pending=capture('chunk',new Blob(batch));pending.catch(()=>{})
    batch=[];bytes=0
    notice.textContent='Rendering 1080p60 · '+Math.floor((i+1)*100/count)+'% · Keep tab open'
   }
  }
  await pending
  const result=await capture('stop')
  notice.textContent=(result.silent?'Silent audio · ':'')+result.file+' · Open folder ↗'
 }catch(e){
  await capture('cancel').catch(()=>{})
  notice.textContent=e.message
 }finally{resetCapture()}
}
rec.onclick=async()=>{
 if(recording){stopCapture();return}
 if(arming||busy||s.record||!s.levels)return
 showSync(false);syncToggle.disabled=true
 arming=true;preview=null;drag=false
 rec.disabled=true;rec.textContent='STARTING';notice.textContent='Starting one pass from the beginning…'
 try{
  ratios.forEach(btn=>btn.disabled=true)
  const pass=await capture('pass')
  take=pass.key
  const now=performance.now()
  started=now-pass.elapsed*1000
  updateTransport(pass.transport)
  phase=s.beat
  passInfo={launch:pass.launch,end:pass.end,previous:s.beat,tempo:s.tempo}
  const length=(pass.end-pass.begin)*60/s.tempo
  const message='Auto-stop at beat '+pass.end+' · 1080p60 · Windows audio'
  initial={offsetMs:+syncOffset.value,...snapshotPatch()}
  historyFrames=[];recording=true;arming=false
  sample(started,pass.begin,true,false)
  scheduleEnd(started,length*1000)
  rec.classList.add('running');rec.disabled=false
  notice.textContent=message
  let ticks=0
  function clock(){
   const t=Math.floor((performance.now()-started)/1000)
   rec.textContent='STOP '+String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0')
   if(++ticks%4===0)capture('chunk').then(r=>{
    if(recording&&!saving)notice.textContent=r.silent?'No Windows audio detected':message
   }).catch(e=>{if(recording&&!saving){notice.textContent=e.message;resetCapture()}})
  }
  clock();recTimer=setInterval(clock,250)
 }catch(e){
  if(take)await capture('cancel').catch(()=>{})
  notice.textContent=e.message;resetCapture()
 }
}
addEventListener('beforeunload',e=>{if(recording||arming){e.preventDefault();e.returnValue=''}})
let lastMovement=0,stopping=false
function updateTransport(data){
 if(loadedPatch&&data.activePatch&&loadedPatch!==data.activePatch&&!recording&&!arming&&!saving){
  if(!switching){switching=true;location.reload()}
  return
 }
 const now=performance.now()
 if(!s.playing||!data.playing||s.beat!==data.beat)lastMovement=now
 s=data
 stamp=now
 checkPass(now,data)
}
async function poll(){
 let t=performance.now()
 try{let data=await (await fetch('/state')).json();if(!busy&&!arming&&t>=stamp)updateTransport(data)}catch{if(!busy&&!arming&&t>=stamp)s={}}
 setTimeout(poll,s.playing?50:180)
}
if(location.protocol!=='file:'&&!new URLSearchParams(location.search).has('demo'))poll()
async function send(op,beat){
 busy=true
 stopping=op==='pause'
 try{let r=await fetch('/transport',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,beat})});if(!r.ok)throw Error();updateTransport(await r.json())}catch{error=performance.now()+2000}
 stopping=false
 busy=drag=false
}
let preview=null
bar.onpointermove=e=>{
 if(!recording&&!arming&&!s.playing&&!drag&&!output&&e.buttons===0){
  const rect=bar.getBoundingClientRect()
  preview=Math.max(0,Math.min(+bar.max-.01,bar.max*(e.clientX-rect.left)/rect.width))
 }
}
bar.onpointerleave=bar.onpointerdown=()=>preview=null
bar.oninput=()=>drag=true;bar.onchange=()=>send('seek',+bar.value);bar.onpointercancel=()=>drag=false
play.onclick=()=>send(s.playing?'pause':'play')
const output=location.hash==='#output'
function clean(on){document.body.classList.toggle('hide',on)}
async function project(){
 if(document.fullscreenElement){await document.exitFullscreen();return}
 clean(true)
 try{await document.documentElement.requestFullscreen()}catch{clean(true)}
}
$('#full').onclick=project
$('#output').onclick=()=>window.open('/#output','sonomikaOutput','popup,width=1280,height=720')
document.onfullscreenchange=()=>clean(output||!!document.fullscreenElement)
c.ondblclick=project
clean(output)
function format(vertical){
 stage.classList.toggle('portrait',vertical)
 ratios.forEach((btn,i)=>{
  const active=Boolean(i)===vertical
  btn.classList.toggle('active',active)
  btn.setAttribute('aria-pressed',String(active))
 })
 resize()
}
ratios.forEach((btn,i)=>btn.onclick=()=>{
 format(Boolean(i))
 localStorage.setItem('interlock-format',btn.textContent)
})
format(localStorage.getItem('interlock-format')==='9:16')
addEventListener('storage',e=>{if(!recording&&e.key==='interlock-format')format(e.newValue==='9:16')})

// Shared patch browser. The server identifies the loaded patch in each document.
const library=$('#library'),menu=$('#patchMenu'),query=$('#patchSearch'),results=$('#results')
const loadedPatch=$('meta[name="active-patch"]')?.content
let entries=[],switching=false
menu.hidden=!loadedPatch||output||new URLSearchParams(location.search).has('demo')
function libraryNote(message){
 const line=document.createElement('p')
 line.textContent=message
 results.replaceChildren(line)
}
function filterPatches(){
 results.replaceChildren()
 const pattern=query.value.trim().toLowerCase()
 for(const group of ['Factory','User']){
  const matches=entries.filter(key=>key.startsWith(group+'/')&&key.toLowerCase().includes(pattern))
  if(!matches.length)continue
  const title=document.createElement('h3')
  title.textContent=group.toUpperCase()
  results.append(title)
  for(const key of matches){
   const button=document.createElement('button')
   button.textContent=key.slice(group.length+1)
   const mark=document.createElement('span')
   mark.textContent=key===loadedPatch?'● ACTIVE':'→'
   button.append(mark)
   button.onclick=()=>switchPatch(key)
   results.append(button)
  }
 }
 if(!results.children.length)libraryNote('No matching patches')
}
async function switchPatch(key){
 if(switching)return
 if(key===loadedPatch){library.close();return}
 if(arming||recording||saving){libraryNote('Finish recording before switching patches.');return}
 switching=true
 query.disabled=true
 libraryNote('Opening patch…')
 try{
  const response=await fetch('/patches',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({patch:key})})
  if(!response.ok)throw Error(response.status===409?'Finish recording before switching patches.':'Could not open patch. Check the patch files.')
  location.reload()
 }catch(err){
  switching=false
  query.disabled=false
  libraryNote(err.message)
 }
}
menu.onclick=async()=>{
 showSync(false)
 query.value=''
 entries=[]
 library.showModal()
 query.focus()
 libraryNote('Reading patches…')
 try{
  const response=await fetch('/patches')
  if(!response.ok)throw Error()
  entries=await response.json()
  filterPatches()
 }catch{libraryNote('Could not read the patch folders.')}
}
query.oninput=filterPatches
$('#closeLibrary').onclick=()=>library.close()
library.onclick=e=>{if(e.target===library){const r=library.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)library.close()}}
window.addEventListener('keydown',e=>{
 if(!library.open&&e.target!==menu)return
 e.stopImmediatePropagation()
 if(!library.open)return
 const rows=[...results.querySelectorAll('button')]
 if(e.key==='Enter'&&e.target===query){e.preventDefault();rows[0]?.click()}
 if(e.key==='ArrowDown'||e.key==='ArrowUp'){
  e.preventDefault()
  const i=rows.indexOf(document.activeElement)
  if(e.key==='ArrowUp'&&i===0)query.focus()
  else rows[i<0?(e.key==='ArrowDown'?0:rows.length-1):Math.min(rows.length-1,i+(e.key==='ArrowDown'?1:-1))]?.focus()
 }
},true)

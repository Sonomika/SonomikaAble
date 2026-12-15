document.fonts.load('400 16px "IBM Plex Mono"')
const $=q=>document.querySelector(q),c=$('canvas'),screenCtx=c.getContext('2d'),source=document.createElement('canvas'),g=source.getContext('2d'),bar=$('#rail input'),rewind=$('#rewind'),play=$('#play'),meters=document.querySelectorAll('i')
let recording=false,arming=false,passInfo=null,endTimer
let s={},stamp=0,drag=false,busy=false,error=0,w,h
function resize(){if(recording)return;let d=Math.min(devicePixelRatio,1.6);let rect=stage.getBoundingClientRect();w=source.width=c.width=Math.round(rect.width*d);h=source.height=c.height=Math.round(rect.height*d)}
const stage=$('main'),ratios=document.querySelectorAll('#ratios button')
new ResizeObserver(resize).observe(stage)
const rec=$('#record'),notice=$('#notice'),recordTitle=rec.title,recordTime=$('#recordTime')
const syncOffset=$('#syncOffset'),syncToggle=$('#syncToggle'),syncPanel=$('#syncPanel')
function showSync(open){
 if(open&&!syncPanel.open)syncPanel.showModal()
 if(!open&&syncPanel.open)syncPanel.close()
 syncToggle.setAttribute('aria-expanded',String(open))
}
function setSync(value,save=false){
 syncOffset.value=value??-80
 const ms=+syncOffset.value
 const text=(ms>0?'+':ms<0?'−':'')+Math.abs(ms)+' ms'
 $('#syncValue').textContent=text
 syncOffset.setAttribute('aria-valuetext',text)
 syncToggle.title='Options · Audio sync '+text
 if(save)localStorage.setItem('interlock-audio-offset',syncOffset.value)
}
setSync(localStorage.getItem('interlock-audio-offset'))
syncToggle.onclick=()=>showSync(true)
$('#closeOptions').onclick=()=>showSync(false)
syncPanel.onclose=()=>syncToggle.setAttribute('aria-expanded','false')
syncPanel.onclick=e=>{
 if(e.target!==syncPanel)return
 const r=syncPanel.getBoundingClientRect()
 if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)showSync(false)
}
syncOffset.oninput=()=>setSync(syncOffset.value,true)
$('#syncDefault').onclick=()=>setSync(-80,true)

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
 rec.classList.remove('running');recordTime.textContent='';rec.ariaLabel='Record';rec.title=recordTitle;rec.disabled=false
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
 rec.disabled=true;rec.ariaLabel='Saving recording'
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
 rec.disabled=true;rec.ariaLabel='Starting recording';notice.textContent='Starting one pass from the beginning…'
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
  rec.classList.add('running');rec.ariaLabel=rec.title='Stop recording';rec.disabled=false
  notice.textContent=message
  let ticks=0
  function clock(){
   const t=Math.floor((performance.now()-started)/1000)
   recordTime.textContent=String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0')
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
let seekTarget=null,seekDeadline=0,meterDeadline=0
function updateTransport(data){
 if(loadedPatch&&data.activePatch&&loadedPatch!==data.activePatch&&!recording&&!arming&&!saving){
  if(!switching){switching=true;location.reload()}
  return
 }
 const now=performance.now()
 // Live sometimes returns its previous playhead for one poll after a seek.
 if(seekTarget!==null){
  const tolerance=data.playing?2:.04
  if(now<seekDeadline&&(!Number.isFinite(data.beat)||Math.abs(data.beat-seekTarget)>tolerance))return
  seekTarget=null
  meterDeadline=now+360
 }
 if(!s.playing||!data.playing||s.beat!==data.beat)lastMovement=now
 s=data
 syncCues(data.locators||[],timelineEnd(data))
 stamp=now
 checkPass(now,data)
}
async function poll(){
 let t=performance.now()
 try{let data=await (await fetch('/state')).json();if(!busy&&!arming&&t>=stamp)updateTransport(data)}catch{if(!busy&&!arming&&t>=stamp)s={}}
 setTimeout(poll,s.playing?50:180)
}
if(location.protocol!=='file:'&&!new URLSearchParams(location.search).has('demo'))poll()
// Position is measured in quarter notes by the Live transport.
const cueLane=$('#cues'),cueTip=$('#cueTip'),currentCue=$('#currentCue')
let cueData=[],cueKey='',cueEnd=0,activeCue=null,lockedCues=false
const loopButton=$('#markerLoop')
function timelineEnd(data){
 const end=data.songLength||data.end||240
 const last=data.locators?.at(-1)
 return last?.time>0&&last.time<=end&&/^(?:\d+\s*-\s*)?end$/i.test(last.name.trim())?last.time:end
}
function pairAt(beat){
 const i=s.locators?.findLastIndex(c=>c.time<=beat)
 return i>=0&&s.locators[i+1]?.time<=timelineEnd(s)?s.locators[i]:null
}
function selectBeat(beat){
 const cue=s.loop&&pairAt(beat)
 if(cue)return send('loop_jump',beat)
 return send('seek',beat)
}
loopButton.onclick=()=>{
 if(loopButton.disabled||busy||drag||recording||saving||arming||s.record)return
 const cue=pairAt(phase??s.beat)
 if(s.loop)send('loop_off')
 else if(cue)send('loop_on',cue.time)
}
let loopMark=null
function displayLoop(beat,locked){
 const cue=pairAt(beat)
 loopButton.disabled=locked||(!s.loop&&!cue)
 const pressed=String(!!s.loop)
 if(loopButton.getAttribute('aria-pressed')!==pressed)loopButton.setAttribute('aria-pressed',pressed)
 const title=s.loop?'Disable loop':cue?'Loop '+cue.name:'Select a section between two markers'
 if(loopButton.title!==title)loopButton.title=title
 const marker=s.loop?cueLane.children[cueData.findIndex(c=>c.time===s.start)]||null:null
 if(loopMark!==marker){
  loopMark?.classList.remove('inLoop')
  marker?.classList.add('inLoop')
  loopMark=marker
 }
}
function syncCues(rows,end){
 const key=JSON.stringify(rows)
 if(key===cueKey&&cueEnd===end)return
 cueKey=key;cueEnd=end;activeCue=null;currentCue.textContent=''
 cueTip.hidden=true
 cueData=rows.filter(c=>Number.isFinite(c.time)&&c.time>=0&&c.time<end)
 const group=document.createDocumentFragment()
 cueData.forEach((cue,i)=>{
  const node=document.createElement('button')
  const next=cueData[i+1]?.time??end
  const label=cue.name||'Locator '+(i+1)
  node.textContent=label.replace(/^\d+\s+-\s+/,'')||label
  node.setAttribute('aria-label',label)
  node.style.left=100*cue.time/end+'%'
  node.style.width=100*(next-cue.time)/end+'%'
  node.disabled=lockedCues
  node.onpointerenter=node.onfocus=()=>{
   cueTip.textContent=label;cueTip.hidden=false
   cueTip.style.left=Math.max(0,Math.min(node.getBoundingClientRect().left,innerWidth-cueTip.offsetWidth))+'px'
  }
  node.onpointerleave=node.onblur=()=>cueTip.hidden=true
  node.onclick=()=>{
   if(busy||recording||arming||saving||s.record||drag||!s.levels)return
   preview=phase=null
   selectBeat(cue.time)
  }
  group.append(node)
 })
 cueLane.replaceChildren(group)
}
function followCue(beat,locked){
 if(locked!==lockedCues){
  lockedCues=locked
  for(const node of cueLane.children)node.disabled=locked
 }
 const i=cueData.findLastIndex(c=>c.time<=beat)
 const node=cueLane.children[i]||null
 if(node===activeCue)return
 activeCue?.removeAttribute('aria-current')
 activeCue=node
 node?.setAttribute('aria-current','true')
 currentCue.textContent=node?.getAttribute('aria-label')||''
}
const ruler=$('#ruler'),counter=$('#counter')
let rulerKey=''
function showPosition(beat,end){
 displayLoop(beat,play.disabled||saving||drag)
 followCue(beat,play.disabled||saving||drag)
 const numerator=s.numerator||4,denominator=s.denominator||4
 const beatUnit=4/denominator,measure=numerator*beatUnit
 const bars=end/measure,step=bars>64?8:bars>24?4:1
 const position=Math.floor(beat/measure)
 const within=beat-position*measure
 const text=[position+1,Math.floor(within/beatUnit)+1,Math.floor((within%beatUnit)*4)+1].join(' . ')
 if(counter.textContent!==text)counter.textContent=text
 const key=[end,measure,innerWidth].join('/')
 if(key===rulerKey||!(bars>0))return
 rulerKey=key
 const marks=document.createDocumentFragment()
 const stride=Math.max(1,Math.ceil(bars/step/512))
 const skip=Math.max(1,Math.ceil(39*bars/(step*stride*Math.max(240,innerWidth-32))))
 for(let n=0;n*step*stride<bars;n++){
  const tick=document.createElement('span'),offset=n*step*stride
  tick.style.left=offset/bars*100+'%'
  if(n%skip===0)tick.textContent=offset+1
  marks.append(tick)
 }
 ruler.replaceChildren(marks)
}
async function send(op,beat){
 busy=true
 stopping=op==='pause'
 if(op==='seek'||op==='loop_jump'){
  preview=phase=null
  seekTarget=beat;seekDeadline=performance.now()+650
 }else seekTarget=null
 try{let r=await fetch('/transport',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,beat})});if(!r.ok)throw Error();updateTransport(await r.json())}catch{seekTarget=null;error=performance.now()+2000}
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
bar.oninput=()=>drag=true;bar.onchange=()=>selectBeat(+bar.value);bar.onpointercancel=()=>drag=false
rewind.onclick=()=>{
 if(busy||arming||recording||saving||s.record||drag)return
 preview=phase=null
 send('seek',s.loop?s.start:0)
}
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

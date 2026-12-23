import {locate,type Action} from '../src/input.ts'
const {send,listen}=window.span
const video=document.querySelector('video')!
const stats=document.getElementById('stats')!
const pc=new RTCPeerConnection({iceServers:[]})
let stream:MediaStream|undefined, sender=false, started=false
let prevBytes=0,prevTime=0
const stop=(reason='')=>send('stop',reason)
document.getElementById('stop')!.onclick=()=>stop()
pc.onconnectionstatechange=()=>{
  if(['failed','disconnected','closed'].includes(pc.connectionState))stop('Stream disconnected')
}
pc.ontrack=event=>{
  video.srcObject=event.streams[0]
  video.play().catch(()=>{stats.textContent='Click to play audio'})
}
video.onclick=()=>{void video.play()}
window.onpagehide=()=>{stream?.getTracks().forEach(t=>t.stop());pc.close()}
async function negotiate(){
  const desc=sender?await pc.createOffer():await pc.createAnswer()
  pc.onicegatheringstatechange=()=>{
    if(pc.iceGatheringState==='complete')send('signal',pc.localDescription!.toJSON())
  }
  await pc.setLocalDescription(desc)
}
async function start(data:any){
  if(started)return
  started=true
  sender=data.sender
  if(sender){
    if(data.synthetic){
      const canvas=document.createElement('canvas')
      canvas.width=1920;canvas.height=1080
      const ctx=canvas.getContext('2d')!
      const draw=()=>{ctx.fillStyle='#17372e';ctx.fillRect(0,0,1920,1080);ctx.fillStyle='#8eff81'
        ctx.fillRect(performance.now()/3%1800,100,100,880);requestAnimationFrame(draw)}
      draw();stream=canvas.captureStream(60)
    }else{
      stream=await navigator.mediaDevices.getDisplayMedia({
        video:{width:{ideal:3840,max:4096},height:{ideal:2160,max:2160},frameRate:{ideal:60,max:60}},audio:data.audio})
    }
    if(data.audio&&!stream.getAudioTracks().length)send('warning','System audio unavailable. Sharing video only.')
    for(const track of stream.getTracks()){
      track.onended=()=>stop('Capture ended')
      if(track.kind==='video')track.contentHint='detail'
      const tx=pc.addTransceiver(track,{direction:'sendonly',streams:[stream]})
      if(track.kind==='video'){
        const codecs=RTCRtpSender.getCapabilities('video')?.codecs??[]
        if(codecs.some(c=>c.mimeType==='video/H264'))tx.setCodecPreferences(
          codecs.sort((a,b)=>Number(b.mimeType==='video/H264')-Number(a.mimeType==='video/H264')))
      }
    }
    await negotiate()
  }
}
listen(async(op,data)=>{
  try{
    if(op==='start')await start(data)
    if(op==='signal'){
      await pc.setRemoteDescription(data)
      if(!sender)await negotiate()
    }
    if(op==='pause')for(const t of stream?.getVideoTracks()??[])t.enabled=!data
    if(op==='end'){stream?.getTracks().forEach(t=>t.stop());pc.close()}
  }catch(e){stop('Media error • '+(e as Error).name+' • Check capture permission and reopen the window.')}
})
setInterval(async()=>{
  if(pc.connectionState!=='connected')return
  const report=await pc.getStats()
  const metric:Record<string,number|string>={}
  report.forEach(r=>{
    if(r.type==='candidate-pair'&&r.state==='succeeded'&&r.nominated)metric.rtt=Math.round(1000*r.currentRoundTripTime)
    if(r.type!==(sender?'outbound-rtp':'inbound-rtp')||r.kind!=='video')return
    const bytes=r.bytesSent??r.bytesReceived
    metric.mbps=prevTime?+((bytes-prevBytes)*.008/(r.timestamp-prevTime)).toFixed(2):0
    prevTime=r.timestamp;prevBytes=bytes
    metric.fps=r.framesPerSecond??0
    metric.frames=r.framesDecoded??r.framesEncoded??0
    metric.size=(r.frameWidth??0)+'×'+(r.frameHeight??0)
    metric.codec=report.get(r.codecId)?.mimeType??''
    metric.engine=r.encoderImplementation??r.decoderImplementation??'unknown'
    metric.dropped=r.framesDropped??0
  })
  stats.textContent=metric.size+' · '+metric.fps+' fps · '+metric.mbps+' Mbps · '+(metric.rtt??'–')+' ms RTT'
  send('metrics',metric)
},1000)
function input(a:Action){if(!sender)send('input',a)}
for(const type of ['down','move','up'] as const)video.addEventListener('pointer'+type,e=>{
  const event=e as PointerEvent
  const p=locate({x:event.clientX,y:event.clientY},video.getBoundingClientRect(),video.videoWidth,video.videoHeight,!!event.buttons||type==='up')
  if(!p)return
  if(type==='down')video.setPointerCapture(event.pointerId)
  input({...p,type,button:type==='move'?0:event.button})
})
video.onwheel=e=>{
  e.preventDefault()
  const p=locate({x:e.clientX,y:e.clientY},video.getBoundingClientRect(),video.videoWidth,video.videoHeight)
  if(p)input({...p,type:'wheel',dx:e.deltaX,dy:e.deltaY})
}
video.oncontextmenu=e=>e.preventDefault()
window.onblur=video.onpointercancel=()=>input({type:'reset'})
window.onkeydown=window.onkeyup=e=>{
  if(e.code==='Escape'&&e.shiftKey&&e.ctrlKey){stop();return}
  e.preventDefault()
  input({type:'key',code:e.code,down:e.type==='keydown'})
}
send('ready')

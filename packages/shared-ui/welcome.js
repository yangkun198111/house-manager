// Android cold start only. Never block session restoration or replay after rotation.
;(() => {
 const motion=matchMedia('(prefers-reduced-motion: reduce)')
 if(!window.HouseBridge?.takeWelcome?.() || motion.matches || document.hidden)return
 const canvas=document.createElement('canvas')
 canvas.id='houseWelcome'
 canvas.setAttribute('aria-hidden','true')
 const g=canvas.getContext('2d',{alpha:false})
 if(!g)return
const tau=2*Math.PI,{sin,cos,pow}=Math
let seed=333,W,H,scale
const rand=()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
function resize(){
 const w=canvas.clientWidth,h=canvas.clientHeight
 if(!w||!h)return
 const d=Math.min(devicePixelRatio,2,1920/Math.max(w,h))
 canvas.width=Math.round(w*d);canvas.height=Math.round(h*d)
 scale=Math.min(canvas.width,canvas.height,540*d)/390
 W=canvas.width/scale;H=canvas.height/scale
 g.setTransform(scale,0,0,scale,canvas.width/2,canvas.height/2+11*scale)
}
function ease(t){t=Math.max(0,Math.min(1,t));return t*t*(3-2*t)}
const ramp=(t,a,b)=>ease((t-a)/(b-a))
function glow(r,x,y,c){let grad=g.createRadialGradient(x,y,0,x,y,r);grad.addColorStop(0,c);grad.addColorStop(1,'rgba(82,43,8,0)');g.fillStyle=grad;g.fillRect(x-r,y-r,r*2,r*2)}
const dust=[]
function particle(x,y,u,nx,ny,kind){
 const a=Math.atan2(y,x)+.17*(rand()-.5),d=75+220*rand(),v=rand()
 dust.push({x,y,u,nx,ny,kind,a,d,v,b:rand(),c:rand(),z:rand()*2-1})
}
function build(){
 const path=document.createElementNS('http://www.w3.org/2000/svg','path')
 path.setAttribute('d','M0 -124 Q5 -124 13 -118 L69 -75 L69 -94 Q69 -99 75 -99 L88 -99 Q94 -99 94 -93 L94 -56 L137 -23 Q144 -16 135 -16 L108 -16 L108 83 Q108 102 89 102 L-89 102 Q-108 102 -108 83 L-108 -16 L-135 -16 Q-144 -16 -137 -23 L-13 -118 Q-5 -124 0 -124Z')
 const len=path.getTotalLength()
 for(let i=0;i<900;i++){
  const s=len*i/900,p=path.getPointAtLength(s),q=path.getPointAtLength((s+1)%len)
  for(let j=0;j<7;j++)particle(p.x,p.y,tau*i/900,p.y-q.y,q.x-p.x,0)
 }
}
function frame(t){
 const phase=(t<1.57?t*1.37/1.57:t-.2)*tau/4.4
 g.globalCompositeOperation='source-over';g.globalAlpha=1;g.fillStyle='#0d0805';g.fillRect(-W/2-1,-H/2-12,W+2,H+24)
 const form=ramp(t,0,1.68)
 g.globalAlpha=.52+form*.48;glow(247,0,-5,'#402006');glow(134,0,0,'#2c1707')
 g.globalCompositeOperation='lighter'
 for(let i=0;i<200;i++){
  const {b,c,z}=dust[i];g.fillStyle='#ffd35e';g.globalAlpha=(.12+.2*b)*(.65+.35*sin(phase*3+c*9));g.fillRect(z*W/2,(c-.5)*H+9*sin(phase+b*6),b+.15,b+.15)
 }
 for(let i=0;i<dust.length;i++){
  const {x,y,u,nx,ny,kind,a,d,v,b,c,z}=dust[i]
  const delay=.32*b+.11*kind
  const free=1-ramp(t,.04+delay,1.25+delay)
  const wave=u*6+phase*2
  const offset=kind?0:(3.7*sin(wave+z*2.4)+z*3.7+1.4*cos(u*13-phase*3)+.8*(c-.5))*(1+free*1.4)
  const dx=dust[i].sx*W*1.045-x+8*sin(phase*2+a*3),dy=dust[i].sy*H*1.045-11-y+10*cos(phase*2+d)
  const bend=(1-free)*(.85+.4*z+.18*sin(phase))
  const cs=free*cos(bend),sn=free*sin(bend)
  const px=x+offset*nx+cs*dx-sn*dy,py=y+offset*ny+sn*dx+cs*dy
  if(Math.abs(px)>W/2+2||Math.abs(py)>H*.54)continue
  const hot=kind?.4:pow(.5+.5*cos(wave+z*2.4),6)
  const size=(kind?.55+.22*v:.68+.72*v+.22*hot)+free*.22
  g.globalAlpha=(kind?.28+.28*v:.16+.4*b+.28*hot)*(1-.48*free)
  g.fillStyle=kind===2?'#ffe6b2':kind===1?'#ffbb3d':i%5===0?'#fff7df':i%3===0?'#ffab2e':'#ffd35e'
  g.fillRect(px,py,size,size)
 }
 g.globalAlpha=1
}
let request,start,timeout
function finish(){
 cancelAnimationFrame(request)
 clearTimeout(timeout)
 window.removeEventListener('resize',resize)
 document.removeEventListener('visibilitychange',finish)
 motion.removeListener(finish)
 canvas.remove()
}
function play(now){
 if(start===undefined)start=now
 const elapsed=now-start
 if(elapsed>=2100 || document.hidden || motion.matches)return finish()
 frame(elapsed/1000)
 if(elapsed>1840)canvas.style.opacity=String((2100-elapsed)/260)
 request=requestAnimationFrame(play)
}
build()
for(const p of dust){p.sx=rand()-.5;p.sy=rand()-.5}
canvas.addEventListener('click',finish)
window.addEventListener('resize',resize)
document.addEventListener('visibilitychange',finish)
motion.addListener(finish)
document.body.appendChild(canvas)
timeout=setTimeout(finish,2500)
resize()
request=requestAnimationFrame(play)
})()

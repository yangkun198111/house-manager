const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
 const b=await chromium.launch({channel:'chrome'})
 try{
 const p=await b.newPage({serviceWorkers:"block"})
 const errors=[]
 p.on("pageerror",e=>errors.push(e.message))
 await p.addInitScript(()=>{
   window.HouseBridge={takeWelcome:()=>true,call:()=>null}
   const raf=window.requestAnimationFrame.bind(window)
   let n=0
   window.requestAnimationFrame=f=>f.name==='play'?(n++===0?raf(()=>f(0)):n===2?raf(()=>f(900)):(window.nextFrame=f,0)):raf(f)
 })
 await p.route('**/*',r=>{
 const file=new URL(r.request().url()).pathname.slice(1)
 return ['index.html','app.js','style.css'].includes(file)?r.fulfill({path:'dist/'+file}):r.abort()
 })
 for(const [width,height] of [[360,800],[412,915],[800,360],[768,1024]]){
 await p.setViewportSize({width,height});await p.goto('http://localhost:38972/index.html')
 await p.waitForFunction(()=>!!window.nextFrame,null,{timeout:4000})
 const c=p.locator('#houseWelcome')
 assert.deepEqual(await c.boundingBox(),{x:0,y:0,width,height})
 const rect=await c.evaluate(el=>{
 const {width:w,height:h}=el,d=el.getContext('2d').getImageData(0,0,w,h).data
 let l=w,r=0,t=h,b=0
 for(let i=0;i<w*h;i++)if(d[i*4]>180){let x=i%w,y=Math.floor(i/w);l=Math.min(l,x);r=Math.max(r,x);t=Math.min(t,y);b=Math.max(b,y)}
 return [l,r,t,b,(r-l)/(b-t)]
 })
 console.log(width,height,rect);assert(rect[4]>1.13&&rect[4]<1.34)
 if(width===360)await p.screenshot({path:'../欢迎页预览/应用欢迎页.png'})
 if(width===412)await c.click()
 else await p.evaluate(()=>window.nextFrame(3010))
 assert.equal(await c.count(),0)
 }
 assert.deepEqual(errors,[])
 console.log('PASS')
 }finally{await b.close()}
})()

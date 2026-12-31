const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
 const b=await chromium.launch({channel:'chrome'})
 try{
 const p=await b.newPage({serviceWorkers:"block",viewport:{width:360,height:800}})
 await p.route("**/*",r=>{
 const file=new URL(r.request().url()).pathname.slice(1)
 return ["index.html","app.js","style.css"].includes(file)?r.fulfill({path:"dist/"+file}):r.abort()
 })
 await p.goto("http://localhost:38972/index.html")
 await p.evaluate(async()=>{
 sync=async()=>{};reminders=()=>{}
 const first=uid(),second=uid()
 const current={username:"lee",email:"lee@example.test",account_id:uid(),current:second,
 books:[{id:first,name:"我的账本",role:"owner"},{id:second,name:"lee的房源",role:"owner"}]}
 await switchTo(current);page=4;render()
 bins.set(session,[])
 bookDetails.set(session,[{id:first,houses:0,name:"我的账本"},{id:second,houses:125,name:"lee的房源"}])
 manageBooks()
 })
 await p.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect.getTiming().iterations!==Infinity).map(a=>a.finished)))
 for(const width of [320,360,390,430]){
 await p.setViewportSize({width,height:width*2.2|0})
 const items=await p.locator('.bookGroup article').evaluateAll(rows=>rows.map(r=>{
 const a=r.querySelector('.bookDanger').getBoundingClientRect(),b=r.querySelector('.bookActions').getBoundingClientRect()
 return {text:r.querySelector('small').innerText,ok:a.width>0&&a.height>0&&a.right<=b.left+1&&b.right<=innerWidth&&r.scrollWidth<=r.clientWidth+1}
 }))
 console.log(width,JSON.stringify(items))
 if(width===360)await p.screenshot({path:'../同名物业管理预览.png'})
 assert.equal(items.length,2);assert(items.every(x=>x.ok));assert.notEqual(items[0].text,items[1].text)
 }
 await p.locator('.bookDanger').first().click()
 await p.getByText(/0 套房源/).waitFor({timeout:3000})
 console.log("PASS")
 }finally{await b.close()}
})()

const {chromium}=require("playwright"),assert=require("node:assert/strict")
;(async()=>{
 const browser=await chromium.launch({channel:'chrome'})
 try{
 const p=await browser.newPage({serviceWorkers:"block",viewport:{width:390,height:844}})
 await p.route("**/*",r=>{
 const file=new URL(r.request().url()).pathname.slice(1)
 return ["index.html","app.js","style.css"].includes(file)?r.fulfill({path:"dist/"+file}):r.abort()
 })
 await p.goto("http://localhost:38972/index.html")
 await p.evaluate(async()=>{
 sync=async()=>{};reminders=()=>{}
 const first=uid(),second=uid()
 const current={username:"lee",email:"lee@example.test",account_id:uid(),current:second,
 books:[{id:first,name:"滨江公寓",role:"owner"},{id:second,name:"阳光花园",role:"owner"}]}
 await switchTo(current);firstLoad=false
 const db=structuredClone(state.db)
 for(let i=0;i<12;i++){
  const h={uuid:uid(),name:'阳光花园',room_no:(1+Math.floor(i/4))+'栋 '+(301+i),base_rent_cents:240000+i*10000}
  db.houses.push(h)
  if(i%4===2)continue
  const tenant={uuid:uid(),name:['林女士','张先生','陈先生','许女士','李先生'][i%5]}
  db.tenants.push(tenant)
  db.contracts.push({uuid:uid(),house_id:h.uuid,tenant_id:tenant.uuid,status:'active',pay_cycle:1,start_date:'2026-01-01',end_date:'2031-01-01',next_due_date:'2030-10-01',rent_cents:h.base_rent_cents,deposit_cents:0})
 }
 state={...state,db};render()
 })
 for(const width of [320,360,390,430,740]){
 await p.setViewportSize({width,height:width===740?360:Math.round(width*2.16)})
 const sizes=await p.evaluate(()=>['.overview','.propertySearch #search','.propertySearch button.primary','.balance strong','.stock','.balanceValue'].map(s=>{const el=document.querySelector(s),r=el.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height),getComputedStyle(el).fontSize]}))
 console.log(width,JSON.stringify(sizes))
 if(process.argv[2])continue
 const icon=p.getByRole("button",{name:"切换物业",exact:true})
 assert.equal(await icon.count(),1)
 assert.equal(await icon.innerText(),"")
 const pos=await icon.boundingBox(),eye=await p.locator('header .privacy').boundingBox()
 assert.equal(pos.x+pos.width,eye.x)
 assert(pos.width>=44&&pos.height>=44)
 assert(pos.x>=(await p.locator('header h1').evaluate(el=>el.getBoundingClientRect().right))-1)
 assert.equal(sizes[1][1],sizes[2][1])
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
 if(width===390)await p.screenshot({path:'../首页物业切换.png'})
 await p.locator('header .privacy').click()
 await p.getByRole("button",{name:"显示房源信息",exact:true}).click()
 assert.equal(await icon.count(),1)
 }
 }finally{await browser.close()}
})()

const {chromium}=require('playwright'),assert=require('node:assert/strict')
async function main(){
 const b=await chromium.launch({channel:'chrome',headless:true})
 try{
 const owner={account_id:crypto.randomUUID(),workspace_id:crypto.randomUUID()},pass=crypto.randomUUID()
 async function open(){
  const p=await b.newPage({serviceWorkers:'block'})
  await p.route('**/*',r=>{const file=new URL(r.request().url()).pathname.slice(1);return ['index.html','app.js','style.css'].includes(file)?r.fulfill({path:'dist/'+file}):r.abort()})
  await p.goto('http://localhost:38973/index.html')
  await p.evaluate(async o=>{
   sync=async()=>{};reminders=()=>{}
   await switchTo({account_id:o.account_id,current:o.workspace_id,books:[{id:o.workspace_id,role:'owner',name:'QA'}],username:'QA'})
  },owner)
  return p
 }
 const old=await open(),fresh=await open()
 const enc=await old.evaluate(async password=>{
  const h=uid(),t=uid(),c=uid(),day='2026-01-01'
  const db=apply(empty(),[
    ['houses',{uuid:h,name:'QA',room_no:'101',address:'',area:'',meter_info:'',remark:'',base_rent_cents:50000,deposit_cents:0}],
    ['tenants',{uuid:t,name:'TesterQA',phone:'123456',id_card:'QA123',remark:''}],
    ['contracts',{uuid:c,house_id:h,tenant_id:t,status:'active',start_date:day,end_date:'2028-01-01',next_due_date:'2026-02-01',pay_cycle:1,rent_cents:50000,deposit_cents:90000}],
    ['rent_records',{uuid:uid(),contract_id:c,period_start:day,period_end:'2026-01-31',paid_at:day,amount_cents:50000,remark:'周期收租'}],
    ...[['receive',90000],['deduct',2500],['refund',10000]].map(([kind,amount_cents])=>['deposit_records',{uuid:uid(),contract_id:c,paid_at:day,amount_cents,kind,remark:''}])
  ],Date.now())
  await save({...state,db,utilities:{[h]:await utilityCipher(scope,h,{mode:'full',water:{account:'W-QA',password:'test-only'}},true)}})
  localStorage.setItem(privacyKey(),'1');render()
  if(main.innerText.includes('TesterQA'))throw Error('mask')
  depositEntry(c,'deduct')
  const f=modal.querySelector('form');f.elements.amount.value='775.01';f.requestSubmit()
  await transactions;await writes
  if(state.diagnostic?.attempt[0].amount!==77501||state.diagnostic.attempt[0].before.balance!==77500||depositSummary(state.db).balance!==77500)throw Error('snapshot')
  modal.close()
  return protectLedger(scope,backupPrivacy(state),password)
 },pass)
 console.log('PASS 2.3 overdraw HTML snapshot; source privacy mask')
 const corrupted=JSON.parse(enc),bytes=Buffer.from(corrupted.data,'base64')
 bytes[Math.floor(bytes.length/2)]^=1;corrupted.data=bytes.toString('base64')
 for(const [data,pwd] of [[enc,'invalid-password'],[JSON.stringify(corrupted),pass]]){
  const result=await old.evaluate(async([text,password])=>{
   const k=partition(scope),before=JSON.stringify([state,await storage.get(k)])
   await importData(text)
   const form=modal.querySelector('form');form.elements.pass.value=password
   await form.onsubmit({preventDefault(){},target:form})
   const error=modal.querySelector('.error').innerText
   modal.close()
   return [error,before===JSON.stringify([state,await storage.get(k)])]
  },[data,pwd])
  assert.match(result[0],/密码错误或备份已损坏/);assert(result[1])
 }
 console.log('PASS 3.1 wrong password and modified ciphertext rejected, state and persisted ledger unchanged')
 const report=await fresh.evaluate(async([text,password])=>{
  await importData(text)
  const submit=async()=>{const form=modal.querySelector('form');await form.onsubmit({preventDefault(){},target:form});if(modal.open&&modal.querySelector('.error').textContent)throw Error(modal.querySelector('.error').textContent)}
  modal.querySelector('form').elements.pass.value=password;await submit();await submit()
  const h=state.db.houses[0].uuid,secret=await utilityCipher(scope,h,state.utilities[h],false)
  const stamp=await tableScope(scope),book=makeWorkbook(state,stamp).book
  const sheet=book.Sheets['在租'],headers=[XLSX.utils.sheet_to_json(sheet,{header:1})[0]]
  for(const last of ['G','H','M']){
   sheet["!ref"]=sheet["!ref"].replace(/:[A-Z]+/,':'+last)
   let refused=false
   try{workbookPlan(XLSX.write(book,{type:"array",bookType:"xlsx"}),stamp,state)}catch(e){refused=e.message.includes("列数")}
   if(!refused)throw Error("legacy format accepted")
  }
  const maskedOnRestore=masked(),nameVisible=main.innerText.includes('TesterQA')
  localStorage.setItem(privacyKey(),'1');render()
  const hidden=!main.innerText.includes('TesterQA')
  session.books[0].role='member';session.books[0].rights=[]
  let denied=false;try{secureDialog()}catch{denied=true}
  return {rent:propertyStats(state.db,localDay()).rent.all,balance:depositSummary(state.db).balance,secret:secret.water.account==='W-QA'&&secret.water.password==='test-only',headers,maskedOnRestore,nameVisible,hidden,denied,bonds:allowed('bonds')}
 },[enc,pass])
 console.log(JSON.stringify(report))
 assert.equal(report.rent,50000);assert.equal(report.balance,77500);assert(report.maskedOnRestore&&!report.nameVisible);assert(report.secret&&report.denied&&report.hidden&&!report.bonds)
 assert.deepEqual(report.headers.map(h=>h.length),[14])
 }finally{await b.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})

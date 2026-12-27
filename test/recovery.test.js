import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {database} from "../scripts/database.js";
import {recoveryCopy} from "../scripts/recovery.mjs";
import worker from "../apps/workers/index.js";
test("隔离数据库备份和恢复演练，完整保留账本及认证数据，拒绝覆盖现有数据库",async()=>{
 const folder=mkdtempSync(join(tmpdir(),"hm-recovery-"));
 try{
  const paths=["source.db","backup.db","restored.db"].map(n=>join(folder,n));
  const source=database(paths[0]), mail=[];
  const env={DB:source,OTP_SECRET:crypto.randomUUID(),deliver:async(a,p,c)=>mail.push(c),observe:()=>{}};
  const call=async(path,body,token="",target=env)=>{
   const response=await worker.fetch(new Request("https://example.org/api/"+path,{method:"POST",headers:{Authorization:"Bearer "+token},body:JSON.stringify(body)}),target);
   assert.equal(response.status,200);
   return response.json();
  };
  const account="backup-fixture@example.org",password="dummy-password";
  await call("send-code",{account,purpose:"register"});
  const session=await call("register",{account,password,otp:mail.at(-1)});
  const scope={account_id:session.account_id,workspace_id:session.books[0].id};
  const house={uuid:crypto.randomUUID(),name:"备份测试房源",address:"",area:"",base_rent_cents:10000,deposit_cents:5000,meter_info:"",remark:""};
  await call(scope.workspace_id+"/sync",{...scope,cursor:0,clock:Date.now(),op:{...scope,op_id:crypto.randomUUID(),changes:[["houses",house]]}},session.access_token);
  assert.equal((await recoveryCopy(paths[0],paths[1])).version,8);
  await assert.rejects(recoveryCopy(paths[1],paths[0]),/全新/);
  assert.equal((await recoveryCopy(paths[1],paths[2])).version,8);
  const recovered=database(paths[2]);
  try{
   const data=await call(scope.workspace_id+"/sync",{...scope,cursor:0,clock:Date.now()},session.access_token,{...env,DB:recovered});
   assert.equal(data.db.houses[0].name,house.name);
   assert.equal(data.db.houses[0].uuid,house.uuid);
   assert.equal(data.rev,1);
  }finally{recovered.db.close();source.db.close();}
 }finally{rmSync(folder,{recursive:true,force:true});}
});

test("旧版 005 数据库原地升级至 008 保留原有账本，不自动生成押金记录",async()=>{
  const folder=mkdtempSync(join(tmpdir(),"hm-upgrade-"));
  const file=join(folder,"legacy.db");
  try {
    const old=database(file), mail=[];
    const env={DB:old,OTP_SECRET:crypto.randomUUID(),deliver:async(a,p,c)=>mail.push(c),observe:()=>{}};
    const post=async(path,b,token="")=>{
      const r=await worker.fetch(new Request("https://example.org/api/"+path,{method:"POST",body:JSON.stringify(b),headers:{Authorization:"Bearer "+token}}),env);
      assert.equal(r.status,200);return r.json();
    };
    await post("send-code",{account:"upgrade-fixture@example.org",purpose:"register"});
    const before=await post("register",{account:"upgrade-fixture@example.org",password:"dummy-password",otp:mail.at(-1)});
    old.db.exec("DROP TABLE deposit_records; DROP TABLE auth_attempts; PRAGMA user_version=5");
    old.db.close();
    const upgraded=database(file);
    try{
      env.DB=upgraded;
      const scope={account_id:before.account_id,workspace_id:before.books[0].id};
      const result=await post(scope.workspace_id+"/sync",{...scope,clock:Date.now(),cursor:0},before.access_token);
      assert.equal(result.books[0].id,scope.workspace_id);
      assert.deepEqual(result.db.deposit_records,[]);
      assert.equal(upgraded.db.prepare("PRAGMA user_version").get().user_version,8);
    }finally{upgraded.db.close();}
  }finally{rmSync(folder,{recursive:true,force:true});}
});

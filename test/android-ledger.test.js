import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const src=readFileSync("packages/shared-ui/store.js","utf8");
const make=Function("bridge","check","uid","window",`
  const epoch=1,native=true;
  ${src.slice(src.indexOf("const nativeParts="),src.indexOf("async function post("))}
  return storage;
`);
test("Android 大账本兼容原分片，切换索引失败保留原账本，缺失分片拒绝还原",async()=>{
 const rows=new Map(),key="a_w";
 let refuse=false;
 const store=make(async(a,k,v)=>{
   if(a==="get")return rows.get(k)||"";
   if(a==="remove")rows.delete(k);
   if(a==="set"){
     if(k===key&&refuse)return "error";
     rows.set(k,v);
   }
   return "ok";
 },assert.ok,()=>crypto.randomUUID(),{HouseBridge:{}});
 const old={label:"旧".repeat(190000)},big={label:"新".repeat(1000001),owner:{account_id:"a",workspace_id:"w"}};
 await store.set(key,old);
 assert.equal(JSON.parse(rows.get(key)).encoding,undefined);
 assert.deepEqual(await store.get(key),old);
 const before=new Map(rows);
 refuse=true;
 await assert.rejects(store.set(key,big),/保存失败/);
 assert.deepEqual(rows,before);
 assert.deepEqual(await store.get(key),old);
 refuse=false;
 await store.set(key,big);
 assert.equal(JSON.parse(rows.get(key)).encoding,"gzip1");
 assert.deepEqual(await store.get(key),big);
 const part=[...rows.keys()].find(k=>k!==key);
 const value=rows.get(part);
 rows.delete(part);
 await assert.rejects(store.get(key),/分片不完整/);
 rows.set(part,value);
 await store.remove(key);
 assert.equal(rows.size,0);
});

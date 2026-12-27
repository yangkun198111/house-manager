import { check } from "../domain/index.js";
const csvSlots=90000;
function csvNumber(seed){
  let n=0;
  for(const ch of seed)n=(Math.imul(31,n)+ch.charCodeAt(0))>>>0;
  return n%csvSlots;
}
function tableKey(volume,id){return volume+":"+id}
export function tableIndex(db,prior={},pending=[]) {
  const ids={...prior},owners=new Map(),used=new Map();
  const reserve=(slot,key)=>{
    check(!owners.has(slot),"五位 ID 索引冲突，已停止导入");
    owners.set(slot,key);
    const vol=Number(slot.split(":")[0]);
    used.set(vol,(used.get(vol)||0)+1);
  };
  for(const [key,slot] of Object.entries(ids))reserve(slot,key);
  for(const p of pending)reserve(tableKey(p.volume,p.cells[0]),"pending");
  let volume=1;
  // Sort before allocating so the same cloud snapshot produces the same assignments.
  const keys=["contracts","repairs"].flatMap(k=>db[k].map(r=>k+"/"+r.uuid)).sort();
  // CSV-created leases carry their public number across devices in their UUID suffix.
  for(const key of keys){
    if(ids[key]||!key.startsWith("contracts/"))continue;
    const encoded=/-8ca5-a25b-(\d{7})([1-9]\d{4})$/.exec(key);
    if(!encoded||+encoded[1]===0)continue;
    const slot=tableKey(+encoded[1],encoded[2]);
    if(!owners.has(slot)){reserve(slot,key);ids[key]=slot}
  }
  for(const key of keys){
    if(ids[key])continue;
    while(used.get(volume)===csvSlots)volume++;
    let n=csvNumber(key);
    while(owners.has(tableKey(volume,n+10000)))n=(n+1)%csvSlots;
    const slot=tableKey(volume,n+10000);
    reserve(slot,key);
    ids[key]=slot;
  }
  return {ids,owners};
}

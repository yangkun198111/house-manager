// Only this composition root can mint write capabilities. No caller-supplied identity.
const immutableViews=new WeakMap();
function readLedger(){
  const db=state.db;
  let result=immutableViews.get(db);
  if(!result){
    result=Object.freeze(Object.fromEntries(types.map(k=>[k,Object.freeze((db[k]||[]).map(r=>Object.freeze({...r})))])));
    immutableViews.set(db,result);
  }
  return result;
}
function sameTurn(turn){
  if(turn!==epoch||!scope)throw new DOMException("已切换","AbortError");
}
function repository(owned,command){
  return ()=>{
    const turn=epoch;
    return (changes,utility)=>{
      sameTurn(turn);
      if(!changes.length||changes.some(([table])=>!owned.includes(table))||
         (utility!==undefined&&owned[0]!=="houses"))
        throw new Error("UnauthorizedModuleWriteError");
      return commit(changes,utility,command);
    };
  };
}
const repositories=Object.freeze({
  houses:repository(["houses"],"edit"),
  contracts:repository(["contracts","tenants"],"edit"),
  deposits:repository(["deposit_records"],"deposit"),
  repairs:repository(["repairs"],"edit")
});
function agreementPort(){
  const turn=epoch;
  return (id,amount)=>{
    sameTurn(turn);
    const c=live(readLedger(),"contracts").find(r=>r.uuid===id);
    check(c&&allowed("import")&&Number.isSafeInteger(amount)&&amount>=depositSummary(readLedger(),id).received,"押金金额或权限已变化");
    if(amount===c.deposit_cents)return modal.close();
    return commit([["contracts",{...c,deposit_cents:amount}]]);
  };
}
function settlementPort(){
  const turn=epoch;
  return (lease,amount,refund)=>{
    sameTurn(turn);
    const today=localDay(),changes=payment(lease,uid(),today,amount);
    if(refund)changes.push(makeRefund(lease.uuid,today,refund));
    return commit(changes,undefined,refund?"settle":amount===null?"collect":"checkout");
  };
}
function memberPort(){
  const turn=epoch;
  return (payload)=>{sameTurn(turn);return post(scope.workspace_id+"/members",payload)};
}
function privateView(value){
  if(!value||typeof value!=="object")return value;
  if(!immutableViews.has(value)){
    const copy=Object.freeze(Object.fromEntries(Object.entries(value).map(([key,v])=>[key,Array.isArray(v)?Object.freeze([...v]):v])));
    immutableViews.set(value,copy);
  }
  return immutableViews.get(value);
}
function modalPort(){
  return Object.freeze({
    get open(){return modal.open},
    querySelector:q=>modal.querySelector(q),querySelectorAll:q=>modal.querySelectorAll(q),
    classList:Object.freeze({add:c=>modal.classList.add(c)}),
    addEventListener:(...args)=>modal.addEventListener(...args),
    removeEventListener:(...args)=>modal.removeEventListener(...args)
  });
}

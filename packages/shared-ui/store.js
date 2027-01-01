const native = window.HouseBridge || window.webkit?.messageHandlers?.house;
let transactions = Promise.resolve(), trashPending = false;
let firstLoad=false, fullRequested=false;
let session = null,
  state,
  scope,
  epoch = 0,
  controller,
  timer,
  busy = false,
  warning = "",
  blocked = false;
const uid = () => crypto.randomUUID();
function localDay(d = new Date()) {
  return new Date(+d - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 10);
}
async function bridge(action, key = "", value = "") {
  if (window.HouseBridge) return HouseBridge.call(action, key, value);
  return native.postMessage({ action, key, value });
}
const partition = (s) => s.account_id + "_" + s.workspace_id;
let changingBook=false, logoutPending=false, checkoutTurn=-1, syncFailures=0;
// Android's encrypted TEXT has to fit a CursorWindow. Publish the manifest
// only after every new part has been written. Keep older single-row ledgers readable.
const nativeParts=new Map();
// The native bridge splits at "_". Encode owner without that delimiter.
const partOwner=key=>Array.from(new TextEncoder().encode(key),n=>n.toString(16).padStart(2,"0")).join("");
const partKey=(part,i)=>"hmPart"+(part.owner?part.owner+"-":"")+part.id+"_"+i;
async function discardParts(part){
  if(!part)return;
  for(let i=0;i<part.count;i++)await bridge("remove",partKey(part,i)).catch(()=>{});
}
async function androidRead(key){
  const raw=await bridge("get",key);
  check(raw!=="error","本机数据读取失败，已停止覆盖");
  const value=JSON.parse(raw||"null");
  if(value?.hmParts!==1){nativeParts.delete(key);return value}
  check(/^[a-f0-9-]{36}$/.test(value.id)&&Number.isSafeInteger(value.count)&&value.count>0,"存储分片索引错误");
  if(value.owner!==undefined)check(value.owner===partOwner(key),"缓存分片归属不匹配");
  const chunks=[];
  for(let i=0;i<value.count;i++){
    const piece=await bridge("get",partKey(value,i));
    check(piece?.startsWith(":"),"本机分片不完整，已停止导入");
    chunks.push(piece.slice(1));
  }
  const text=chunks.join("");
  check(text.length===value.length,"本机分片长度不符");
  const result=value.encoding==="gzip1"?await unpackLedger(text):JSON.parse(text);
  nativeParts.set(key,value);
  return result;
}
async function unpackLedger(text){
  const bytes=Uint8Array.from(atob(text),c=>c.charCodeAt(0));
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text());
}
async function packLedger(text){
  const stream=new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes=new Uint8Array(await new Response(stream).arrayBuffer());
  let binary="";
  for(let i=0;i<bytes.length;i+=16384)
    binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
  return btoa(binary);
}
async function androidWrite(key,text){
  const old=nativeParts.get(key);
  const part={hmParts:1,owner:partOwner(key),id:uid(),count:0,length:text.length};
  if(text.length>1000000&&typeof CompressionStream==="function"&&typeof DecompressionStream==="function"){
    const turn=epoch,packed=await packLedger(text);
    check(turn===epoch&&old===nativeParts.get(key),"账本已切换或更新，请重新打开");
    if(packed.length<text.length){
      text=packed;
      part.encoding="gzip1";
      part.length=text.length;
    }
  }
  const put=async(k,v)=>check(await bridge("set",k,v)==="ok","本机保存失败，请检查可用空间");
  try{
    if(part.encoding||text.length>180000){
      for(let start=0;start<text.length;){
        let end=Math.min(text.length,start+180000);
        if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--;
        await put(partKey(part,part.count),":"+text.slice(start,end));
        part.count++;
        start=end;
      }
    }
    await put(key,part.count?JSON.stringify(part):text);
  }catch(e){await discardParts(part);throw e}
  if(part.count)nativeParts.set(key,part);else nativeParts.delete(key);
  await discardParts(old);
}
const storage = {
  async get(k) {
    if(window.HouseBridge)return androidRead(k);
    const raw=native ? await bridge("get", k) : localStorage.getItem("hm:" + k);
    if (!native && raw?.startsWith("hm-gzip1:")) {
      return unpackLedger(raw.slice(9));
    }
    return JSON.parse(raw || "null");
  },
  async set(k, v) {
    const value = JSON.stringify(v);
    if(window.HouseBridge)return androidWrite(k,value);
    if (native) {
      check((await bridge("set", k, value)) === "ok", "本机保存失败");
      return;
    }
    // Keep one atomic key per book. Older JSON values remain readable.
    const key="hm:"+k;
    let payload=value;
    if(value?.length>4000000 && v?.owner && k===partition(v.owner) &&
       typeof CompressionStream==="function" && typeof DecompressionStream==="function"){
      const turn=epoch, previous=localStorage.getItem(key);
      payload="hm-gzip1:"+await packLedger(value);
      check(turn===epoch && previous===localStorage.getItem(key),"账本已切换或更新，请重新打开");
    }
    try{localStorage.setItem(key, payload)}
    catch(e){
      if(e.name==="QuotaExceededError")throw Error("本机存储空间不足，修改未保存。请释放空间后重试");
      throw e;
    }
  },
  async remove(k) {
    if (native) check((await bridge("remove", k)) === "ok", "本机清理失败");
    else localStorage.removeItem("hm:" + k);
    if(window.HouseBridge){await discardParts(nativeParts.get(k));nativeParts.delete(k);}
  },
};
async function post(path, body = {}, authRequired = true, retry = true, signal=controller?.signal) {
  const current = epoch;
  if(authRequired&&/\/(sync|vault|purge|trash)$/.test(path)){
    check(scope&&session?.account_id===scope.account_id&&path.split("/")[0]===scope.workspace_id,"会话归属不匹配");
    if(body.account_id!==undefined)assertScope(scope,body);
    if(body.op)assertScope(scope,body.op);
  }
  const deadline=new AbortController();
  const abort=()=>deadline.abort();
  if(signal?.aborted)abort();
  signal?.addEventListener("abort",abort,{once:true});
  const timeout=setTimeout(abort,20000);
  let res,data;
  try{
    res = await fetch(API + "/api/" + path, {
      method: "POST",
      signal:deadline.signal,
      headers: {
        "Content-Type": "application/json",
        ...(authRequired
          ? { Authorization: "Bearer " + session.access_token }
          : {}),
      },
      body: JSON.stringify(path.endsWith("/sync")?{...body,depositVersion:2,vaultVersion:1}:body),
    });
    data = await res.json();
  }catch(error){
    if(deadline.signal.aborted&&!signal?.aborted)throw Object.assign(Error("请求超时"),{status:504});
    throw error;
  }finally{
    clearTimeout(timeout);
    signal?.removeEventListener("abort",abort);
  }
  if (current !== epoch) throw new DOMException("已切换", "AbortError");
  if (authRequired && res.status === 401 && retry) {
    const fresh = await post(
      "refresh",
      { refresh_token: session.refresh_token },
      false, false, signal,
    );
    if(current!==epoch)throw new DOMException("已切换","AbortError");
    check(fresh.account_id === scope.account_id);
    Object.assign(session, fresh);
    if (!fresh.books.some((b) => b.id === scope.workspace_id))
      throw Object.assign(Error("物业权限已失效"), { status: 403 });
    await storage.set("session", session);
    if (current !== epoch) throw new DOMException("已切换", "AbortError");
    return post(path, body, true, false, signal);
  }
  if (!res.ok)
    throw Object.assign(Error(data.error || "同步失败"), {
      status: res.status,
      code: data.code,
      membership: data.membership,
    });
  return data;
}
function assertPartition(owner,cache){
  check(owner?.account_id&&owner.workspace_id,"缺少账号或物业");
  if(cache?.owner)assertScope(owner,cache.owner);
  if(cache)for(const op of cache.queue||[])assertScope(owner,op);
}
async function switchTo(next, book) {
  const turn = ++epoch;
  cancelPassiveSync();
  vaultCheckedAt=0;
  lastAlarmPlan="";
  firstLoad=fullRequested=false;
  syncFailures=0;
  main.inert = true;
  modal.close();
  controller?.abort();
  clearTimeout(timer);
  main.replaceChildren();
  modal.replaceChildren();
  modal.recordSource = null;
  toast.textContent = "";
  session = scope = state = null;
  filter = query = focusContract = repairHouse = "";
  toast.hidden = true;
  await writes;
  if(turn!==epoch)return;
  trashPending = busy = blocked = false;
  warning = "";
  if (native && (!next || book)) await bridge("schedule", "", "[]");
  if (turn !== epoch) return;
  controller = new AbortController();
  if (next) {
    session = next;
    const lastKey="lastBook_"+next.account_id;
    const preferred=book||next.current||await storage.get(lastKey);
    if(turn!==epoch)return;
    session.current=next.books.some(b=>b.id===preferred)?preferred:next.books[0].id;
    check(next.books.some((b) => b.id === session.current));
    scope = { account_id: next.account_id, workspace_id: session.current };
    const key=partition(scope);
    const saved = await storage.get(key);
    if(turn!==epoch)return;
    // A revoked partition cannot be opened offline, even after an app restart.
    if(saved?.quarantined){
      try{
        const remote=await post(scope.workspace_id+"/sync",{...scope,cursor:0,clock:Date.now()});
        if(turn!==epoch)return;
        check(remote.membership,"请联网验证物业权限");
        const previous=saved.quarantined;
        check(remote.membership.role==="owner" || (previous.role===remote.membership.role &&
          JSON.stringify(remote.membership.rights)===JSON.stringify(previous.rights)),
          "原物业权限尚未恢复");
        await updateMembership(remote.membership);
        if(turn!==epoch)return;
        delete saved.quarantined;
      }catch{
        if(turn!==epoch)return;
        await switchTo(null);
        notify("物业缓存已隔离，请联网验证权限");
        return;
      }
    }
    if (turn !== epoch) return;
    try{
      assertPartition(scope,saved);
      check(!saved?.cacheVersion||saved.cacheVersion<=3,"缓存版本过高");
    }catch{
      // Quarantine in place. Never publish a foreign ledger, even offline.
      await switchTo(null);
      notify("缓存归属异常，已隔离并保留原始资料");
      return;
    }
    firstLoad=!saved;
    state = saved || { db: empty(), queue: [], cursor: 0 };
    if(state.conflict){blocked=true;warning=state.conflict.reason;}
    if (!state.db.deposit_records) state.db.deposit_records=[];
    await storage.set(lastKey,session.current);
    if(turn!==epoch)return;
    await storage.set("session", session);
  } else await storage.remove("session");
  if(turn!==epoch)return;
  main.inert = false;
  page = 0;
  render();
  if (next) {
    reminders();
    // A cached owner can resume at the saved revision. New and legacy books
    // still require a full read, as do explicit verification and recovery.
    if(state.cursor>0&&state.depositV2&&!state.denied&&!state.conflict&&
       currentBook()?.role==="owner"&&state.owner)sync();
    else requestFullSync();
  }
}
function alarmSettings() {
  return (
    state.alarm || { enabled: true, time: "09:00", rentDays: 3, endDays: 60 }
  );
}
let lastAlarmPlan="";
function reminders(reportFailure = false) {
  if (!native) return;
  const alarm = alarmSettings(),
    dates = new Set(),
    today = localDay();
  if (alarm.enabled)
    for (const c of active(state.db)) {
      if (c.next_due_date <= c.end_date && !handoverDay(c))
        dates.add(day(c.next_due_date, -alarm.rentDays));
      dates.add(day(c.end_date, -alarm.endDays));
    }
  const first =
    new Date().toTimeString().slice(0, 5) >= alarm.time ? day(today, 1) : today;
  const days = [...new Set([...dates].map((d) => (d < first ? first : d)))]
    .sort()
    .slice(0, 60);
  const action=alarm.alarmSound&&window.HouseBridge?.supportsAlarmSound?.()?"scheduleAlarm":"schedule";
  const payload=JSON.stringify(days),plan=action+alarm.time+payload,turn=epoch;
  if(!reportFailure&&plan===lastAlarmPlan)return;
  const task = bridge(action, alarm.time, payload).then(result=>{
    check(result === "ok", "系统闹钟设置失败，请检查权限");
    if(turn===epoch)lastAlarmPlan=plan;
  });
  return reportFailure ? task : task.catch(showError);
}
function checkWebAlarm(now = new Date()) {
  if (
    !session ||
    !state ||
    !scope ||
    document.hidden ||
    modal.open ||
    main.inert
  )
    return;
  const alarm = alarmSettings(),
    today = localDay(now);
  if (!alarm.enabled || now.toTimeString().slice(0, 5) !== alarm.time) return;
  const key = "hm:alarm:" + partition(scope);
  if (
    localStorage.getItem(key) === today ||
    !dueGroups(active(visibleLedger()), today).length
  )
    return;
  localStorage.setItem(key, today);
  dialog(
    "到期提醒",
    "有待处理的租金或合同事项。" + primary("due", "查看到期通知"),
  );
}
if (!native) {
  setInterval(checkWebAlarm, 10000);
  document.addEventListener("visibilitychange", () => checkWebAlarm());
}
let writes = Promise.resolve();
function unsentHistory(s){
  // Older clients marked the entire import unverified until the first read-back.
  if(!s.csvOutbox)return s.csvVerified===false?s.csvPending||[]:[];
  const pending=new Set(s.csvOutbox);
  return (s.csvPending||[]).filter(r=>pending.has(tableKey(r.volume,r.cells[0])));
}
function save(next) {
  check(!changingBook,"正在更新物业，请稍候");
  check(!logoutPending,"正在退出，请稍后再试");
  check(checkoutTurn!==epoch,"退租正在确认，请稍后再试");
  assertPartition(scope,next);
  if(session?.account_id)check(session.account_id===scope.account_id,"账号已切换");
  next={...next,owner:{...scope},cacheVersion:3};
  if(next.queue!==state.queue&&next.queue.length>state.queue.length){
    const entries=next.queue.slice(state.queue.length).map(op=>({
      time:op.created_at,operation:op.op_id,command:op.command,operator:scope.account_id,
      records:op.changes.map(([table,r])=>[table,r.uuid])
    }));
    next.activity=[...(state.activity||[]),...entries].slice(-100);
  }
  if(next.csvVerified===false && next.csvPending && next.csvPending!==state.csvPending){
    const previous=new Set((state.csvPending||[]).map(r=>tableKey(r.volume,r.cells[0])));
    const added=next.csvPending.filter(r=>!previous.has(tableKey(r.volume,r.cells[0])));
    next.csvOutbox=[...unsentHistory(state),...added].map(r=>tableKey(r.volume,r.cells[0]));
  }
  const key = partition(scope),
    turn = epoch;
  const task = writes.then(async () => {
    if (turn !== epoch) return;
    if (next.utilities) {
      const ids = new Set(next.db.houses.map((h) => h.uuid));
      next.utilities = Object.fromEntries(
        Object.entries(next.utilities).filter(([id]) => ids.has(id)),
      );
    }
    // Owner-only rollback point, encrypted by Android Keystore. Keep sync queue intact.
    if(window.HouseBridge&&currentBook()?.role==="owner"&&state.db.houses.length&&
       (!state.cacheVersion||(!state.verifyImport&&next.verifyImport))){
      const backup="backup_"+key;
      await storage.set(backup,{...state,owner:{...scope},checkpointAt:Date.now()});
      if(turn!==epoch)return;
    }
    await storage.set(key, next);
    if (turn === epoch) state = next;
  });
  writes = task.catch(() => {});
  return task;
}
function currentBook() {
  return session?.books.find((b) => b.id === scope?.workspace_id);
}
async function updateMembership(membership) {
  const book = currentBook();
  if (
    !book ||
    !membership ||
    (book.role === membership.role && book.rights === membership.rights)
  )
    return;
  Object.assign(book, membership);
  modal.close();
  await storage.set("session", session);
}
// Only sealed utility credentials are persisted alongside local state. The shared db never contains them.
const pendingDeviceKeys=new Map();
async function utilityKey(account,create){
  if(!native)return loadDeviceKey(account,create);
  if(pendingDeviceKeys.has(account))return pendingDeviceKeys.get(account);
  const task=loadDeviceKey(account,create);
  pendingDeviceKeys.set(account,task);
  try{return await task}finally{pendingDeviceKeys.delete(account)}
}
async function loadDeviceKey(account, create) {
  const keyName = "vault_" + account;
  if (native) {
    let raw = await storage.get(keyName);
    if (!raw && create) {
      raw = Array.from(crypto.getRandomValues(new Uint8Array(32)));
      await storage.set(keyName, raw);
    }
    check(raw, "本机密钥不可用");
    return crypto.subtle.importKey(
      "raw",
      new Uint8Array(raw),
      "AES-GCM",
      false,
      ["encrypt", "decrypt"],
    );
  }
  const generated =
    create &&
    (await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, [
      "encrypt",
      "decrypt",
    ]));
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("hm-local-keys", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("keys");
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction("keys", create ? "readwrite" : "readonly"),
          keys = tx.objectStore("keys"),
          read = keys.get(keyName);
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => resolve(read.result || generated);
        read.onsuccess = () => {
          if (!read.result && generated) keys.add(generated, keyName);
        };
      } catch (e) {
        reject(e);
      } finally {
        db.close();
      }
    };
  });
}
async function utilityCipher(owner, house, data, encrypt, cloudKey) {
  const key = cloudKey || await utilityKey(owner.account_id, encrypt);
  const iv = encrypt
    ? crypto.getRandomValues(new Uint8Array(12))
    : new Uint8Array(data.iv);
  const params = {
    name: "AES-GCM",
    iv,
    additionalData: new TextEncoder().encode(partition(owner) + "_" + house),
  };
  if (encrypt) {
    const bytes = await crypto.subtle.encrypt(
      params,
      key,
      new TextEncoder().encode(JSON.stringify(data)),
    );
    return { iv: Array.from(iv), body: Array.from(new Uint8Array(bytes)) };
  }
  const plain = await crypto.subtle.decrypt(
    params,
    key,
    new Uint8Array(data.body),
  );
  return JSON.parse(new TextDecoder().decode(plain));
}
// Cloud ciphertext is account/workspace scoped. Re-seal with the device key for
// offline use. Neither cloud keys nor plaintext enter the ledger or export.
async function syncUtilities(turn) {
  const source=state,owner=scope,url=owner.workspace_id+"/vault";
  const res=await post(url,owner);
  if(turn!==epoch)return;
  const key=await crypto.subtle.importKey("raw",new Uint8Array(res.key),"AES-GCM",false,["encrypt","decrypt"]);
  const remote=new Map(res.rows.map(row=>[row.house,row]));
  const versions={...source.utilityVersions},dirty={...source.utilityDirty},utilities={...source.utilities};
  const conflicts={};
  let changed=false,unreadable=0;
  for(const h of live(source.db,"houses")){
    if(turn!==epoch)return;
    const id=h.uuid,r=remote.get(id),local=utilities[id],base=versions[id]||0;
    const pending=dirty[id] || (local && !base);
    if(!pending && (!r || r.revision===base))continue;
    changed=true;
    let mine=null;
    if(pending&&local){
      try{mine=await utilityCipher(owner,id,local,false);}
      catch{unreadable++;continue;}
    }
    if(r && r.revision!==base){
      const value=await utilityCipher(owner,id,r.sealed,false,key);
      if(pending){
        if(JSON.stringify(mine)!==JSON.stringify(value)){
          conflicts[id]={revision:r.revision,value:value?await utilityCipher(owner,id,value,true):null};
          continue;
        }
      }
      if(value)utilities[id]=await utilityCipher(owner,id,value,true);
      else delete utilities[id];
      versions[id]=r.revision;
    }else{
      check(!base||r,"水电煤版本缺失");
      const sealed=await utilityCipher(owner,id,mine,true,key);
      if(turn!==epoch||state.utilities!==source.utilities)return;
      const result=await post(url,{...owner,write:{house:id,base,sealed}});
      versions[id]=result.revision;
    }
    delete dirty[id];
  }
  if(!changed && !Object.keys(source.utilityConflicts||{}).length)return;
  await transact(async()=>{
    if(state.utilities!==source.utilities||state.utilityDirty!==source.utilityDirty){
      clearTimeout(timer);timer=setTimeout(sync,300);return;
    }
    await save({...state,utilities,utilityVersions:versions,utilityDirty:dirty,utilityConflicts:conflicts});
    if(unreadable)warning=unreadable+" 套水电煤资料无法解密，已保留原记录";
    if(Object.keys(conflicts).length)warning="水电煤资料有冲突，请打开对应房源核对";
  },turn);
}
async function chooseUtilities(id,useCloud){
  const turn=epoch,expected=state.utilityConflicts?.[id];
  check(expected,"请重新打开房源");
  await transact(async()=>{
    const conflicts={...state.utilityConflicts},versions={...state.utilityVersions},
      dirty={...state.utilityDirty},utilities={...state.utilities};
    check(conflicts[id]===expected && allows(currentBook(),"houses"),"资料已变化，请重新核对");
    if(useCloud){
      if(expected.value)utilities[id]=expected.value;
      else delete utilities[id];
      delete dirty[id];
    }else dirty[id]=true;
    versions[id]=expected.revision;
    delete conflicts[id];
    await save({...state,utilities,utilityVersions:versions,utilityDirty:dirty,utilityConflicts:conflicts});
  },turn);
  if(turn===epoch){
    modal.close();
    clearTimeout(timer);timer=setTimeout(sync,250);
    await editHouse(id);
  }
}
// Serialize only local transactions. No network request holds this lock.
function transact(fn, turn = epoch) {
  const task = transactions.then(async () => {
    await writes;
    if (turn !== epoch || !state) return;
    return fn();
  });
  transactions = task.catch(() => {});
  return task;
}
function commit(changes, localUtility,command="edit") {
  const source = modal.open && modal.recordSource || state.db;
  const original=state.utilities?.[changes[0]?.[1]?.uuid];
  const turn=epoch;
  const task=transact(() => {
    if(localUtility!==undefined)check(original===state.utilities?.[changes[0][1].uuid],"水电煤资料已更新，请重新打开房源");
    ensureUnchanged(source,changes);
    return commitLocal(changes,localUtility,command);
  });
  if(command!=="checkout"&&command!=="settle")return task;
  return task.then(plan=>plan&&submitCheckout(plan,turn));
}

// The server applies the full operation in one batch. Never publish a vacancy,
// receipt or refund locally until that batch has been acknowledged.
async function submitCheckout({op,db,cursor},turn){
  if(turn!==epoch)return;
  const abort=new AbortController(), parent=controller?.signal;
  const cancel=()=>abort.abort();
  parent?.addEventListener("abort",cancel,{once:true});
  const timeout=setTimeout(cancel,15000);
  let acknowledged=false;
  try{
    const result=await post(op.workspace_id+"/sync",
      {...scope,op:wireOperation(op),cursor,clock:Date.now()},true,true,abort.signal);
    if(turn!==epoch)return;
    check(result?.rev===cursor+1,"退租回执版本异常");
    acknowledged=true;
    await transact(async()=>{
      checkoutTurn=-1;
      const entry={time:op.created_at,operation:op.op_id,command:op.command,
        operator:op.account_id,records:op.changes.map(([k,r])=>[k,r.uuid])};
      await save({...state,db,cursor:result.rev,activity:[...(state.activity||[]),entry].slice(-100)});
    },turn);
    if(turn!==epoch)return;
    reminders();
    modal.close();
    render();
  }catch(e){
    if(turn!==epoch)return;
    // An interrupted reply does not prove the server aborted. Pull before
    // reconciling; a stale cursor can never commit a second settlement.
    if(acknowledged)throw Error("云端已结清，本机刷新失败，请联网核对，勿重复收退");
    if(e.status===400||e.status===403)throw e;
    throw Error("未收到退租确认，本机未入账。请联网刷新核对，勿重复收退");
  }finally{
    clearTimeout(timeout);
    parent?.removeEventListener("abort",cancel);
    if(turn===epoch){
      checkoutTurn=-1;
      busy=false;
      fullRequested=true;
      clearTimeout(timer);
      timer=setTimeout(sync,250);
    }
  }
}
async function commitLocal(changes, localUtility,command="edit") {
  const turn = epoch;
  check(!trashPending && (!blocked || (state.conflict?.isolated && !state.denied &&
    !state.queue.some(op=>sharesRecords(op.changes,changes)))), "请先处理相关记录的同步冲突");
  check(changes.length && changes.length <= 80, "一次请导入 1–80 条记录");
  changes = changes.map(([k, r]) => [k, clean(k, r)]);
  check(mayWrite(currentBook(), state.db, changes), "没有此项操作权限");
  const utilities = { ...state.utilities },utilityDirty={...state.utilityDirty};
  if (localUtility !== undefined) {
    const house = changes[0][1];
    utilityDirty[house.uuid]=true;
    if (localUtility) utilities[house.uuid] = localUtility;
    else delete utilities[house.uuid];
    const previous = state.db.houses.find((r) => r.uuid === house.uuid);
    if (
      previous &&
      JSON.stringify(clean("houses", previous)) === JSON.stringify(house)
    ) {
      await save({ ...state, utilities, utilityDirty });
      if(turn===epoch){clearTimeout(timer);timer=setTimeout(sync,250);}
      if (turn === epoch) modal.close();
      return;
    }
  }
  let db;
  try{
    auditCommand(state.db,changes,command);
    db=apply(state.db, changes, Date.now());
  }catch(error){
    await recordFailure(command,changes);
    throw error;
  }
  const op = {
    ...scope,
    op_id: uid(),protocol:3,command,
    created_at: Date.now(),
    attempt_count: 0,
    last_error: "",
    changes,
    base: operationBase(state.db, changes),
  };
  check(new Blob([JSON.stringify(wireOperation(op))]).size < 88000, "操作数据过大");
  if(command==="checkout"||command==="settle"){
    check(!busy&&!logoutPending&&!blocked&&!state.verifyImport&&!state.queue.length&&!state.conflict,
      "退租需要联网确认，请先完成同步并处理冲突");
    assertPartition(scope,state);
    busy=true;
    checkoutTurn=turn;
    return {op,db,cursor:state.cursor};
  }
  await save({ ...state, utilities, utilityDirty, db, queue: [...state.queue, op] });
  if (turn !== epoch) return;
  reminders();
  clearTimeout(timer);
  timer = setTimeout(sync, 350);
  modal.close();
  render();
}
// Import is a single local transaction even when cloud upload is split
// into several normal, idempotent, versioned sync operations.
function ensureUnchanged(source,changes) {
  if(source===state.db)return;
  check(JSON.stringify(operationBase(source,changes))===JSON.stringify(operationBase(state.db,changes)),
    "正在编辑的记录已更新，请重新核对后保存");
}
function sameRecords(a,b) {
  return a===b || types.every(k=>a[k].length===b[k].length &&
    a[k].every((r,i)=>JSON.stringify(clean(k,r))===JSON.stringify(clean(k,b[k][i]))));
}
function commitImport(changes,source=state.db) {
  return transact(() => {
    ensureUnchanged(source,changes);
    return importLocal(changes);
  });
}
function showImported(changes) {
  filter = query = focusContract = repairHouse = "";
  page = changes.some(([k,r])=>k==="houses"&&!r.is_deleted) ? 0 :
    changes.some(([k,r])=>k==="repairs"&&!r.is_deleted) ? 2 : 1;
  modal.close();
  render();
  window.scrollTo(0,0);

}
async function importLocal(changes,patch={}) {
  const turn = epoch;
  check(!trashPending && !blocked, "请先处理同步冲突或等待回收站操作完成");
  check(allows(currentBook(), "import"), "没有导入权限");
  const now = Date.now();
  let plan;
  try{plan=planImport(state.db, changes, now,true)}
  catch(error){await recordFailure("restore",changes.slice(0,80));throw error}
  if (!plan.batches.length) {
    showImported(changes);
    notify("与本机一致，未重复添加 · 有效房源 "+live(state.db,"houses").length+" 套");
    return;
  }
  const ops = plan.batches.map((batch,i) => {
    const op = {...scope, protocol:3,command:"restore",op_id:uid(), created_at:now,
      attempt_count:0,last_error:"",changes:batch,base:plan.bases[i]};
    return op;
  });
  check(ops.every(op => new Blob([JSON.stringify(wireOperation(op))]).size < 88000), "操作数据过大");
  await save({ ...state, ...patch, db: plan.db, verifyImport:true, queue: [...state.queue, ...ops] });
  if (turn !== epoch) return;
  reminders();
  clearTimeout(timer);
  timer = setTimeout(sync, 350);
  showImported(changes);
  notify("本机已合并 "+plan.batches.flat().length+" 条 · 有效房源 "+live(state.db,"houses").length+" 套，等待云端核对");
}
// Latest rejected transaction only. Never log names, phone numbers or credentials.
async function recordFailure(command,changes){
  if(!scope||!state)return;
  const diagnostic={command,time:Date.now(),cursor:state.cursor,attempt:changes.map(([kind,r])=>({
    kind,id:r.uuid,amount:r.amount_cents,contract:r.contract_id,
    movement:r.kind, before:r.contract_id?depositSummary(state.db,r.contract_id):undefined
  }))};
  try{await save({...state,diagnostic})}catch{ /* keep the original business error */ }
}
function wireOperation(op) {
  if (!op) return undefined;
  const {base, ...wire} = op;
  return wire;
}
function ledgerDiff(local,cloud) {
  return types.map(k=>{
    const a=new Map(live(local,k).map(r=>[r.uuid,JSON.stringify(clean(k,r))]));
    const b=new Map(live(cloud,k).map(r=>[r.uuid,JSON.stringify(clean(k,r))]));
    let localOnly=0, changed=0;
    for(const [id,value] of a) {
      if(!b.has(id)) localOnly++;
      else if(value!==b.get(id)) changed++;
    }
    return {k,local:a.size,cloud:b.size,localOnly,cloudOnly:b.size-a.size+localOnly,changed};
  });
}
// A lost response is safe: reread the registry before resending any history.
async function pullTables(url,cursor,turn,local) {
  // Do not transfer the full index on idle refreshes.
  const known=cursor>0 && state.csvVerified ? state.csvRev : -1;
  const read=()=>post(url,{...scope,cursor,clock:Date.now(),csvVersion:1,csvRev:known});
  let remote=await read();
  if(turn!==epoch||!local?.length||remote.csvCurrent)return remote;
  check(remote.csv,"云端尚未支持 CSV 历史，已保留本机副本");
  const key=r=>tableKey(r.volume,r.cells[0]);
  const missing=()=>{
    const taken=new Set(Object.values(remote.csv.ids));
    const saved=new Map(remote.csv.pending.map(r=>[key(r),r]));
    return local.filter(r=>{
      const slot=key(r),old=saved.get(slot);
      check(!taken.has(slot)&&(!old||(old.kind===r.kind&&JSON.stringify(old.cells)===JSON.stringify(r.cells))),
        "CSV 编号冲突 "+slot+"，已保留本机副本，请核对");
      return !old;
    });
  };
  const rows=missing();
  if(!rows.length)return remote;
  check(allows(remote.membership,"import"),"没有上传 CSV 历史权限，已保留本机副本");
  let rev=remote.rev;
  while(rows.length && turn===epoch){
    let count=Math.min(80,rows.length);
    while(new Blob([JSON.stringify(rows.slice(0,count))]).size>80000)count=Math.floor(count/2);
    check(count>0,"历史记录过大");
    const op={...scope,op_id:uid(),changes:[],history:rows.splice(0,count)};
    try{
      ({rev}=await post(url,{...scope,cursor:rev,clock:Date.now(),op}));
    }catch(e){
      if(e.status===409)throw Error("云端记录已更新，稍后自动核对历史");
      throw e;
    }
  }
  if(turn!==epoch)return remote;
  remote=await read();
  check(remote.csv&&!missing().length,"CSV 历史云端回读不一致");
  return remote;
}
function requestFullSync(){
  fullRequested=true;
  return sync();
}
// Only coalesce an already committed operation when every scoped UUID
// and every business field match. Identical names or amounts are insufficient.
function pendingAfterSnapshot(remote,queue){
  const index=Object.fromEntries(types.map(k=>[k,new Map(remote[k].map(r=>[r.uuid,r]))]));
  let i=0;
  for(const op of queue){
    assertScope(scope,op);
    if(!op.changes.every(([k,r])=>{
      const row=index[k].get(r.uuid);
      return row && JSON.stringify(clean(k,row))===JSON.stringify(clean(k,r));
    }))break;
    i++;
  }
  return queue.slice(i);
}
// Retain the local snapshot and its original cursor until conflicts are resolved.
function recordRefs(changes){
  return new Set(changes.flatMap(([,r])=>[r.uuid,r.contract_id,r.house_id,r.tenant_id]).filter(Boolean));
}
function sharesRecords(a,b){
  const ids=recordRefs(a);
  return [...recordRefs(b)].some(id=>ids.has(id));
}
function conflictState(remote,queue,prior) {
  const groups=conflictGroups(queue);
  return {reason:prior?.reason||"同一记录在其他设备已有修改，请核对",isolated:true,
    scanAll:true,rev:remote.rev,details:groups.flatMap(g=>conflictRows(remote.db,g))};
}
async function drainIndependent(url,turn){
  if(!state.queue.length || state.verifyImport)return;
  assertPartition(scope,state);
  const initial=state.queue, prior=state.conflict;
  const pinned=prior?.scanAll?null:initial[0]?.op_id;
  const held=new Set();
  let remote=await post(url,{...scope,cursor:0,clock:Date.now()});
  if(turn!==epoch)return;
  await updateMembership(remote.membership);
  if(turn!==epoch)return;
  // A blocked operation holds its whole transitive group, including old
  // references after a room move, not just its own record.
  for(const group of conflictGroups(initial)){
    if(group.ops.some(op=>op.op_id===pinned)){for(const id of group.refs)held.add(id);continue}
    for(const op of group.ops){
      if(turn!==epoch)return;
      if(!state.queue.includes(op))break;
      if(op.command==="restore"||[...group.refs].some(id=>held.has(id))){for(const id of group.refs)held.add(id);break}
      if(pendingAfterSnapshot(remote.db,[op]).length){
        const plan=rebaseOperations(remote.db,[op],remote.membership,Date.now());
        if(!plan.ok){for(const id of group.refs)held.add(id);break}
        try{
          const result=await post(url,{...scope,cursor:remote.rev,clock:Date.now(),op:wireOperation(op)});
          if(turn!==epoch)return;
          if(result.rev!==remote.rev+1)return;
          remote={...remote,db:plan.db,rev:result.rev};
        }catch(err){
          if(err.status===400){for(const id of group.refs)held.add(id);break}
          throw err;
        }
      }
      await transact(async()=>{
        check(state.queue.includes(op),"待同步操作已变化");
        await save({...state,queue:state.queue.filter(item=>item!==op)});
      },turn);
    }
  }
  if(turn!==epoch)return;
  await transact(async()=>{
    const current=state.queue;
    let db;
    try{db=conflictProjection(remote.db,state.db,current)}catch{db=state.db}
    await save({...state,db,conflict:current.length?conflictState(remote,current,prior):null,
      ...(!current.length?{cursor:remote.rev,depositV2:false}:{})});
    if(turn===epoch && !current.length){blocked=false;warning="";fullRequested=true}
  },turn);
}
// The review itself never sends writes. Recheck both the exact outbox and the
// cloud revision at confirmation, then stage a new versioned operation.
async function reviewSyncConflict(){
  check(session&&state&&blocked&&!busy,"请等待同步完成");
  check(!state.verifyImport&&!state.denied&&state.queue.length,"当前不是可分组处理的合同冲突，请先备份并核对权限或导入");
  const turn=epoch, queue=state.queue;
  assertPartition(scope,state);
  const remote=await post(scope.workspace_id+"/sync",{...scope,cursor:0,clock:Date.now()});
  check(turn===epoch&&queue===state.queue&&!busy,"数据已变化，请刷新后重新核对");
  validate(remote.db);
  return {turn,queue,remote,groups:conflictGroups(queue)};
}
async function resolveSyncConflict(review,id,mode,choices){
  check(review.turn===epoch&&review.queue===state.queue&&!busy&&blocked,"操作已变化，请刷新后重新核对");
  const turn=epoch, group=review.groups.find(x=>x.id===id);
  check(group,"请选择待处理记录");
  busy=true;statusText();
  try{
    const fresh=await post(scope.workspace_id+"/sync",{...scope,cursor:0,clock:Date.now()});
    check(turn===epoch&&review.queue===state.queue,"操作已变化，请重新核对");
    check(fresh.rev===review.remote.rev&&sameRecords(fresh.db,review.remote.db)&&
      JSON.stringify(fresh.membership)===JSON.stringify(review.remote.membership),
      "云端版本已变化，请点击刷新版本后重新核对");
    validate(fresh.db);
    await updateMembership(fresh.membership);
    await transact(async()=>{
      check(turn===epoch&&review.queue===state.queue&&!state.denied&&!state.verifyImport,"操作或权限已变化，请重新核对");
      const plan=resolutionChanges(fresh.db,group,mode,choices,fresh.membership,Date.now());
      const ids=new Set(group.ops.map(x=>x.op_id));
      const remaining=state.queue.filter(op=>!ids.has(op.op_id));
      const db=conflictProjection(plan.db,state.db,remaining);
      let queue=remaining;
      if(plan.changes.length){
        const op={...scope,op_id:uid(),protocol:3,command:"edit",created_at:Date.now(),attempt_count:0,last_error:"",
          changes:plan.changes,base:operationBase(fresh.db,plan.changes)};
        check(new Blob([JSON.stringify(wireOperation(op))]).size<88000,"操作数据过大");
        queue=[op,...remaining];
      }
      // Persist a single atomic cache update. The resolved edit is still
      // replayed under the server revision guard, never sent as a blind overwrite.
      await save({...state,db,queue,cursor:fresh.rev,conflict:queue.length?conflictState(fresh,queue,state.conflict):null,
        depositV2:false});
      if(turn===epoch){blocked=queue.length>0;warning=blocked?state.conflict.reason:"";fullRequested=true}
    },turn);
  }finally{if(turn===epoch){busy=false;statusText()}}
  if(turn===epoch){reminders();clearTimeout(timer);timer=setTimeout(sync,250)}
}
let idleSyncTimer,resumeTimer,vaultCheckedAt=0;
function cancelPassiveSync(){
  clearTimeout(idleSyncTimer);
  clearTimeout(resumeTimer);
}
function canPoll(){
  return typeof window!=="undefined" && !!window.setTimeout && !!session && !!state &&
    !document.hidden && window.navigator?.onLine!==false;
}
function limitedNetwork(){
  const net=window.navigator?.connection;
  if(net?.saveData)return true;
  if(window.HouseBridge?.metered)return HouseBridge.metered();
  return net?.type!=="wifi" && net?.type!=="ethernet";
}
function planIdleSync(){
  clearTimeout(idleSyncTimer);
  if(!canPoll()||blocked||shouldSkipIdleRefresh())return;
  const turn=epoch,limited=limitedNetwork();
  idleSyncTimer=setTimeout(()=>{
    if(turn!==epoch||!canPoll()||shouldSkipIdleRefresh())return;
    if(busy||trashPending||changingBook||logoutPending||(!limited&&limitedNetwork()))return planIdleSync();
    sync("idle");
  },limited?300000:120000);
}
function resumeSync(){
  cancelPassiveSync();
  if(!canPoll())return;
  const turn=epoch;
  resumeTimer=setTimeout(()=>{
    if(turn!==epoch||!canPoll())return;
    if(busy||trashPending||changingBook||logoutPending)return planIdleSync();
    if(!needsUpload()&&!warning&&!state.denied&&currentBook()?.role==="owner"&&
        Date.now()>=state.last&&Date.now()-state.last<30000)return planIdleSync();
    sync("resume");
  },450);
}
function retrySync(){
  if(typeof window!=="undefined"&&(document.hidden||window.navigator?.onLine===false))return;
  return sync("retry");
}
async function sync(reason) {
  if (changingBook || logoutPending || !session || !state || busy || (blocked && !state?.denied && !state?.conflict?.isolated)) return;
  cancelPassiveSync();
  clearTimeout(timer);
  const turn = epoch;
  const initialHistory=state.csvPending, loading=firstLoad;
  let full=false;
  const initialDb=state.db, initialSession=JSON.stringify(session), initialBlock=blocked;
  busy = true;
  statusText();
  try {
    await writes;
    if (turn !== epoch) return;
    const url = scope.workspace_id + "/sync";
    const send = (op) =>
      post(url, { ...scope, cursor: state.cursor, op:wireOperation(op), clock: Date.now() });
    if(blocked && state.conflict?.isolated && !state.denied){
      await drainIndependent(url,turn);
      return;
    }
    let rebases=0;
    while (state.queue.length) {
      const op = state.queue[0];
      try {
        assertPartition(scope,state);
        assertScope(scope, op);
      } catch (e) {
        blocked = true;
        throw e;
      }
      let rev;
      try {
        // An older offline receipt may contain an entire cycle for a partial term.
        // Never change an amount that may already have been collected.
        const receipt=op.changes.find(([k,r])=>k==="rent_records" && !r.is_deleted && r.remark==="周期收租")?.[1];
        const prior=receipt && op.base?.find(b=>b.kind==="contracts"&&b.uuid===receipt.contract_id)?.before;
        if(prior && op.command!=="restore" &&
           (handoverDay(prior)||rentQuote(prior).amount!==receipt.amount_cents))
          throw Object.assign(Error("旧版收款金额待核对"),{status:400});
        ({rev} = await send(op));
      } catch(e) {
        if(e.status===400 && !e.message.includes("时间") && !state.verifyImport){
          const reason=op.changes.some(([k])=>k==="rent_records")?
            "旧账单与当前规则不一致，请导出核对实收金额":e.message;
          await transact(()=>save({...state,conflict:{reason,isolated:true,details:[]}}),turn);
          if(turn!==epoch)return;
          blocked=true;warning=reason;
          await drainIndependent(url,turn);
          return;
        }
        if (e.status !== 409) throw e;
        // Let another device drain its queue before reading the latest snapshot.
        await new Promise(resolve=>setTimeout(resolve,Math.min(1000,100*2**rebases)+Math.random()*120));
        if(turn!==epoch)return;
        const remote = await post(url,{...scope,cursor:0,clock:Date.now()});
        if (turn !== epoch) return;
        if (remote.rev === state.cursor){
          await transact(()=>save({...state,conflict:{reason:e.message,details:[],rev:remote.rev,scanAll:true,isolated:!state.verifyImport}}),turn);
          if(turn!==epoch)return;
          blocked=true;warning=e.message;
          await drainIndependent(url,turn);return;
        }
        await updateMembership(remote.membership);
        if (turn !== epoch) return;
        await transact(async()=>{
          const queue=pendingAfterSnapshot(remote.db,state.queue);
          const merged=rebaseOperations(remote.db,queue,remote.membership,Date.now());
          if(!merged.ok) {
            await save({...state,conflict:{reason:merged.reason,details:merged.details,rev:remote.rev,scanAll:true,isolated:!state.verifyImport}});
            blocked=true;warning=merged.reason;return;
          }
          await save({...state,db:merged.db,queue,cursor:remote.rev,conflict:null});
        },turn);
        if(turn!==epoch)return;
        if(turn!==epoch)return;
        if(blocked){await drainIndependent(url,turn);return}
        // A successful merge is contention, not a record conflict. Keep the
        // pending edit durable and yield instead of blocking the workspace.
        if(++rebases>=5 && state.queue.length){
          clearTimeout(timer);
          timer=setTimeout(sync,1500+Math.random()*500);
          return;
        }
        continue;
      }
      rebases=0;
      if (turn !== epoch) return;
      await transact(() => {
        check(state.queue[0]?.op_id === op.op_id, "待上传记录已变动");
        return save({ ...state, queue:state.queue.slice(1), cursor:rev });
      },turn);
      if (turn !== epoch) return;
    }
    const verify = !!state.verifyImport, localHistory=state.csvPending;
    full=fullRequested || verify || !state.depositV2;
    fullRequested=false;
    const previousInvites = session.invitations,
      before = session.username,
      previousBooks = session.books;
    const {
      db,
      rev,
      reset,
      username,
      nickname,
      email,
      membership,
      books,
      invitations,csv,csvCurrent,vaultVersion,
    } = await pullTables(url,full?0:state.cursor,turn,unsentHistory(state));
    if (turn !== epoch) return;
    await updateMembership(membership);
    if (turn !== epoch) return;
    syncFailures=0;
    let changed = false;
    if (
      invitations &&
      session.invitations === previousInvites &&
      JSON.stringify(previousInvites) !== JSON.stringify(invitations)
    ) {
      session.invitations = invitations;
      changed = true;
    }
    if (
      username &&
      session.username === before &&
      (username !== session.username ||
        nickname !== session.nickname ||
        email !== session.email)
    ) {
      Object.assign(session, { username, nickname, email });
      changed = true;
    }
    if (
      books &&
      session.books === previousBooks &&
      JSON.stringify(books) !== JSON.stringify(previousBooks)
    ) {
      session.books = books;
      changed = true;
    }
    if (changed) {
      await storage.set("session", session);
      if (turn !== epoch) return;
    }
    await transact(async () => {
      // An edit made while the pull was in flight wins over this stale response.
      if (state.queue.length || state.csvPending!==localHistory) {
        if(full)fullRequested=true;
        clearTimeout(timer);
        timer=setTimeout(sync,250);
        return;
      }
      if (verify && ledgerDiff(state.db,db).some(x=>x.localOnly||x.changed)) {
        await save({...state,conflict:{reason:"导入后云端与本机存在差异",details:[],rev}});
        throw Object.assign(Error("导入后云端与本机存在差异，请先核对备份"),{status:409});
      }
      const now = Date.now();
      if(!csv&&!csvCurrent&&state.csvVerified)throw Error("云端编号服务未就绪");
      const csvChanged=csv&&(rev!==state.csvRev||JSON.stringify(csv.ids)!==JSON.stringify(state.csvIds)||
        JSON.stringify(csv.pending)!==JSON.stringify(state.csvPending)||!state.csvVerified);
      if (!csvChanged && !verify && !reset && !state.denied && !state.conflict && state.cursor===rev &&
          types.every(k=>!db[k].length)) {
        state.last=now;
        blocked=false;
        warning="";
        return;
      }
      const merged = empty();
      for (const k of types) {
        const map = new Map((reset ? [] : state.db[k]).map((r) => [r.uuid, r]));
        for (const r of db[k]) map.set(r.uuid, r);
        merged[k] = [...map.values()];
      }
      validate(merged);
      await save({
        ...state,
        denied: false,
        conflict: null,
        db: merged,depositV2:true,
        ...(csvChanged?{csvIds:csv.ids,csvPending:csv.pending,csvVerified:true,csvRev:rev,csvOutbox:[]}:{}),
        verifyImport:false,
        cursor: rev,
        last: now,
      });
      if (turn !== epoch) return;
      blocked = false;
      warning = "";
      reminders();
    },turn);
    if(turn!==epoch || state.queue.length || blocked)return;
    if(allows(currentBook(),"houses")){
      if(vaultVersion===1){
        const age=Date.now()-vaultCheckedAt;
        if((reason==="idle"||reason==="resume")&&!full&&!reset&&initialDb===state.db&&
           vaultCheckedAt&&age>=0&&age<600000&&!Object.keys(state.utilityDirty||{}).length&&
           !Object.keys(state.utilityConflicts||{}).length)return;
        try {
          await syncUtilities(turn);
          if(turn===epoch)vaultCheckedAt=Date.now();
        }
        catch(err){
          if(turn!==epoch)return;
          if(err.status===401)throw err;
          vaultCheckedAt=0;
          warning="水电煤尚未同步，已保留加密缓存";
          if(Object.keys(state.utilityDirty||{}).length){
            clearTimeout(timer);timer=setTimeout(retrySync,60000);
          }
        }
      }else if(Object.keys(state.utilityDirty||{}).length || Object.keys(state.utilities||{}).length){
        warning="水电煤待云端支持";
      }
    }
  } catch (e) {
    if (turn !== epoch) return;
    if(full)fullRequested=true;
    if (e.status === 403 && e.code === "WRITE_DENIED") {
      warning = e.message;
      blocked = true;
      state.denied = true;
      await updateMembership(e.membership);
      return;
    }
    if (e.status === 403) {
      // Keep the encrypted outbox and rollback point. Never publish it offline.
      try{
        await transact(()=>save({...state,quarantined:{role:currentBook()?.role,rights:currentBook()?.rights}}),turn);
      }finally{
        if(turn===epoch){
          await switchTo(null);
          notify("权限失效，已隔离本机资料和未同步操作");
        }
      }
      return;
    }
    if (e.status === 401) {
      await switchTo(null);
      notify("会话过期，请重新登录");
      return;
    }
    if (
      e.status === 409 ||
      (e.status === 400 && state.queue.length && !e.message.includes("时间"))
    )
      blocked = true;
    warning = e instanceof TypeError ? "离线 · 等待联网" : e.message;
    if (state.queue.length) {
      await transact(() => {
        const op = state.queue[0];
        if (!op) return;
        return save({...state, queue:[{...op,attempt_count:op.attempt_count+1,last_error:warning},...state.queue.slice(1)]});
      },turn);
    }
    if ((!blocked || state.conflict?.isolated) && turn === epoch && (!e.status || e.status >= 500 || e.status===409)) {
      clearTimeout(timer);
      // A failed idle poll has no user work to retry. Use the next scheduled
      // check or the reconnect event instead of repeatedly waking the radio.
      if((reason==="idle"||reason==="resume")&&!needsUpload()&&!firstLoad&&!blocked)return;
      const seconds=Math.min(60,5*2**Math.min(syncFailures++,4));
      warning+=" · "+seconds+" 秒后重试";
      if(syncFailures===1&&typeof notify==="function")notify(warning);
      timer=setTimeout(retrySync,seconds*1000);
    }
  } finally {
    if (turn === epoch) {
      busy = false;
      planIdleSync();
      if(state?.last)firstLoad=false;
      if(blocked && state?.conflict?.isolated && !trashPending){
        clearTimeout(timer);timer=setTimeout(retrySync,300000);
      }
      if(fullRequested&&!blocked&&!warning&&!trashPending){
        clearTimeout(timer);timer=setTimeout(sync,250);
      }
      const changed = loading || initialBlock!==blocked || initialSession!==JSON.stringify(session) ||
        (state && (initialHistory!==state.csvPending||!sameRecords(initialDb,state.db)));
      if (changed && !modal.open && !document.querySelector("#search:focus")) render();
      else if(changed && document.querySelector("#search:focus")) {
        const list=document.querySelector("#houses");
        if(list)list.innerHTML=houseList();
        document.querySelector("#search").addEventListener("blur",()=>setTimeout(()=>{
          if(turn===epoch && !modal.open && !document.querySelector("#search:focus"))render();
        },200),{once:true});
      }
      else if(changed && modal.open) modal.addEventListener("close",()=>{
        if(turn===epoch && !modal.open)render();
      },{once:true});
      statusText();
    }
  }
}
// Keep a contract left open overnight in step with the local calendar.
function refreshRentAtMidnight() {
  const midnight = new Date();
  midnight.setHours(24, 0, 0, 0);
  setTimeout(
    () => {
      if (session && (page === 0 || page === 1 || page === 3)) render();
      refreshRentAtMidnight();
    },
    midnight.getTime() - Date.now() + 100,
  );
}
refreshRentAtMidnight();
window.addEventListener("online", resumeSync);
window.addEventListener("offline",cancelPassiveSync);
// Signal strength and bandwidth changes can fire repeatedly. Only reschedule
// when the data-cost category changes.
let previousCost;
window.navigator?.connection?.addEventListener?.("change",()=>{
  if(!canPoll())return;
  const cost=limitedNetwork();
  if(previousCost!==cost){previousCost=cost;planIdleSync()}
});
let lowPower=false;
function batteryChanged(battery){
  const low=!battery.charging&&battery.level<=0.15;
  if(low&&!lowPower&&state)notify("电量较低，已减少空闲刷新。待传记录仍会同步");
  if(lowPower!==low){lowPower=low;planIdleSync()}
}
if(window.navigator?.getBattery){
  window.navigator.getBattery().then(battery=>{
    const update=()=>batteryChanged(battery);
    update();
    battery.addEventListener("levelchange",update);
    battery.addEventListener("chargingchange",update);
  }).catch(()=>{});
}
function needsUpload(){
  return state&&(state.queue.length||unsentHistory(state).length||
    Object.keys(state.utilityDirty||{}).length||state.verifyImport||fullRequested);
}
function shouldSkipIdleRefresh(){
  return !!state&&!needsUpload()&&(lowPower||!!window.HouseBridge?.powerSaving?.());
}
window.addEventListener("storage", (e) => {
  if (
    !native &&
    e.key === "hm:session" &&
    e.newValue !== JSON.stringify(session)
  )
    location.reload();
});
document.addEventListener("visibilitychange", () => {
  if(document.hidden)cancelPassiveSync();
  else resumeSync();
});
if (!native && "serviceWorker" in navigator)
  navigator.serviceWorker
    .register("/sw.js", { updateViaCache: "none" })
    .catch(() => {});

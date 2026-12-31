export function createBackup({check, fullBackup, utilityCipher, assertScope, depositSummary}) {
  async function recoveryKey(password,salt){
    const base=await crypto.subtle.importKey("raw",new TextEncoder().encode(password),"PBKDF2",false,["deriveKey"]);
    return crypto.subtle.deriveKey({name:"PBKDF2",hash:"SHA-256",salt,iterations:600000},base,
      {name:"AES-GCM",length:256},false,["encrypt","decrypt"]);
  }
  function packBytes(bytes){
    const chunks=[];
    for(let n=0;n<bytes.length;n+=24576)chunks.push(btoa(String.fromCharCode(...bytes.subarray(n,n+24576))));
    return chunks.join("");
  }
  function unpackBytes(text){
    const raw=atob(text),buf=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)buf[i]=raw.charCodeAt(i);
    return buf;
  }
  async function protectLedger(owner,snapshot,password){
    check(password.length>=12,"备份密码至少 12 位");
    check(!Object.keys(snapshot.utilityConflicts||{}).length,"请先解决水电煤冲突");
    const file=JSON.parse(fullBackup(owner,snapshot.db,Date.now(),snapshot));
    const secrets=[];
    for(const [id,encrypted] of Object.entries(snapshot.utilities||{})){
      if(encrypted)secrets.push([id,await utilityCipher(owner,id,encrypted,false)]);
    }
    const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
    const plaintext=new TextEncoder().encode(JSON.stringify({file,secrets,privacy:snapshot.privacy}));
    const data=await crypto.subtle.encrypt({name:"AES-GCM",iv},await recoveryKey(password,salt),plaintext);
    return JSON.stringify({hmEncrypted:1,salt:packBytes(salt),iv:packBytes(iv),data:packBytes(new Uint8Array(data))});
  }
  async function unlockLedger(owner,box,password){
    let contents;
    try{
      const key=await recoveryKey(password,unpackBytes(box.salt));
      const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:unpackBytes(box.iv)},key,unpackBytes(box.data));
      contents=JSON.parse(new TextDecoder().decode(plain));
    }catch{throw Error("密码错误或备份已损坏")}
    assertScope(owner,contents.file);
    return contents;
  }
  async function restoreSecrets(owner,original,merged,secrets){
    const utilities={...original.utilities},utilityDirty={...original.utilityDirty};
    const ids=new Set(merged.houses.map(h=>h.uuid));
    let added=0,kept=0;
    for(const [id,value] of secrets){
      check(ids.has(id),"水电煤所属房源不存在");
      // Never overwrite an existing or previously cleared vault entry.
      if(utilities[id]||original.utilityVersions?.[id]||utilityDirty[id]||original.utilityConflicts?.[id]){kept++;continue}
      utilities[id]=await utilityCipher(owner,id,value,true);
      utilityDirty[id]=true;
      added++;
    }
    return {utilities,utilityDirty,added,kept};
  }


  return Object.freeze({protectLedger, unlockLedger, restoreSecrets});
}

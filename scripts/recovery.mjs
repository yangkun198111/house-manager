import { DatabaseSync, backup } from "node:sqlite";
import { closeSync, existsSync, openSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
function verify(db) {
  const checks=db.prepare("PRAGMA integrity_check").all();
  if(checks.length!==1 || checks[0].integrity_check!=="ok" ||
    db.prepare("PRAGMA foreign_key_check").all().length)
    throw new Error("数据库完整性或关联检查失败");
  const version=db.prepare("PRAGMA user_version").get().user_version;
  if(!version)throw new Error("不是有效的房管家数据库");
  return version;
}
// Copy into a new, private file only. Never restore over existing data or
// output table rows. The SQLite Online Backup API takes a consistent snapshot.
export async function recoveryCopy(sourcePath,destinationPath) {
  const source=resolve(sourcePath), dest=resolve(destinationPath);
  if(!existsSync(source)||source===dest||existsSync(dest))
    throw new Error("源文件必须存在，目标必须是一个全新的文件");
  const db=new DatabaseSync(source,{readOnly:true});
  let reserved=false;
  try {
    const version=verify(db);
    closeSync(openSync(dest,"wx",0o600));
    reserved=true;
    await backup(db,dest);
    const copy=new DatabaseSync(dest,{readOnly:true});
    try {
      if(verify(copy)!==version)throw new Error("备份结构版本不一致");
    } finally {copy.close();}
    return {ok:true,version};
  } catch(e) {
    if(reserved)try{unlinkSync(dest);}catch{}
    throw e;
  } finally {db.close();}
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  const [action,source,dest]=process.argv.slice(2);
  if(!["backup","restore"].includes(action)||!source||!dest) {
    console.error("用法: node scripts/recovery.mjs backup|restore 源.sqlite 全新目标.sqlite");
    process.exitCode=1;
  } else {
    try{console.log(JSON.stringify(await recoveryCopy(source,dest)));}
    catch(e){console.error("恢复或备份失败:",e.message);process.exitCode=1;}
  }
}

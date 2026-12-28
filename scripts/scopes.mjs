export const scopes = {
  "dashboard": "dueLink dueSummary homePage balance balanceHead balanceValue overview occupancy homeBooks houseCards houseTools propertySearch unitLink unitName unitPrice unitRow stock city hero heroTop stats reportLink chevron",
  "rent": "refundChoice dueGroup dueItem rentsPage leaseCard leaseDates leaseFacts leaseMeta leaseTools historyStack historyArchive historyArchiveItems historyHint archivedLease ledgerDetail ledgerItem archiveChevron expandLabel",
  "deposits": "depositPage bondActions bondTotal",
  "repairs": "repairsPage chart repairTotals",
  "settings": "alarmChoice settingsPage settingList alarmFields alarmPresets alarmRefresh alarmSettingsNote alarmStatusCard alarmStatusHeader customDays bookActions bookGroup currentBook profile profileCompact profileIdentity renameLink switchAccount trashList",
  "contracts": "contractDialog contractFields leaseCycle leaseTitle rentPreview",
  "houses": "houseDialog roomFields houseContact concealed",
  "utilities": "utilities utilityLine secretBox",
  "members": "grant grants member",
  "statistics": "reportBar reportSummary reportTabs vacancyPanel vacancyRing",
  "backup": "exportButtons localRows"
};

// Only positive selector anchors count. Class names inside :not/:is cannot
// authorize a global rule. Keep shared controls outside feature styles.
export function auditStyles(name, css){
  const classes=new Set(scopes[name].split(" "));
  const fail=s=>{throw Error(name+" unscoped CSS: "+s)};
  const clean=css.replace(/\/\*[\s\S]*?\*\//g,"");
  if(/@(?!media\s*\()|url\s*\(|\\|&/i.test(clean))fail("unsupported syntax");
  for(const [,raw] of clean.matchAll(/([^{}]+)\{/g)){
    let s=raw.trim();
    if(/^@media\s*\([\w\s.:-]+\)$/.test(s))continue;
    if(name==="settings")s=s.replace(/^dialog:has\(\.trashList\)/,".trashList");
    if(name==="backup")s=s.replace("article.row:has(.exportButtons)","article.exportButtons");
    while(/\([^()]*\)/.test(s))s=s.replace(/\([^()]*\)/g,"");
    for(const selector of s.split(",")){
      if(name==="settings" && [".bookGroup + label",".profile + p"].includes(selector.trim()))continue;
      const branch=selector.replace(/[^ >]*\s*[+~]\s*/g," ").replace(/\[[^\]]*\]/g,"");
      const anchors=Array.from(branch.matchAll(/\.([\w-]+)/g),m=>m[1]);
      if(!anchors.some(c=>classes.has(c)))fail(selector);
    }
  }
}

// Preserve the established cascade when a media rule and a shared control
// have equal specificity. New overrides can be appended in the same block.
export function orderedStyles(files){
  const blocks=new Map();
  for(const [name,css] of files){
    if(name!=="shared")auditStyles(name,css);
    const [prefix,...pairs]=css.split(/\/\* order (\d+) \*\//);
    if(prefix.trim()||!pairs.length)throw Error("Missing CSS order: "+name);
    for(let i=0;i<pairs.length;i+=2){
      const key=Number(pairs[i]);
      if(blocks.has(key))throw Error("Duplicate CSS order: "+key);
      blocks.set(key,pairs[i+1]);
    }
  }
  return [...blocks].sort(([a],[b])=>a-b).map(([,text])=>text).join("\n");
}

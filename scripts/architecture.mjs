import {readFileSync,readdirSync,existsSync,lstatSync} from "node:fs";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
const require=createRequire(import.meta.url);
function parser(){
  try{return require("acorn")}catch{
    // Node 24 ships Acorn. No network or package install during the APK build.
    const js=process.binding("natives")["internal/deps/acorn/acorn/dist/acorn"];
    assert(js,"Use Node 24 or install acorn for the architecture check");
    const api={};Function("exports","module",js)(api,{exports:api});return api;
  }
}
const acorn=parser(),root="packages/modules/",read=p=>readFileSync(root+p,"utf8");
const registry=JSON.parse(read("registry.json"));
const restricted={
  write:["houses","repairs","contracts","deposits"],settle:["rent"],memberRequest:["members"],
  vaultRecord:["houses"],vaultConflict:["houses"],utilityCipher:["houses","backup"]
};
const bind={
  modal:"modalPort()",read:"readLedger",currentTurn:"()=>epoch",ownerScope:"Object.freeze({...scope})",
  bookName:"bookTitle(currentBook())",booksCount:"session.books?.length",last:"state.last",
  accountId:"scope.account_id",currentBook:"()=>privateView({...currentBook()})",
  alarmSettings:"()=>privateView(alarmSettings())",
  onVisibility:'f=>document.addEventListener("visibilitychange",f)',
  offVisibility:'f=>document.removeEventListener("visibilitychange",f)',
  vaultRecord:"id=>privateView(state.utilities?.[id])",vaultConflict:"id=>!!state.utilityConflicts?.[id]",
  settle:"settlementPort()",memberRequest:"memberPort()"
};
const allowed=new Set(("active alarmSettings allows allowed assertScope bindUtilities blank bookTitle button canCollectRent cents check city day depositLabels depositSummary dialog dueGroups dueSummary esc eyeGlyph filter focusContract firstLoad fullBackup group headerBar houseLabel houseOptions input live localDay masked memberName modal nameOf nextDue permissionKeys permissionLabels permissionSummary primary privacyButton profileCard propertyStats query repairHouse rightsFor row select sum uid utilityPanel utilityTypes validDate visibleLedger warning yuan").split(" "));
const banned=/^(?:session|scope|state|storage|commit|commitLocal|post|save|bridge|fetch|localStorage|indexedDB|sessionStorage|XMLHttpRequest|globalThis|window|document|navigator|HouseBridge|require|process|Function|eval|repository|repositories|readLedger|importLocal|transact|sync|constructor|__proto__)$/;
export function auditModule(name,source,ports){
  const ast=acorn.parse(source,{ecmaVersion:"latest",sourceType:"module"});
  const decl=ast.body[0]?.declaration;
  assert(ast.body.length===1&&ast.body[0].type==="ExportNamedDeclaration"&&decl?.type==="FunctionDeclaration"&&decl.id.name===registry[name].factory,name+": expected one factory");
  assert.deepEqual(decl.params[0].properties.map(p=>p.key.name),ports);
  for(const port of ports){
    if(restricted[port])assert(restricted[port].includes(name),name+" cannot request "+port);
    else assert(allowed.has(port)||Object.hasOwn(bind,port),"Unapproved capability "+port);
  }
  function walk(n){
    if(!n||typeof n!=="object")return;
    assert(!["ImportExpression","ImportDeclaration","ThisExpression","WithStatement"].includes(n.type),name+" forbidden dynamic access");
    if(n.type==="Identifier")assert(!banned.test(n.name),name+" forbidden access "+n.name);
    if(n.type==="Literal"&&typeof n.value==="string")assert(!/^(?:constructor|__proto__|localStorage|fetch|indexedDB)$/.test(n.value));
    for(const key of Object.keys(n))walk(n[key]);
  }
  walk(decl);
  // Factories run inside the single offline WebView bundle. Reject free bindings,
  // including calls to another factory, not just literal imports.
  const globals=new Set(["Object","String","Number","Boolean","Math","Date","Map","Set","Array","JSON","Error","Uint8Array","TextEncoder","TextDecoder","btoa","atob","undefined","crypto","Promise"]);
  function bindPattern(node,scope){
    if(!node)return;
    if(node.type==="Identifier")scope.add(node.name);
    if(node.type==="ArrayPattern")node.elements.forEach(x=>bindPattern(x,scope));
    if(node.type==="ObjectPattern")node.properties.forEach(x=>bindPattern(x.value||x.argument,scope));
    if(node.type==="AssignmentPattern")bindPattern(node.left,scope);
    if(node.type==="RestElement")bindPattern(node.argument,scope);
  }
  function lexical(node,parent,prop,inherited){
    if(!node||typeof node!=="object")return;
    if(Array.isArray(node)){for(const x of node)lexical(x,parent,prop,inherited);return}
    let scope=inherited;
    if(node.params||node.type==="BlockStatement"||node.type?.startsWith("For")||node.type==="CatchClause"){
      scope=new Set(inherited);
      if(node.params)for(const p of node.params)bindPattern(p,scope);
      if(node.param)bindPattern(node.param,scope);
      if(node.id)bindPattern(node.id,scope);
      for(const item of (node.type==="BlockStatement"?node.body:[node.init,node.left])){
        if(item?.type==="FunctionDeclaration")scope.add(item.id.name);
        if(item?.type==="VariableDeclaration")for(const d of item.declarations)bindPattern(d.id,scope);
      }
    }
    if(node.type==="Identifier"){
      if(!parent.computed&&(prop==="property"||prop==="key"))return;
      assert(scope.has(node.name),name+" undeclared dependency: "+node.name);
    }
    for(const [key,child] of Object.entries(node))lexical(child,node,key,scope);
  }
  lexical(decl,null,"",globals);

}
export function compileModules(){
  let js="",css="";
  for(const name of readdirSync(root))assert(name==="registry.json"||Object.hasOwn(registry,name),"Unregistered module "+name);
  for(const [name,{factory,api,ports}] of Object.entries(registry)){
    const base=name+"/",file=base+"internal/module.js";
    for(const path of [name,base+"internal",base+"index.js",file])assert(!lstatSync(root+path).isSymbolicLink());
    assert.deepEqual(readdirSync(root+name).sort(),["index.js","internal"]);
    assert(readdirSync(root+base+"internal").every(p=>["module.js","style.css"].includes(p)));
    assert.equal(read(base+"index.js").trim(),'export { '+factory+' } from "./internal/module.js";');
    const src=read(file);
    auditModule(name,src,ports);
    const args=ports.map(p=>p==="write"?"write:repositories."+name+"()":Object.hasOwn(bind,p)?p+":"+bind[p]:p).join(",");
    js+=src.replace(/^export /,"")+"\n";
    for(const fn of api)js+="function "+fn+"(...args){return "+factory+"({"+args+"})."+fn+"(...args)}\n";
    if(existsSync(root+base+"internal/style.css")){
      const rules=read(base+"internal/style.css");
      const scope={contracts:"contractDialog",houses:"houseDialog"}[name];
      assert(scope&&!/@(?!media)|url\s*\(/i.test(rules));
      for(const m of rules.replace(/\/\*[\s\S]*?\*\//g,"").matchAll(/([^{}]+)\{/g)){
        const selector=m[1].trim();
        if(selector.startsWith("@media"))continue;
        for(const item of selector.replace(/:(?:is|not)\([^{}]*\)/g,"").split(","))
          assert(item.trim().startsWith("body #modal."+scope+" "),name+" unscoped CSS "+item);
      }
      css+="\n"+rules;
    }
  }
  return {js,css};
}

import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

test("右滑返回不触发刷新、保存或误删，切换弹窗后放弃旧手势",()=>{
  const src=readFileSync(new URL("../packages/shared-ui/actions.js",import.meta.url),"utf8");
  const events={}, main={dataset:{}, addEventListener(k,f){events["main"+k]=f}};
  const document={body:{},addEventListener(k,f){events[k]=f}};
  let refreshed=0,cancelled=0,allow=false,form={dataset:{}},submit=null,cancel=null;
  const modal={open:false,close(){this.open=false},querySelector(k){
    return k==="form"?form:k.includes("submit")?submit:cancel;
  }};
  const actions=[];
  const start=src.indexOf("let pullStart="),end=src.indexOf("async function act(",start);
  assert.ok(start>=0 && end>start);
  const back=Function("main","document","window","modal","refreshPage","act",
    "const page=3,session=true,epoch=1,busy=false,scrollY=0,innerWidth=360,tabTrail=[0,1,3],showError=()=>{};"+
    src.slice(start,end)+";return houseBack")(
      main,document,{confirm:()=>allow},modal,async()=>{refreshed++},async(a,id)=>actions.push([a,id]));
  function swipe(dx,dy,mid=()=>{},editable=false){
    const target={closest:()=>editable,parentElement:document.body};
    function fire(k,x,y){
      const p={clientX:x,clientY:y,identifier:1};
      const e={target,cancelable:true,preventDefault(){},touches:k==="touchend"?[]:[p],changedTouches:[p]};
      events[k](e);
      if(!modal.open)events["main"+k](e);
    }
    fire("touchstart",32,60);
    fire("touchmove",32+dx,60+dy);
    mid();
    fire("touchend",32+dx,60+dy);
  }
  swipe(4,100);
  assert.equal(refreshed,1);
  swipe(120,4);
  assert.deepEqual(actions,[["tab","1"]]);
  assert.equal(refreshed,1);
  modal.open=true;
  swipe(120,0,()=>{form={dataset:{}}});
  swipe(-80,0);
  swipe(30,0);
  swipe(120,4,()=>{},true);
  assert.equal(modal.open,true);
  form.dataset.edited="1";
  submit={disabled:false};
  swipe(120,2);
  assert.equal(modal.open,true);
  allow=true;
  assert.equal(back(),true);
  assert.equal(modal.open,false);
  modal.open=true;
  cancel={click(){cancelled++}};
  swipe(120,0);
  assert.equal(cancelled,1);
});

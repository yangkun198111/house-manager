export function createDeposits({read, allowed, blank, visibleLedger, localDay, depositSummary, live, group, row, nameOf, esc, yuan, button, check, dialog, primary, input, cents, validDate, uid, write, depositLabels, setAgreement}) {
  function depositHeader(d){
    return '<section class="bondTotal"><span>金额</span><b>¥ '+yuan(d.balance)+'</b><div>'+
      [["实收",d.received],["退还",d.refunded],["扣除",d.deducted]].map(([label,n])=>
        '<span>'+label+'<strong>¥ '+yuan(n)+'</strong></span>').join("")+'</div></section>';
  }
  function deposits(){
    if(!allowed("bonds"))return blank("没有查看押金流水的权限");
    const db=visibleLedger(),today=localDay();
    const list=live(db,"contracts").map(c=>({c,d:depositSummary(db,c.uuid,today)}));
    const section=(title,rows)=>!rows.length?"":group(title+" · "+rows.length)+rows.map(({c,d})=>
      row(nameOf("houses",c.house_id)+" · "+nameOf("tenants",c.tenant_id),
        esc(c.start_date)+" 起 · 约定 ¥ "+yuan(c.deposit_cents)+"<br>实收 ¥ "+yuan(d.received)+" · 余额 ¥ "+yuan(d.balance),
        button("depositDetail","管理",c.uuid))).join("");
    return (db===read()?"":blank("仅统计可见房源"))+depositHeader(depositSummary(db,null,today))+
      section("在租",list.filter(x=>x.c.status==="active"))+
      section("退租待结清",list.filter(x=>x.c.status==="closed"&&x.d.balance))+
      section("历史租约",list.filter(x=>x.c.status==="closed"&&!x.d.balance))+
      (list.length?"":blank("暂无租约"));
  }
  function depositDetail(id) {
    const c=live(read(),"contracts").find(r=>r.uuid===id);
    check(c,"合同不存在");
    const d=depositSummary(read(),id,localDay());
    const records=live(read(),"deposit_records").filter(r=>r.contract_id===id).sort((a,b)=>b.paid_at.localeCompare(a.paid_at));
    dialog("押金详情",'<b>'+nameOf("houses",c.house_id)+" · "+nameOf("tenants",c.tenant_id)+'</b>'+
      depositHeader(d)+'<small>'+esc(c.start_date)+' 起 · 约定 ¥ '+yuan(c.deposit_cents)+'</small>'+
      (allowed("import")?button("setBond",c.deposit_cents?"修改押金":"设置押金",id):"")+
      (allowed("collect")&&d.received<c.deposit_cents?primary("depositReceive",c.status==="closed"?"补录已收押金":"收取押金",id):"")+
      (allowed("checkout")&&d.balance>0?'<div class="bondActions">'+primary("depositRefund","退还押金",id)+button("depositDeduct","扣除押金",id)+'</div>':"")+
      '<h3>押金流水</h3>'+(records.map(r=>row(depositLabels[r.kind]+" ¥ "+yuan(r.amount_cents),esc(r.paid_at+" · "+(r.remark||"无备注")))).join("")||blank("暂无押金流水"))+
      button("depositManager","返回押金管理"));
  }
  function depositEntry(id,kind) {
    const c=live(read(),"contracts").find(r=>r.uuid===id);
    check(c && allowed(kind==="receive"?"collect":"checkout"),"没有此项操作权限");
    const d=depositSummary(read(),id,localDay());
    const max=kind==="receive"?c.deposit_cents-d.received:d.balance;
    check(max>0,"当前无可登记金额");
    dialog(kind==="receive"?(c.status==="closed"?"补录已收押金":"收取押金"):depositLabels[kind],
      "<b>"+nameOf("houses",c.house_id)+" · "+nameOf("tenants",c.tenant_id)+"</b>"+
      input("amount","金额（元）",kind==="deduct"?"":(max/100).toFixed(2),"number").replace('min="0"','inputmode="decimal" min="0.01" max="'+(max/100).toFixed(2)+'"')+
      input("paid_at","发生日期",localDay(),"date")+
      input("remark","备注（选填）","","text",false),
      v=>{
        const amount=cents(v.amount);
        check(amount>0&&amount<=max,"押金金额超出可登记范围");
        check(validDate(v.paid_at)&&v.paid_at<=localDay(),"发生日期不能晚于今天");
        return write([["deposit_records",{uuid:uid(),contract_id:id,kind,amount_cents:amount,paid_at:v.paid_at,remark:v.remark}]]);
      },"确认"+depositLabels[kind],"","deposit:"+kind+":"+id);
  }

  function editAgreement(id){
    const c=live(read(),"contracts").find(r=>r.uuid===id);
    check(c&&allowed("import"),"请核对合同或权限");
    return dialog(c.deposit_cents?"修改押金":"设置押金",nameOf("houses",c.house_id)+" · "+nameOf("tenants",c.tenant_id)+
      input("amount","金额（元）",c.deposit_cents?c.deposit_cents/100:"","number"),v=>{
        const amount=cents(v.amount);
        check(amount>=depositSummary(read(),id).received,"金额不能低于累计实收");
        return setAgreement(id,amount);
      },"保存","","bond:"+id);
  }
  function makeRefund(contractId,paidAt,balance){
    check(allowed("checkout")&&allowed("bonds")&&balance>0,"没有退押权限或押金已结清");
    check(depositSummary(read(),contractId,paidAt).balance===balance,"押金余额已变化");
    return ["deposit_records",{uuid:uid(),contract_id:contractId,kind:"refund",paid_at:paidAt,amount_cents:balance,remark:"退租退押"}];
  }

  return Object.freeze({deposits, depositDetail, depositEntry, editAgreement, makeRefund});
}

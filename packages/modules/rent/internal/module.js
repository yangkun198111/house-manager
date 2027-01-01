export function createRent({read, visibleLedger, live, focusContract, group, button, primary, row, nameOf, esc, yuan, canCollectRent, localDay, active, check, allowed, depositSummary, dialog, input, cents, settle, blank, rentQuote, handoverDay}) {
  function rents() {
    const db = visibleLedger();
    const cs = live(db, "contracts").filter(
      (c) => c.status === "active" && (!focusContract || c.uuid === focusContract),
    );
    const payments = live(db, "rent_records")
      .filter((r) => !focusContract || r.contract_id === focusContract)
      .reverse();
    return (
      group(
        focusContract ? "合同详情" : "租赁合同",
        focusContract
          ? '<div class="leaseTools">'+button("focus", "全部合同")+'</div>'
          : '<div class="leaseTools">'+primary("contract", "＋ 新签合同")+'</div>',
      ) +

      (cs.map((c) =>
        '<div class="leaseCard">' +
        row(
          nameOf("houses", c.house_id) + " · " + nameOf("tenants", c.tenant_id),
          `<span class="leaseDates">${esc(c.start_date)} 至 ${esc(c.end_date)}</span><span class="leaseFacts"><span>月租 <b>¥ ${yuan(c.rent_cents)}</b></span></span><span class="leaseMeta">${c.pay_cycle} 个月一付 · ${c.next_due_date > c.end_date ? "已收齐" : handoverDay(c) ? "交接日 · 退租时核对" : "下次应收 " + esc(c.next_due_date)}</span>`,
          button("editContract", "编辑", c.uuid) + button("close", "退租", c.uuid) +
            (canCollectRent(c, localDay()) ? primary("pay", "收租", c.uuid) : ""),
        ) + (allowed("import")&&c.uuid.includes("-8ca5-a25b-")&&c.start_date<localDay()?button("reviewOpening","核对收租进度",c.uuid):"") + "</div>"
      ).join("") || blank("暂无在租合同")) +
      (live(db, "contracts").filter((c) => c.status === "closed" && (!focusContract || c.uuid === focusContract)).length
        ? group("已退租历史") +
          live(db, "contracts").filter((c) => c.status === "closed" && (!focusContract || c.uuid === focusContract))
            .map((c) => '<details class="archivedLease"><summary><b>' +
              nameOf("houses", c.house_id) + " · " + nameOf("tenants", c.tenant_id) +
              '</b></summary><div>' +
              esc(c.start_date) + " 至 " + esc(c.end_date) +
              "<br>月租 ¥ " + yuan(c.rent_cents) +
              '</div></details>').join("")
        : "") +

      group("历史记录") +
      (payments.length ? (() => {
        const recordCard = (r) => {
          const c = db.contracts.find((item) => item.uuid === r.contract_id);
          const house = c ? nameOf("houses", c.house_id) : "原合同";
          return '<details class="ledgerItem"><summary><span><b>¥ ' +
            yuan(r.amount_cents) + ' · ' + esc(r.remark || "收租") +
            '</b><small>' + esc(r.paid_at) + ' · ' + esc(house) +
            '</small></span><span class="expandLabel">详情</span></summary>' +
            '<div class="ledgerDetail">所属房源：' + esc(house) +
            '<br>租客：' + esc(c ? nameOf("tenants", c.tenant_id) : "原合同") +
            '<br>入账日期：' + esc(r.paid_at) +
            '<br>收租期间：' + esc(r.period_start) + ' 至 ' + esc(r.period_end) +
            '<br>金额：¥ ' + yuan(r.amount_cents) +
            '<br>备注：' + esc(r.remark || "无") + '</div></details>';
        };
        return '<section class="historyStack">' + recordCard(payments[0]) +
          (payments.length > 1
            ? '<details class="historyArchive"><summary>查看更早的 ' +
              (payments.length - 1) + ' 笔记录<span class="archiveChevron">⌄</span></summary>' +
              '<div class="historyArchiveItems">' + payments.slice(1).map(recordCard).join("") +
              '</div></details>'
            : '') + '</section>';
      })() : blank("暂无历史记录"))
    );
  }

  function collectDialog(id,close){
    const c=active(read()).find(r=>r.uuid===id);
    check(c,"合同已更新，请重新打开");
    const quote=close?null:rentQuote(c);
    const available=close&&allowed("bonds")&&allowed("checkout")?depositSummary(read(),id,localDay()).balance:0;
    dialog(close?"结清退租":"是否确定收租？",nameOf("houses",c.house_id)+
      (close?"<small>退租需联网确认。确认后才会释放房源并记账。</small>"+input("amount","实收尾款（元）","","number",false):
        " · 本期 "+c.next_due_date+" 至 "+quote.end+(quote.partial?"（按计租月天数折算）":"")+"，实收 ¥ "+yuan(quote.amount))+
      (available?'<label class="refundChoice"><input type="checkbox" name="refundAll">同时退还剩余押金 ¥ '+yuan(available)+'</label>':""),
      v=>settle(c,close?cents(v.amount||"0"):null,v.refundAll?available:0),
      close?"结清并释放房源":"确定收租","",close?"checkout:"+id:"");
  }

  return Object.freeze({rents, collectDialog});
}

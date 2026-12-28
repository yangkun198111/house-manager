export function createStatistics({read, allowed, dialog, button, select, houseOptions, modal, propertyStats, localDay, blank, row, esc, houseLabel, active, depositSummary, yuan, leasePhase}) {
  function vacancyRate(count, total) {
    return total
      ? ((count * 100) / total).toLocaleString("zh-CN", {
          maximumFractionDigits: 1,
        }) + "%"
      : "—";
  }
  function reportDialog() {
    dialog(
      "数据统计",
      '<div class="reportTabs">' +
        [
          ["rent", "租金"],
          ["vacancy", "空置率"],
          ["repair", "维修"],
          ["deposit", "押金"],
        ]
          .map(
            ([key, label]) =>
              `<button type="button" data-report="${key}">${label}</button>`,
          )
          .join("") +
        "</div>" +
        select(
          "reportHouse",
          "统计范围",
          [["", "全部房源"], ...houseOptions()],
          "",
        ) +
        '<div class="reportBody" aria-live="polite"></div>',
    );
    const picker = modal.querySelector("[name=reportHouse]"),
      body = modal.querySelector(".reportBody"),
      tabs = modal.querySelectorAll("[data-report]");
    let mode = "rent";
    function draw() {
      for (const tab of tabs)
        tab.setAttribute("aria-pressed", String(tab.dataset.report === mode));
      const stats = propertyStats(read(), localDay(), picker.value);
      if (!stats.total) {
        body.innerHTML = blank("暂无房源");
        return;
      }
      if (mode === "vacancy") {
        const { total, vacant, occupied } = stats;
        const percent = (vacant.length * 100) / total;
        body.innerHTML =
          `<section class="vacancyPanel"><div class="vacancyRing"><svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="43" stroke="#efe4cf"/><circle cx="50" cy="50" r="43" stroke="#e9b43b" pathLength="100" stroke-dasharray="${percent} 100" transform="rotate(-90 50 50)"/></svg><b>${vacancyRate(vacant.length, total)}</b></div><div>当前空置率<small>空置 ${vacant.length} 套 / 共 ${total} 套</small><small>已租 ${occupied} 套</small></div></section><h3>空置房源</h3>` +
          (vacant
            .map((h) =>
              row(
                esc(houseLabel(h)),
                esc(h.management_phone||""),
                button("house", "详情", h.uuid),
              ),
            )
            .join("") || blank("房源已全部出租"));
        return;
      }
      if(mode==="deposit") {
        if(!allowed("bonds")){body.innerHTML=blank("没有查看押金流水的权限");return;}
        const {receive,refund,deduct}=stats.deposit;
        const leases=active(read()).filter(c=>leasePhase(c,localDay())==="在租"&&(!picker.value||c.house_id===picker.value));
        const agreed=leases.reduce((n,c)=>n+c.deposit_cents,0);
        const missing=leases.reduce((n,c)=>n+Math.max(0,c.deposit_cents-depositSummary(read(),c.uuid,localDay()).received),0);
        body.innerHTML='<section class="reportSummary"><span>在租合同约定押金</span><b>¥ '+yuan(agreed)+'</b><small>尚未登记实收 ¥ '+yuan(missing)+'</small></section>'+
          '<section class="reportSummary"><span>当前未退押金</span><b>¥ '+yuan(receive.all-refund.all-deduct.all)+'</b><div><span>累计实收<br>¥ '+yuan(receive.all)+'</span><span>累计退还<br>¥ '+yuan(refund.all)+'</span><span>累计扣除<br>¥ '+yuan(deduct.all)+'</span></div></section>'+
          '<h3>本月实收 ¥ '+yuan(receive.month)+' · 退还 ¥ '+yuan(refund.month)+' · 扣除 ¥ '+yuan(deduct.month)+'</h3>'+
          '<h3>今年实收 ¥ '+yuan(receive.year)+' · 退还 ¥ '+yuan(refund.year)+' · 扣除 ¥ '+yuan(deduct.year)+'</h3>'+button('depositManager','打开押金管理');
        return;
      }
      const rent = mode === "rent",
        series = stats[mode],
        max = Math.max(...series.values, 1);
      body.innerHTML =
        `<section class="reportSummary"><span>本月${rent ? "实收租金" : "维修支出"}</span><b>¥ ${yuan(series.month)}</b><div><span>今年累计<br>¥ ${yuan(series.year)}</span><span>全部累计<br>¥ ${yuan(series.all)}</span></div></section>
   <small>${rent ? "" : "累计房东承担 ¥ " + yuan(series.landlord) + " · 租客承担 ¥ " + yuan(series.all - series.landlord)}</small>
   <h3>近 6 个月（元）</h3>` +
        stats.months
          .map(
            (month, index) =>
              `<div class="reportBar"><span>${month}</span><svg viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><rect width="${(series.values[index] * 100) / max}" height="10" fill="${rent ? "#edb431" : "#98856b"}"/></svg><b>${yuan(series.values[index])}</b></div>`,
          )
          .join("");
    }
    picker.onchange = draw;
    for (const tab of tabs)
      tab.onclick = () => {
        mode = tab.dataset.report;
        draw();
      };
    draw();
  }

  return Object.freeze({reportDialog, vacancyRate});
}

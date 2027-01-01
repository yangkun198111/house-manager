export function createDashboard({read, active, live, localDay, masked, dueGroups, filter, button, esc, firstLoad, last, warning, headerBar, blank, city, yuan, sum, dueSummary, query, primary, houseLabel, leasePhase}) {
  function home() {
    const db = read(),
      open = active(db),
      hs = live(db, "houses"),
      today = localDay();
    const cs=open.filter(c=>c.start_date<=today);
    const privateHome=masked()||hs.some(h=>masked(h.uuid));
    const alerts = dueGroups(open, today);
    const counts=[hs.length,cs.length,hs.length-cs.length];
    const filters=["","已租","空置"].map((key,i)=>
      `<button type="button" data-a="filter" data-id="${key}" aria-label="${key||"全部"}" aria-pressed="${filter===key}">${key||"全部"}<b>${counts[i]}</b></button>`).join("");
    if(firstLoad && !hs.length && !last)return headerBar(true)+blank(warning||"正在加载房源…");
    return `<section class="overview">
      <div class="balance">${headerBar(true)}
        ${city()}<div class="balanceValue"><strong>¥ ${privateHome?"••••":yuan(sum(cs.filter(c=>leasePhase(c,today)==="在租"),"rent_cents"))}<small> / 月</small></strong>${privateHome?"":button("reports","数据统计","","reportLink")}</div></div>
      <div class="stock">${["房源","已租","空置"].map((name,i)=>`<span>${name} <b>${counts[i]}</b></span>`).join("")}</div>
      </section>
      ${alerts.length && !privateHome ? button("due",dueSummary(alerts,today),"",alerts.some(g=>g.items.some(c=>c[g.field]<today))?"alert dueLink overdue":"alert dueLink") : ""}
      <div class="propertySearch"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg><input id="search" type="search" aria-label="搜索房源、地址或租客" placeholder="搜索房源或租客" value="${esc(query)}">${primary("house","＋ 新增房源")}</div>
      <div class="houseCards"><div class="occupancy" role="group" aria-label="房源筛选">${filters}</div><div id="houses">${houseList()}</div></div>`;
  }
  function houseList() {
    const leases=new Map(active(read()).map(c=>[c.house_id,c]));
    const tenants=new Map(live(read(),"tenants").map(t=>[t.uuid,t.name]));
    const term=query.trim().toLowerCase();
    const today=localDay();
    const rows=live(read(), "houses")
        .map((h) => {
          const c = leases.get(h.uuid),
            phase=c?leasePhase(c,today):"空置",
            status = c && phase!=="待起租" ? "已租" : "空置";
          const hidden=masked(h.uuid);
          if (
            (filter && filter !== status) ||
            term && (hidden || ![h.name,h.room_no,h.management_phone,h.address,tenants.get(c?.tenant_id)].some(v=>String(v??"").toLowerCase().includes(term)))
          )
            return "";
          const tenant=hidden?"••••":c ? tenants.get(c.tenant_id) || "未登记" : "待出租";
          const amount=hidden?"••••":yuan(c?.rent_cents ?? h.base_rent_cents);
          return `<article class="unitRow"><button type="button" data-a="house" data-id="${esc(h.uuid)}" class="unitLink">
            <span class="unitName"><b>${hidden?"••••":esc(houseLabel(h))}</b><small>${phase==="在租"?status:phase} · ${esc(tenant)}</small></span>
            <span class="unitPrice">¥ ${amount}<small>/月</small></span><span class="chevron" aria-hidden="true"></span>
          </button></article>`;
        })
        .filter(Boolean);
    if(!rows.length)return blank(query||filter?"暂无匹配房源":"暂无房源");
    if(rows.length<100)return rows.join("");
    const groups=[];
    for(let i=0;i<rows.length;i+=12){
      const chunk=rows.slice(i,i+12);
      groups.push(chunk.length===12?'<div class="unitGroup">'+chunk.join("")+'</div>':chunk.join(""));
    }
    return groups.join("");
  }
  // A view-only projection. Never use it for exports, validation or writes.

  return Object.freeze({home, houseList});
}

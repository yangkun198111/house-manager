export function createRepairs({read, visibleLedger, live, repairHouse, localDay, sum, blank, select, houseOptions, yuan, group, primary, row, esc, nameOf, button, input, allowed, dialog, modal, write, uid, cents, check}) {
  function repairs() {
    const db=visibleLedger();
    const list = live(db, "repairs")
      .filter((r) => !repairHouse || r.house_id === repairHouse)
      .sort((a, b) => b.repair_date.localeCompare(a.repair_date));
    const incurred=list.filter(r=>r.repair_date<=localDay());
    const months = Array.from({ length: 6 }, (_, i) => {
      const d = new Date();
      d.setMonth(d.getMonth() + i - 5, 1);
      return localDay(d).slice(0, 7);
    });
    const total = months.map((m) =>
      sum(
        incurred.filter((r) => r.repair_date.startsWith(m)),
        "cost_cents",
      ),
    );
    return (
      (db===read()?"":blank("仅统计可见房源"))+select(
        "repairHouse",
        "",
        [["", "全部房源"], ...houseOptions()],
        repairHouse,
      ) +
      `<section class="card"><div class="repairTotals"><span>累计维修<b>¥ ${yuan(sum(incurred, "cost_cents"))}</b></span><span>房东承担<b>¥ ${yuan(
        sum(
          incurred.filter((r) => r.payer === "房东"),
          "cost_cents",
        ),
      )}</b></span></div><h3>近 6 个月</h3><div class="chart">${months.map((m, i) => `<div>${yuan(total[i])}<meter min="0" max="${Math.max(1, ...total)}" value="${total[i]}"></meter>${m.slice(5)} 月</div>`).join("")}</div></section>` +
      group("维修明细", primary("repair", "添加维修")) +
      (list
        .map((r) =>
          row(
            esc(r.item) + " · " + nameOf("houses", r.house_id),
            r.repair_date + " · " + r.payer + "承担",
            button("repair", "¥ " + yuan(r.cost_cents) + " ›", r.uuid),
          ),
        )
        .join("") || blank("暂无维修记录"))
    );
  }
  function editRepair(id) {
    const kind="repairs";
    const r = read().repairs.find((v) => v.uuid === id);
    check(houseOptions().length, "请先新增房源");
    const body =
      select("house_id", "房屋", houseOptions(), r?.house_id || repairHouse) +
      input("item", "维修项目", r?.item) +
      input("repair_date", "维修日期", r?.repair_date || localDay(), "date").replace('type="date"','type="date" max="'+localDay()+'"') +
      '<div class="moneyField">' + input("cost", "金额（元）", r ? r.cost_cents / 100 : "", "number") + "</div>" +
      select(
        "payer",
        "承担方",
        [
          ["房东", "房东"],
          ["租客", "租客"],
        ],
        r?.payer,
      );
    if (!allowed(kind)) {
      dialog(
        "维修记录 · 只读",
        body + input("remark", "备注", r?.remark, "text", false),
      );
      modal
        .querySelectorAll("input, select")
        .forEach((el) => (el.disabled = true));
      return;
    }
    dialog(
      r ? "维修记录" : "添加维修",
      body +
        input("remark", "备注", r?.remark, "text", false) +
        (r ? button("delete", "移入回收站", kind + ":" + id, "danger") : ""),
      (v) => {
        check(v.repair_date<=localDay(),"维修日期不能晚于今天");
        return write([
          [
            kind,
            {
              ...v,
              uuid: id || uid(),
              cost_cents: cents(v.cost),
            },
          ],
        ]);
      },
    );
  }


  return Object.freeze({repairs, editRepair});
}

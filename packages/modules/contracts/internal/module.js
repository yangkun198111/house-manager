export function createContracts({read, allowed, check, live, select, houseOptions, input, dialog, cents, active, validDate, modal, uid, localDay, day, nextDue, yuan, write, rentQuote}) {
  function checkTerm(v){
    const cycle=Number(v.cycle);
    check([1,3,6,12].includes(cycle),"付款周期无效");
    check(validDate(v.start_date)&&validDate(v.end_date)&&v.end_date>=v.start_date,"请检查合同日期");
    if(cycle===1)return;
    let due=v.start_date;
    while(due<v.end_date && due.slice(0,4)<"9999")due=nextDue(v.start_date,due,cycle);
    if(due===v.start_date||due<v.end_date||!validDate(due)||
      (v.end_date!==day(due,-1)&&v.end_date!==due))
      check(false,"租期须符合每 "+cycle+" 个月的付款周期，请核对到期日");
  }
  function editContract(id) {
    check(allowed("import"), "没有合同编辑权限");
    const c = read().contracts.find((item) => item.uuid === id && !item.is_deleted);
    check(c && c.status === "active", "只能编辑有效合同");
    const tenant = read().tenants.find((item) => item.uuid === c.tenant_id);
    check(tenant, "未找到合同对应的租客资料");
    const hasPayments = live(read(), "rent_records").some((item) => item.contract_id === id);
    const lockHouse=hasPayments||[...read().deposit_records,...read().rent_records].some(x=>x.contract_id===id);
    const fields =
      '<div class="contractFields">' +
      '<div class="fullRow">' + select("house_id", "签约房源", houseOptions(), c.house_id) + "</div>" +
      '<strong class="fullRow leaseTitle">租客信息</strong>' +
      input("name", "租客姓名", tenant.name) +
      input("phone", "手机（选填）", tenant.phone, "tel", false) +
      '<div class="fullRow">' + input("id_card", "证件号码（选填）", tenant.id_card, "text", false) + "</div>" +
      '<strong class="fullRow leaseTitle">租期与租金</strong>' +
      input("start_date", "起租日", c.start_date, "date") +
      input("end_date", "到期日", c.end_date, "date") +
      '<div class="moneyField fullRow">' + input("rent", "月租金（元）", c.rent_cents / 100, "number") + "</div>" +
      '<fieldset class="fullRow leaseCycle"><legend>付款周期</legend><div>' +
      [[1, "月付"], [3, "季付"], [6, "半年付"], [12, "年付"]]
        .map(([n, label]) => `<label><input type="radio" name="cycle" value="${n}" ${c.pay_cycle === n ? "checked" : ""}><span>${label}</span></label>`)
        .join("") +
      '</div></fieldset></div>';
    dialog("编辑合同", fields, (v) => {
      check(allowed("import"), "没有合同编辑权限");
      check(v.name.trim(), "请填写租客姓名");
      const tenantUpdate = ["tenants", { ...tenant, name: v.name.trim(), phone: v.phone, id_card: v.id_card }];
      if (hasPayments) return write([tenantUpdate]);
      check(validDate(v.start_date) && validDate(v.end_date) && v.end_date >= v.start_date, "请检查合同日期");
      if(lockHouse)v.house_id=c.house_id;
      check(!active(read()).some((item) => item.uuid !== id && item.house_id === v.house_id), "该房源已有有效合同");
      const rent_cents = cents(v.rent);
      const pay_cycle = Number(v.cycle);
      if(c.start_date!==v.start_date||c.end_date!==v.end_date||pay_cycle!==c.pay_cycle)checkTerm(v);
      check([1, 3, 6, 12].includes(pay_cycle), "付款周期无效");
      return write([
        tenantUpdate,
        ["contracts", {
          ...c, house_id: v.house_id, start_date: v.start_date, end_date: v.end_date,
          rent_cents, pay_cycle, next_due_date: c.start_date===v.start_date?c.next_due_date:v.start_date,
        }],
      ]);
    }, "保存修改", "", "lease:"+id);
    modal.classList.add("entryDialog");
    if(lockHouse)modal.querySelector("form").elements.house_id.disabled=true;
    if (hasPayments) {
      const form = modal.querySelector("form");
      for (const key of ["house_id", "start_date", "end_date", "rent"]) form.elements[key].disabled = true;
      for (const radio of form.querySelectorAll('input[name="cycle"]')) radio.disabled = true;
    }
  }

  function sign(id) {
    const options = houseOptions().filter(
      ([h]) => !active(read()).some((c) => c.house_id === h),
    );
    check(options.length, "请先新增空置房源");
    const h = read().houses.find((h) => h.uuid === (id || options[0][0]));
    dialog(
      "新签合同",
      '<div class="contractFields">' +
        '<div class="fullRow">' +
        select("house_id", "签约房源", options, id) +
        "</div>" +
        '<strong class="fullRow leaseTitle">租客信息</strong>' +
        input("name", "租客姓名") +
        input("phone", "手机（选填）", "", "tel", false) +
        '<div class="fullRow">' +
        input("id_card", "证件号码（选填）", "", "text", false) +
        "</div>" +
        '<strong class="fullRow leaseTitle">租期与租金</strong>' +
        input("start_date", "起租日", localDay(), "date") +
        input(
          "end_date",
          "到期日",
          day(nextDue(localDay(), localDay(), 12), -1),
          "date",
        ) +
        '<div class="moneyField fullRow">' + input("rent", "月租金（元）", h.base_rent_cents ? h.base_rent_cents / 100 : "", "number") + "</div>" +
        '<fieldset class="fullRow leaseCycle"><legend>付款周期</legend><div>' +
        [
          [1, "月付"],
          [3, "季付"],
          [6, "半年付"],
          [12, "年付"],
        ]
          .map(
            ([value, label]) =>
              `<label><input type="radio" name="cycle" value="${value}" ${value === 1 ? "checked" : ""}><span>${label}</span></label>`,
          )
          .join("") +
        '</div></fieldset><div class="fullRow rentPreview" aria-live="polite"><span>首期租金</span><b></b></div></div>',
      (v) => {
        checkTerm(v);
        const tenant_id = uid();
        return write([
          ["tenants", { ...v, uuid: tenant_id, remark: "" }],
          [
            "contracts",
            {
              ...v,
              tenant_id,
              uuid: uid(),
              pay_cycle: +v.cycle,
              rent_cents: cents(v.rent),
              deposit_cents: 0,
              next_due_date: v.start_date,
              status: "active",
            },
          ],
        ]);
      }, "保存", "", "sign:"+(id||"new"),
    );
    const form = modal.querySelector("form"),
      { house_id, start_date, end_date, rent, cycle } = form.elements;
    let autoEnd = true;
    const updateRent = () => {
      const preview = form.querySelector(".rentPreview b");
      try {
        preview.textContent =
          "¥ " + yuan(rentQuote({rent_cents:cents(rent.value),pay_cycle:Number(cycle.value),start_date:start_date.value,next_due_date:start_date.value,end_date:end_date.value}).amount);
      } catch {
        preview.textContent = "—";
      }
    };
    house_id.onchange = () => {
      const house = read().houses.find((x) => x.uuid === house_id.value);
      rent.value = house.base_rent_cents ? house.base_rent_cents / 100 : "";
      updateRent();
    };
    rent.min = "0";
    rent.inputMode = "decimal";
    rent.oninput = updateRent;
    cycle.forEach((el) => (el.onchange = updateRent));
    end_date.oninput = () => {
      autoEnd = false;
      updateRent();
    };
    start_date.onchange = () => {
      const start = start_date.value;
      end_date.min = start;
      if (autoEnd && validDate(start) && start < "9999-01-01")
        end_date.value = day(nextDue(start, start, 12), -1);
      updateRent();
    };
    end_date.min = start_date.value;
    updateRent();
  }


  return Object.freeze({editContract, sign});
}

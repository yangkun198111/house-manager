export function createHouses({read, currentTurn, ownerScope, uid, allowed, masked, dialog, privacyButton, blank, vaultRecord, vaultConflict, esc, button, utilityCipher, active, input, utilityPanel, modal, check, utilityTypes, write, cents, bindUtilities}) {
  async function editHouse(id) {
    const owner = ownerScope,
      turn = currentTurn(),
      r = read().houses.find((h) => h.uuid === id),
      house = id || uid(),
      canEdit = allowed("houses");
    if(id&&masked(id))return dialog("房源详情"+privacyButton(masked()?"":id),blank("房源信息已隐藏"));
    const saved = vaultRecord(house);
    if(canEdit && vaultConflict(house)){
      return dialog("水电煤资料冲突",esc(r.name)+" · 两台设备的资料不同，请选择保留的版本。"+
        button("cloudUtilities","使用云端版本",house)+button("localUtilities","保留本机并上传",house));
    }
    let values = {},
      failed = false;
    if (saved && canEdit) {
      try {
        values = await utilityCipher(owner, house, saved, false);
      } catch {
        failed = true;
      }
    }
    if (turn !== currentTurn() || canEdit !== allowed("houses")) return;
    const lease=r && active(read()).find(c=>c.house_id===r.uuid);
    const action=!r ? "" : lease ? button("focus","查看合同",lease.uuid) : button("contract","签约",r.uuid);
    const body =
      '<div class="roomFields">' +
      input("name","小区名",r?.name)+
      input("room_no","房号",r?.room_no,"text",false)+
      input("base","月租（元）",r?r.base_rent_cents/100:"","number")+
      '<div class="fullRow houseContact">'+
      input("area","面积（㎡）",r?.area,"number",false)+
      input("management_phone","管理处电话",r?.management_phone,"tel",false)+"</div>"+
      input("remark","备注",r?.remark,"text",false)+"</div>";
    if (!canEdit) {
      dialog("房源详情 · 只读", action + body);
      modal.querySelectorAll("input").forEach((el) => (el.disabled = true));
      return;
    }
    dialog(
      r ? "房源详情"+privacyButton(id) : "新增房源",
      action + body +
        (failed
          ? "<small>本机账号密码暂时无法解密，保存房源将保留原加密记录。</small>"
          : utilityPanel()) +
        (r ? button("delete", "删除", "houses:" + id, "danger") : ""),
      async (v) => {
        const form = modal.querySelector("form"),
          panel = form.querySelector(".utilities");
        let local;
        if (panel) {
          check(saved===vaultRecord(house) && !vaultConflict(house),"水电煤资料已更新，请重新打开房源");
          const data = { mode: panel.dataset.mode };
          let filled = false;
          for (const [key] of utilityTypes) {
            const account = panel
                .querySelector("#" + key + "Account")
                .value.trim(),
              password = panel.querySelector("#" + key + "Secret").value;
            data[key] = { account, password };
            if (account || password) filled = true;
          }
          try {
            local = JSON.stringify(values)===JSON.stringify(data) || (!saved&&!filled&&data.mode==="full") ? undefined :
              filled || data.mode !== "full"
                ? await utilityCipher(owner, house, data, true)
                : null;
          } catch {
            throw Error("无法加密保存，请检查本机存储权限");
          }
        }
        if (turn !== currentTurn() || !modal.open || !form.isConnected) return;
        if(panel)check(saved===vaultRecord(house)&&!vaultConflict(house),"水电煤资料已更新，请重新打开房源");
        await write(
          [
            [
              "houses",
              {
                address:r?.address??"",meter_info:r?.meter_info??"",
                ...v,
                uuid: house,
                base_rent_cents: cents(v.base),
                deposit_cents: r?.deposit_cents ?? 0, // Preserve legacy data on edits only.
              },
            ],
          ],
          local,
        );
      }, "保存", "", "house:"+(id||"new"),
    );
    const link=modal.querySelector('[data-a="contract"],[data-a="focus"]');
    if(link&&modal.querySelector("footer")?.prepend)modal.querySelector("footer").prepend(link);
    if(link) modal.querySelector("form").addEventListener("input",()=>{
      link.disabled=true;
      link.textContent="请先保存房源修改";
    },{once:true});
    const panel = modal.querySelector(".utilities");
    if (panel) bindUtilities(panel, values);
  }

  return Object.freeze({editHouse});
}

export function createMembers({rightsFor, memberName, esc, input, permissionKeys, allows, permissionLabels, dialog, select, button, check, memberRequest, modal, primary, permissionSummary, accountId}) {
  function memberEditor(m) {
    const existing = !!m;
    const preset =
      m?.role === "admin" ? "admin" : rightsFor(m).length ? "custom" : "view";
    const identity = existing
      ? "<b>" + esc(memberName(m)) + "</b><small>" + esc(m.account) + "</small>"
      : input("account", "受邀人邮箱", "", "email");
    const options = permissionKeys
      .map(
        (k) =>
          `<label class="grant"><input type="checkbox" name="${k}" ${allows(m, k) ? "checked" : ""}><span>${permissionLabels[k]}</span></label>`,
      )
      .join("");
    dialog(
      existing ? "编辑权限" : "添加成员",
      identity +
        select(
          "preset",
          "权限方案",
          [
            ["view", "仅查看"],
            ["custom", "自定义权限"],
            ["admin", "管理员 · 全部业务和成员管理"],
          ],
          preset,
        ) +
        '<div class="grants">' +
        options +
        '</div>' +
        button("members", "返回成员列表"),
      async (v) => {
        const admin = v.preset === "admin";
        const rights = admin
          ? permissionKeys
          : permissionKeys.filter((k) => v[k] === "on");
        check(
          !rights.includes("trash") ||
            rights.includes("houses") ||
            rights.includes("repairs"),
          "删除与恢复需同时勾选房源维护或维修登记",
        );
        await memberRequest({
          account: m?.account || v.account.trim(),
          role: admin ? "admin" : "member",
          status: m?.status ?? 1,
          rights,
          createOnly: !existing,
        });
        await members();
      },
      existing ? "保存权限" : "发送邀请",
    );
    const form = modal.querySelector("form"),
      presetInput = form.elements.preset;
    function refresh(reset) {
      const admin = presetInput.value === "admin";
      for (const key of permissionKeys) {
        const box = form.elements[key];
        if (admin || presetInput.value === "view") box.checked = admin;
        else if (reset) box.checked = false;
        box.disabled = admin;
      }
    }
    presetInput.onchange = () => refresh(true);
    for (const k of permissionKeys)
      form.elements[k].onchange = () => {
        presetInput.value = permissionKeys.some(
          (key) => form.elements[key].checked,
        )
          ? "custom"
          : "view";
        refresh(false);
      };
    refresh(false);
  }
  async function members() {
    const { members: list, pending = [], canRemove=false } = await memberRequest();
    dialog(
      "成员管理",
      primary("addMember", "添加成员") +
        pending
          .map(
            (i) =>
              '<section class="member"><b>' +
              esc(i.email) +
              "</b><small>待对方确认 · " +
              permissionSummary(i) +
              "</small><small>" +
              new Date(i.expires_at).toLocaleString() +
              " 到期</small>" +
              button("cancelInvite", "撤回邀请", i.id) +
              "</section>",
          )
          .join("") +
        list
          .map((m) => {
            const own = m.user_id === accountId;
            const locked = own || m.role === "owner";
            const detail = (m.status ? "" : "已停用 · ") + permissionSummary(m);
            return (
              '<section class="member"><b>' +
              esc(memberName(m)) +
              (own ? "（我）" : "") +
              "</b><small>" +
              esc(m.account) +
              "</small><small>" +
              detail +
              "</small>" +
              (own
                ? button("rename", "修改昵称", "members")
                : locked
                  ? ""
                  : button("editMember", "编辑权限", JSON.stringify(m)) +
                    button(
                      "toggle",
                      m.status ? "停用" : "启用",
                      JSON.stringify(m),
                    ) + (canRemove ? button("removeMember","移除",JSON.stringify(m),"bookDanger") : "")) +
              "</section>"
            );
          })
          .join(""),
    );
  }

  return Object.freeze({memberEditor, members});
}

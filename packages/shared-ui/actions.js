async function exportData(csv) {
  check(allowed("export"), "没有导出权限");
  const now = Date.now(),
    body = encodeFile(scope, state.db, csv, now);
  const name =
    "house-manager-" +
    scope.workspace_id +
    "-" +
    now +
    (csv ? ".csv" : ".json");
  if (native) return bridge("export", name, body);
  const a = document.createElement("a");
  a.download = name;
  a.href = URL.createObjectURL(
    new Blob([body], { type: csv ? "text/csv" : "application/json" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function importData(text) {
  check(allowed("import"), "没有导入权限");
  const changes = decodeFile(scope, text);
  dialog(
    "确认合并",
    `将导入 ${changes.length} 条记录，同编号记录会被覆盖。`,
    () => commit(changes),
    "确认导入",
  );
}
const rightHelp = {
  houses: "新增或修改房屋档案",
  lease: "登记租客并签订新合同",
  collect: "确认租金入账并更新交租日",
  checkout: "结清尾款、归档合同并释放房源",
  repairs: "新增或修改维修记录",
  trash: "删除或恢复有维护权限的房源和维修记录",
  export: "将本账本数据导出为 JSON 或 CSV",
};
function memberEditor(m) {
  const existing = !!m;
  const preset =
    m?.role === "admin" ? "admin" : rightsFor(m).length ? "custom" : "view";
  const identity = existing
    ? "<b>" + esc(memberName(m)) + "</b><small>" + esc(m.account) + "</small>"
    : input("account", "受邀人邮箱", "", "email") +
      "<small>邀请邮件 7 天内有效。对方用此邮箱登录并确认后才会加入。</small>";
  const options = permissionKeys
    .map(
      (k) =>
        `<label class="grant"><input type="checkbox" name="${k}" ${allows(m, k) ? "checked" : ""}><span>${permissionLabels[k]}<small>${rightHelp[k]}</small></span></label>`,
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
      "<small>所有启用的成员都能查看本账本全部房源、合同、流水和维修记录。</small>" +
      '<div class="grants">' +
      options +
      '</div><small id="grantNote"></small>' +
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
      await post(scope.workspace_id + "/members", {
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
    const bulk = writeKeys.every((k) => form.elements[k].checked);
    form.querySelector("#grantNote").textContent = admin
      ? "可管理其他成员及管理员，不能修改所有者或自己。"
      : bulk
        ? "已勾选全部业务写入权限，可导入数据、覆盖历史记录和恢复备份。"
        : "勾选需要的操作。全部业务写入权限开启后，才可导入或恢复备份。";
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
  const { members: list, pending = [] } = await post(
    scope.workspace_id + "/members",
  );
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
          const own = m.user_id === scope.account_id;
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
                  )) +
            "</section>"
          );
        })
        .join(""),
  );
}
async function deviceKey(account) {
  const data = new TextEncoder().encode(account.trim().toLowerCase());
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return (
    "trust_" +
    Array.from(bytes, (n) => n.toString(16).padStart(2, "0")).join("")
  );
}
async function updateTrust() {
  const form = document.querySelector("#auth");
  if (
    !form ||
    form.dataset.register === "true" ||
    form.dataset.migrate === "true"
  )
    return;
  const { account, otp, trust } = form.elements,
    email = account.value;
  const trusted =
    account.validity.valid && (await storage.get(await deviceKey(email)));
  if (!form.isConnected || account.value !== email) return;
  otp.disabled = form.querySelector("#otpFields").hidden = !!trusted;
  form.querySelector("#trustHint").textContent = trusted
    ? trust.checked
      ? "此设备已验证，输入密码即可登录"
      : "本次用密码登录，登录后取消信任"
    : trust.checked
      ? "下次登录免邮箱验证，公共设备请取消勾选"
      : "下次登录仍需邮箱验证";
}
async function showInvites(body = {}) {
  const current = session;
  const { books, invitations } = await post("invitations", body);
  if (session !== current) return;
  current.invitations = invitations;
  if (books.some((b) => b.id === current.current)) current.books = books;
  await storage.set("session", current);
  if (session !== current) return;
  render();
  if (body.action) {
    modal.close();
    notify(
      body.action === "accept" ? "已加入，可在管理账本中切换" : "已拒绝邀请",
    );
    return;
  }
  dialog(
    "账本邀请",
    invitations
      .map(
        (i) =>
          '<section class="member"><b>' +
          esc(bookTitle(i)) +
          "</b><small>邀请人：" +
          esc(i.inviterName || "") +
          " " +
          esc(i.inviter) +
          "</small><small>" +
          roles[i.role] +
          " · " +
          permissionSummary(i) +
          "</small><small>" +
          new Date(i.expires_at).toLocaleString() +
          " 到期</small>" +
          button("review", "核对邀请", i.id) +
          button("decline", "拒绝", i.id) +
          "</section>",
      )
      .join("") || "<small>暂无待确认的邀请</small>",
  );
}
const resendTimes = new Map();
let otpTimer;
function updateSendButton() {
  clearTimeout(otpTimer);
  const form = document.querySelector("#auth");
  if (!form) return;
  const button = form.querySelector("[data-a=sendCode]");
  if (button.dataset.pending) return;
  const account = form.elements.account.value.trim().toLowerCase();
  const left = Math.ceil(((resendTimes.get(account) || 0) - Date.now()) / 1000);
  button.disabled = left > 0;
  button.textContent = left > 0 ? left + " 秒后重发" : "发送验证码";
  if (left > 0) otpTimer = setTimeout(updateSendButton, 500);
}
async function requestCode() {
  const form = document.querySelector("#auth");
  const account = form.elements.account.value.trim().toLowerCase();
  const btn = form.querySelector("[data-a=sendCode]");
  if (btn.disabled || !form.elements.account.reportValidity()) return;
  const migrate = form.dataset.migrate === "true";
  if (migrate && !form.elements.legacy.reportValidity()) return;
  const purpose = form.dataset.register === "true" ? "register" : "login";
  btn.disabled = true;
  form.elements.otp.value = "";
  btn.dataset.pending = "1";
  btn.textContent = "发送中…";
  try {
    const result = await post(
      migrate ? "migrate-email-code" : "send-code",
      {
        account,
        purpose,
        code: form.elements.code?.value,
        legacy: form.elements.legacy?.value,
        password:
          purpose === "login" ? form.elements.password.value : undefined,
      },
      false,
    );
    resendTimes.set(account, Date.now() + result.retry_after * 1000);
    if (
      form.isConnected &&
      form.elements.account.value.trim().toLowerCase() === account
    ) {
      form.elements.otp.focus();
      notify("验证邮件已发送，5 分钟内有效");
    }
  } catch (e) {
    if (form.isConnected)
      notify(e instanceof TypeError ? "无法发送，请检查网络" : e.message);
  } finally {
    delete btn.dataset.pending;
    updateSendButton();
  }
}
function bookTitle(book) {
  const nickname =
    book.role === "owner" ? session.nickname : book.ownerNickname;
  return book.name === "我的账本" && nickname ? nickname + "的账本" : book.name;
}
function profileCard(origin) {
  return (
    '<section class="profile"><small>我的账号</small>' +
    row(
      esc(session.username || "…"),
      esc(session.email || ""),
      button("rename", "修改昵称", origin),
    ) +
    "</section>"
  );
}
function memberName(m) {
  return m.user_id === scope.account_id
    ? session.username
    : m.nickname || m.account.split("@")[0];
}
async function refreshBooks(payload = {}) {
  const current = session;
  const { books, profile, createdId } = await post("books", payload);
  if (current !== session) return false;
  if (!books.some((b) => b.id === scope.workspace_id)) {
    await sync();
    return false;
  }
  Object.assign(current, profile, { books });
  if (createdId) {
    await switchTo(current, createdId);
    return false;
  }
  await storage.set("session", current);
  if (current !== session) return false;
  render();
  return true;
}
function manageBooks() {
  function section(title, owned) {
    const books = session.books.filter((b) => (b.role === "owner") === owned);
    if (!books.length) return "";
    return (
      '<section class="bookGroup"><h3>' +
      title +
      "</h3>" +
      books
        .map((book) => {
          const active = scope.workspace_id === book.id;
          const info = owned
            ? book.name === "我的账本"
              ? "跟随我的昵称"
              : "独立账本名"
            : roles[book.role] +
              (book.ownerNickname
                ? " · 所有者 " + esc(book.ownerNickname)
                : "");
          return row(
            esc(bookTitle(book)),
            info,
            (owned ? button("renameBook", "改名", book.id) : "") +
              (active
                ? '<em class="green">当前</em>'
                : button("switch", "切换", book.id)),
          );
        })
        .join("") +
      "</section>"
    );
  }
  dialog(
    "管理账本",
    profileCard("books") +
      section("我创建的账本", true) +
      section("我加入的账本", false) +
      '<label>新账本名称<input name="name" required maxlength="40" placeholder="例如：公寓、商铺"></label>',
    async ({ name }) => {
      await refreshBooks({ name: name.trim() });
    },
    "创建账本",
  );
}
function renameBook(id) {
  const book = session.books.find((b) => b.id === id && b.role === "owner");
  check(book, "仅所有者可以修改账本名");
  dialog(
    "修改账本名称",
    '<label>账本名称<input name="name" maxlength="40" value="' +
      esc(book.name === "我的账本" ? "" : book.name) +
      '" placeholder="' +
      esc(bookTitle({ ...book, name: "我的账本" })) +
      '"></label>' +
      "<small>所有成员都能看到新名称。留空保存可恢复跟随所有者昵称。</small>" +
      button("backBooks", "返回管理账本"),
    async ({ name }) => {
      if (await refreshBooks({ renameId: id, name: name.trim() || "我的账本" }))
        manageBooks();
    },
    "保存账本名",
  );
}
function accountPanel() {
  const pending = state.queue.length;
  const description = pending
    ? "当前账本有 " +
      pending +
      " 条待同步操作，切换后仍保存在本机，重新登录原账号后继续同步。"
    : "切换后将退出当前账号，请用另一个邮箱登录。";
  dialog(
    "切换账号",
    profileCard("account") +
      "<p>" +
      description +
      "</p>" +
      primary("logout", "使用其他账号登录"),
  );
}
function renameProfile(origin) {
  dialog(
    "修改昵称",
    '<label>账号昵称<input name="nickname" type="text" maxlength="24" autocomplete="nickname" value="' +
      esc(session.nickname ?? session.username ?? "") +
      '" placeholder="输入昵称"></label>' +
      "<small>最多 24 个字符。昵称会显示在成员列表和默认账本中，留空恢复默认用户名。登录邮箱保持不变。</small>",
    async ({ nickname }) => {
      const current = session;
      const profile = await post("profile", { nickname: nickname.trim() });
      if (current !== session) return;
      Object.assign(current, profile);
      await storage.set("session", current);
      if (current !== session) return;
      render();
      if (origin === "books") manageBooks();
      else if (origin === "members") await members();
      else if (origin === "settings") modal.close();
      else accountPanel();
    },
    "保存昵称",
  );
}
async function act(a, id) {
  if (a === "sendCode") return requestCode();
  if (a === "dismiss") return modal.close();
  if (a === "login" || a === "register") {
    if (location.hash === "#migrate-email") location.hash = "";
    return authView(a === "register");
  }
  if (!session) return;
  const db = state.db;
  switch (a) {
    case "tab":
      page = +id;
      focusContract = "";
      return render();
    case "filter":
      filter = id;
      return render();
    case "focus":
      focusContract = id;
      page = 1;
      return render();
    case "house":
      return edit("houses", id);
    case "repair":
      return edit("repairs", id);
    case "contract":
      return sign(id);
    case "pay":
    case "close": {
      const c = active(db).find((r) => r.uuid === id),
        close = a === "close";
      return dialog(
        close ? "结清退租" : "是否确定收租？",
        nameOf("houses", c.house_id) +
          (close
            ? input("amount", "实收尾款（元）", 0, "number")
            : ` · 本期 ${c.next_due_date} 起，实收 ¥ ${yuan(c.rent_cents * c.pay_cycle)}`),
        (v) =>
          commit(payment(c, uid(), localDay(), close ? cents(v.amount) : null)),
        close ? "结清并释放房源" : "确定收租",
      );
    }
    case "delete":
    case "restore": {
      const [k, key] = id.split(":");
      const r = db[k].find((v) => v.uuid === key);
      return commit([[k, { ...r, is_deleted: a === "delete" ? 1 : 0 }]]);
    }
    case "trash":
      return dialog(
        "回收站",
        types
          .flatMap((k) =>
            db[k]
              .filter((r) => r.is_deleted)
              .map((r) =>
                row(
                  esc(r.name || r.item || r.uuid),
                  new Date(r.deleted_at).toLocaleDateString(),
                  button("restore", "恢复", k + ":" + r.uuid),
                ),
              ),
          )
          .join("") || blank("回收站为空"),
      );
    case "account":
      return accountPanel();
    case "rename":
      return renameProfile(id);
    case "renameBook":
      return renameBook(id);
    case "backBooks":
      return manageBooks();
    case "books":
      if (navigator.onLine)
        try {
          if (!(await refreshBooks())) return;
        } catch (e) {
          if (!(e instanceof TypeError)) throw e;
        }
      return manageBooks();
    case "switch":
      return switchTo(session, id);
    case "sync":
      return sync();
    case "forget": {
      const current = session,
        key = await deviceKey(current.email);
      const token = await storage.get(key);
      if (current !== session) return;
      await post("forget-device", { device_token: token });
      await storage.remove(key);
      if (current !== session) return;
      current.trusted = false;
      await storage.set("session", current);
      render();
      notify("下次登录需要邮箱验证");
      return;
    }
    case "inbox":
      return showInvites();
    case "decline":
      return showInvites({ action: "decline", id });
    case "review": {
      const i = session.invitations.find((x) => x.id === id);
      check(i, "邀请已失效");
      return dialog(
        "确认账本邀请",
        "<b>" +
          esc(bookTitle(i)) +
          "</b><small>邀请人：" +
          esc(i.inviter) +
          "</small><small>" +
          roles[i.role] +
          " · " +
          permissionSummary(i) +
          '</small><label>邀请确认码<input name="inviteCode" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="邀请邮件中的 6 位数字"></label>',
        (v) => showInvites({ id, action: "accept", code: v.inviteCode }),
        "确认加入",
      );
    }
    case "cancelInvite":
      await post(scope.workspace_id + "/members", { cancelId: id });
      return members();
    case "members":
      return members();
    case "addMember":
      return memberEditor();
    case "editMember":
      return memberEditor(JSON.parse(id));
    case "toggle": {
      const m = JSON.parse(id);
      await post(scope.workspace_id + "/members", {
        account: m.account,
        role: m.role,
        rights: rightsFor(m),
        status: 1 - m.status,
      });
      return members();
    }
    case "resolve":
      return dialog(
        "同步已暂停",
        `<p>本机有 ${state.queue.length} 条操作未同步。${allowed("export") ? "请先导出本机副本。" : "可联系管理员调整权限。"}放弃后无法恢复。</p>` +
          button("json", "导出本机副本"),
        async () => {
          const { db, rev, membership } = await post(
            scope.workspace_id + "/sync",
            {
              ...scope,
              cursor: 0,
              clock: Date.now(),
            },
          );
          validate(db);
          await updateMembership(membership);
          await save({
            ...state,
            queue: [],
            denied: false,
            cursor: rev,
            db,
            last: Date.now(),
          });
          modal.close();
          blocked = false;
          warning = "";
          reminders();
          render();
        },
        "放弃本机修改并重新下载",
      );
    case "json":
    case "csv":
      return exportData(a === "csv");
    case "restoreBackup": {
      const text = await storage.get("backup_" + partition(scope));
      check(text, "暂无备份");
      return importData(text);
    }
    case "import": {
      const f = document.createElement("input");
      f.type = "file";
      f.accept = ".csv,.json";
      const turn = epoch;
      f.onchange = async () => {
        try {
          if (f.files[0]) {
            const body = await f.files[0].text();
            if (turn === epoch) await importData(body);
          }
        } catch (e) {
          showError(e);
        }
      };
      return f.click();
    }
    case "permissions":
      return dialog(
        "权限自检",
        native
          ? esc(await bridge("permissions"))
          : "浏览器模式 · 本机分区存储，系统提醒需安装客户端",
      );
    case "logout": {
      const token = session.access_token;
      sessionStorage.removeItem("draft");
      await switchTo(null);
      fetch(API + "/api/logout", {
        method: "POST",
        headers: { Authorization: "Bearer " + token },
      }).catch(() => {});
    }
  }
}
document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-a]");
  if (el) act(el.dataset.a, el.dataset.id || "").catch(showError);
});
document.addEventListener("input", (e) => {
  if (
    e.target.form?.id === "auth" &&
    ["account", "trust"].includes(e.target.name)
  )
    updateTrust().catch(showError);
  if (e.target.name === "account" && e.target.form?.id === "auth") {
    e.target.form.elements.otp.value = "";
    updateSendButton();
  }
  if (e.target.id === "search") {
    query = e.target.value;
    document.querySelector("#houses").innerHTML = houseList();
  }
  if (e.target.name === "repairHouse") {
    repairHouse = e.target.value;
    render();
  }
});
document.addEventListener("submit", async (e) => {
  if (e.target.id !== "auth") return;
  e.preventDefault();
  const v = Object.fromEntries(new FormData(e.target)),
    register = e.target.dataset.register === "true";
  const btn = e.target.querySelector(".primary");
  btn.disabled = true;
  try {
    if (e.target.dataset.migrate === "true") {
      await post("migrate-email", v, false);
      sessionStorage.setItem("draft", v.account);
      location.hash = "";
      authView();
      notify("迁移成功，请使用邮箱登录");
      return;
    }
    const key = await deviceKey(v.account);
    v.trust_device = !!v.trust;
    delete v.trust;
    if (!register && !v.otp) v.device_token = await storage.get(key);
    const result = await post(register ? "register" : "login", v, false);
    result.trusted = !!result.device_token;
    if (result.device_token) await storage.set(key, result.device_token);
    else await storage.remove(key);
    delete result.device_token;
    sessionStorage.removeItem("draft");
    await switchTo(result);
  } catch (err) {
    if (err.status === 428) {
      await storage.remove(await deviceKey(v.account));
      await updateTrust();
    }
    if (err instanceof TypeError) {
      if (register) sessionStorage.setItem("draft", v.account);
      notify(
        register
          ? "未连接服务器，仅暂存账号，请联网后重试"
          : "连接失败，请检查网络",
      );
    } else showError(err);
  } finally {
    btn.disabled = false;
  }
});
window.addEventListener("hashchange", () => {
  if (!session) authView();
});
storage
  .get("session")
  .then((s) => switchTo(s))
  .catch(showError);

async function exportData(csv) {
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
  const changes = decodeFile(scope, text);
  dialog(
    "确认合并",
    `将导入 ${changes.length} 条记录，同编号记录会被覆盖。`,
    () => commit(changes),
    "确认导入",
  );
}
async function members() {
  const endpoint = scope.workspace_id + "/members";
  const { members: list } = await post(endpoint);
  dialog(
    "成员管理",
    list
      .map((m) =>
        row(
          esc(m.account),
          roles[m.role],
          m.role === "owner"
            ? ""
            : button("toggle", m.status ? "停用" : "启用", JSON.stringify(m)),
        ),
      )
      .join("") +
      input("account", "已注册的手机或邮箱") +
      select("role", "角色", [
        ["member", "成员"],
        ["admin", "管理员"],
      ]),
    async (v) => {
      await post(endpoint, { ...v, status: 1 });
      await members();
    },
    "添加或更新成员",
  );
}
function bindingField(form, force = false) {
  const field = form.elements.email;
  const show =
    force ||
    (form.dataset.register === "true" &&
      /^\+?\d+$/.test(form.elements.account.value.trim()));
  field.parentElement.hidden = !show;
  field.disabled = !show;
  field.required = show;
  if (!show) field.value = "";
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
  if (!account) return form.elements.account.reportValidity();
  if (btn.disabled || !form.elements.email.reportValidity()) return;
  const purpose = form.dataset.register === "true" ? "register" : "login";
  btn.disabled = true;
  form.elements.otp.value = "";
  btn.dataset.pending = "1";
  btn.textContent = "发送中…";
  try {
    const result = await post(
      "send-code",
      {
        account,
        purpose,
        code: form.elements.code?.value,
        email: form.elements.email.value,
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
    if (form.isConnected && e.status === 428) {
      bindingField(form, true);
      form.elements.email.focus();
    }
    if (form.isConnected)
      notify(e instanceof TypeError ? "无法发送，请检查网络" : e.message);
  } finally {
    delete btn.dataset.pending;
    updateSendButton();
  }
}
async function act(a, id) {
  if (a === "sendCode") return requestCode();
  if (a === "dismiss") return modal.close();
  if (a === "login" || a === "register") return authView(a === "register");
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
    case "books": {
      if (navigator.onLine)
        try {
          const { books } = await post("books");
          if (!books.some((b) => b.id === scope.workspace_id)) return sync();
          session.books = books;
          await storage.set("session", session);
        } catch (e) {
          if (!(e instanceof TypeError)) throw e;
        }
      return dialog(
        "切换账本",
        session.books
          .map((w) =>
            row(
              esc(w.name),
              roles[w.role] + " · " + w.id.slice(0, 5),
              button(
                "switch",
                w.id === scope.workspace_id ? "当前" : "切换",
                w.id,
              ),
            ),
          )
          .join("") + input("name", "新账本名称"),
        async (v) => {
          const { books } = await post("books", v);
          await switchTo({ ...session, books }, books.at(-1).id);
        },
        "创建账本",
      );
    }
    case "switch":
      return switchTo(session, id);
    case "sync":
      return sync();
    case "members":
      return members();
    case "toggle": {
      const m = JSON.parse(id);
      await post(scope.workspace_id + "/members", {
        ...m,
        status: 1 - m.status,
      });
      return members();
    }
    case "resolve":
      return dialog(
        "同步已暂停",
        `<p>本机有 ${state.queue.length} 条操作未同步。请先导出本机副本，再决定是否放弃这些操作。</p>` +
          button("json", "导出本机副本"),
        async () => {
          const { db, rev } = await post(scope.workspace_id + "/sync", {
            ...scope,
            cursor: 0,
            clock: Date.now(),
          });
          validate(db);
          await save({
            ...state,
            queue: [],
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
  if (e.target.name === "account" && e.target.form?.id === "auth") {
    bindingField(e.target.form);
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
    const result = await post(register ? "register" : "login", v, false);
    sessionStorage.removeItem("draft");
    await switchTo(result);
  } catch (err) {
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
storage
  .get("session")
  .then((s) => switchTo(s))
  .catch(showError);

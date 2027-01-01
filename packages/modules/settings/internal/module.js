export function createSettings({currentBook, profileCard, row, esc, bookTitle, button, alarmSettings}) {
  function settings() {
    const book = currentBook();
    return (
      profileCard("settings") +
      '<section class="settingList">' +
      row("我的物业", esc(bookTitle(book)), button("books", "管理物业")) +
      (book.role === "member"
        ? ""
        : row("成员管理", "", button("members", "管理"))) +
      row("回收站", "", button("trash", "查看")) +
      row("数据与备份", "", button("dataTools", "打开")) +
      row(
        "闹钟",
        alarmSettings().enabled
          ? '<span id="alarmSummary">已开启 · '+esc(alarmSettings().time)+"</span>"
          : "已关闭",
        button("alarmSettings", "设置"),
      ) +
      "</section>" +
      button("account", "切换账号", "", "switchAccount")
    );
  }

  return Object.freeze({settings});
}

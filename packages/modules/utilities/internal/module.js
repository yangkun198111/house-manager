export function createUtilities({eyeGlyph, modal, onVisibility, offVisibility}) {
  const utilityTypes = [
    ["water", "水费"],
    ["power", "电费"],
    ["gas", "燃气"],
  ];
  function utilityPanel() {
    return `<section class="utilities" data-mode="full">
   ${utilityTypes
     .map(
       ([id, label]) => `<div class="utilityLine">
   <b>${label}</b>
   <input autocomplete="off" aria-label="${label}账号" id="${id}Account" maxlength="128" placeholder="账号 / 户号" autocapitalize="none" spellcheck="false">
   <button class="addSecret" type="button" aria-expanded="false" aria-label="展开${label}密码">＋</button>
   <div class="secretBox" hidden><input autocomplete="new-password" type="password" aria-label="${label}密码" id="${id}Secret" maxlength="128" placeholder="密码" spellcheck="false" autocapitalize="none">
   <button type="button" aria-label="显示${label}密码">${eyeGlyph(true)}</button></div></div>`,
     )
     .join("")}
   </section>`;
  }
  function bindUtilities(panel, values) {
    if(!panel.querySelector(".addSecret")?.setAttribute)return;
    const hide = () => {
      for (const [id, label] of utilityTypes) {
        const input = panel.querySelector("#" + id + "Secret");
        input.type = "password";
        const btn = input.nextElementSibling;
        btn.innerHTML = eyeGlyph(true);
        btn.setAttribute("aria-label", "显示" + label + "密码");
      }
    };
    for (const [id, label] of utilityTypes) {
      const input = panel.querySelector("#" + id + "Secret"),
        btn = input.nextElementSibling;
      const box=input.parentElement,toggle=box.previousElementSibling;
      toggle.onclick=()=>{
        hide();
        box.hidden=!box.hidden;
        toggle.textContent=box.hidden?"＋":"−";
        toggle.setAttribute("aria-expanded",String(!box.hidden));
        toggle.setAttribute("aria-label",(box.hidden?"展开":"收起")+label+"密码");
      };
      input.value = values[id]?.password || "";
      panel.querySelector("#" + id + "Account").value = values[id]?.account || "";
      btn.onclick = () => {
        const reveal = input.type === "password";
        hide();
        if (reveal) {
          input.type = "text";
          btn.innerHTML = eyeGlyph(false);
          btn.setAttribute("aria-label", "隐藏" + label + "密码");
        }
      };
    }
    const reset = () => {
      hide();
      if (!modal.open || !panel.isConnected) {
        panel.querySelectorAll("input").forEach((el) => (el.value = ""));
        offVisibility(hide);
        modal.removeEventListener("close", reset);
      }
    };
    onVisibility(hide);
    modal.addEventListener("close", reset);
  }

  return Object.freeze({utilityPanel, bindUtilities});
}

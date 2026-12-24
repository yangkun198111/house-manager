import { check, types, validate } from "../domain/index.js";
export const fields = {
  houses: "name address area base_rent_cents deposit_cents meter_info remark",
  tenants: "name phone id_card remark",
  contracts:
    "house_id tenant_id start_date end_date pay_cycle rent_cents deposit_cents next_due_date status",
  rent_records:
    "contract_id period_start period_end amount_cents paid_at remark",
  repairs: "house_id repair_date item cost_cents payer remark",
};
export function clean(k, r) {
  check(types.includes(k));
  const obj = { uuid: r.uuid, is_deleted: r.is_deleted ?? 0 };
  for (const f of fields[k].split(" ")) {
    const v = r[f];
    if (f.endsWith("_cents") || f === "pay_cycle")
      check(Number.isSafeInteger(v));
    else check(typeof v === "string");
    obj[f] = v;
  }
  return obj;
}
export function assertScope(s, o) {
  check(
    s.account_id === o.account_id && s.workspace_id === o.workspace_id,
    "账本不匹配，已暂停",
  );
}
export function encodeFile(s, db, csv, time) {
  const body = JSON.stringify({
    schema: 1,
    account_id: s.account_id,
    workspace_id: s.workspace_id,
    time,
    db,
  });
  return csv
    ? "workspace_id,account_id,time,entity,json\r\n" +
        types
          .flatMap((k) =>
            db[k].map((r) =>
              [
                s.workspace_id,
                s.account_id,
                time,
                k,
                '"' + JSON.stringify(r).replaceAll('"', '""') + '"',
              ].join(","),
            ),
          )
          .join("\r\n")
    : body;
}
export function decodeFile(s, text) {
  let data;
  if (text.startsWith("workspace_id,account_id,time,entity,json")) {
    data = Object.fromEntries(types.map((k) => [k, []]));
    for (const line of text.trim().split(/\r?\n/).slice(1)) {
      const m = line.match(/^([^,]+),([^,]+),(\d+),([a-z_]+),"(.*)"$/);
      check(
        m &&
          m[1] === s.workspace_id &&
          m[2] === s.account_id &&
          types.includes(m[4]),
        "CSV 账本或格式错误",
      );
      data[m[4]].push(JSON.parse(m[5].replaceAll('""', '"')));
    }
  } else {
    const file = JSON.parse(text);
    assertScope(s, file);
    check(file.schema === 1);
    data = file.db;
  }
  validate(data);
  return types.flatMap((k) => data[k].map((r) => [k, clean(k, r)]));
}

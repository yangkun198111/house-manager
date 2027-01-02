import {
  check,
  types,
  validate,
  allows,
  validDate,
  canCollectRent,
  payment,
  apply,
} from "../domain/index.js";
export const fields = {
  houses: "name address area base_rent_cents deposit_cents meter_info remark",
  tenants: "name phone id_card remark",
  contracts:
    "house_id tenant_id start_date end_date pay_cycle rent_cents deposit_cents next_due_date status",
  rent_records:
    "contract_id period_start period_end amount_cents paid_at remark",
  repairs: "house_id repair_date item cost_cents payer remark",
  deposit_records: "contract_id kind amount_cents paid_at remark",
};
export function clean(k, r) {
  check(types.includes(k));
  const obj = { uuid: r.uuid, is_deleted: r.is_deleted ?? 0 };
  if (r.trash_group !== undefined && obj.is_deleted) {
    check(typeof r.trash_group === "string" && /^[a-f0-9-]{36}$/.test(r.trash_group), "回收分组标记无效");
    obj.trash_group = r.trash_group;
  }
  for (const f of fields[k].split(" ")) {
    const v = r[f];
    if (f.endsWith("_cents") || f === "pay_cycle")
      check(Number.isSafeInteger(v));
    else check(typeof v === "string");
    obj[f] = v;
  }
  // A restored, closed lease stays historical and must not return to trash
  // on export/import or on a trip through a sync operation. Legacy rows
  // have no flag; omit false to preserve the previous canonical format.
  if (k === "contracts" && r.restored_from_trash !== undefined) {
    check(typeof r.restored_from_trash === "boolean", "合同恢复标记无效");
    if (r.restored_from_trash) {
      check(r.status === "closed", "仅已退租合同可恢复为历史合同");
      obj.restored_from_trash = true;
    }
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
    // Version-1 snapshots created before deposits contain no deposit ledger.
    if (data && !Object.hasOwn(data,"deposit_records")) data.deposit_records=[];
  }
  validate(data);
  return types.flatMap((k) => data[k].map((r) => [k, clean(k, r)]));
}

// Imports are complete snapshots, but the API only accepts 80 changes and
// a bounded request body. Preflight the final merge and every intermediate
// batch before persisting anything. Parents precede additions, and parent
// deletions follow the dependent deletions. Preserve the owner's merge
// semantics instead of silently replacing unrelated records.
export function planImport(db, input, now) {
  const existing = Object.fromEntries(types.map(k => [k, new Map(db[k].map(r => [r.uuid, r]))]));
  const changes = input.map(([k,r]) => [k, clean(k,r)]).filter(([k,r]) => {
    const old = existing[k].get(r.uuid);
    return !old || JSON.stringify(clean(k,old)) !== JSON.stringify(r);
  });
  if (!changes.length) return { db, batches: [] };
  apply(db, changes, now); // full merged snapshot must be valid
  const phase = ([k,r]) => {
    const old = existing[k].get(r.uuid);
    if (k === "houses" || k === "tenants") return r.is_deleted && old ? 5 : 0;
    if (k === "contracts") {
      if (r.is_deleted && old) return 4;
      return r.status === "active" && !r.is_deleted ? 2 : 1;
    }
    return 3;
  };
  const sorted = changes.slice().sort((a,b) => phase(a)-phase(b));
  const batches = [];
  let batch = [], next = db;
  const flush = () => {
    if (!batch.length) return;
    next = apply(next, batch, now);
    batches.push(batch);
    batch = [];
  };
  for (const row of sorted) {
    const candidate = [...batch,row];
    if (batch.length && (candidate.length > 80 ||
        new TextEncoder().encode(JSON.stringify(candidate)).length > 80000)) {
      flush();
    }
    batch.push(row);
    check(new TextEncoder().encode(JSON.stringify(batch)).length <= 80000, "单条记录过大，无法导入");
  }
  flush();
  return { db: next, batches };
}

// Capture only canonical business fields (not local utilities or server
// timestamps). Keep this base locally; it is never sent with an API operation.
export function operationBase(db, changes) {
  return changes.map(([kind,row]) => {
    const old = db[kind].find(r => r.uuid === row.uuid);
    return {kind, uuid:row.uuid, before:old ? clean(kind,old) : null};
  });
}
export function rebaseOperations(remote, queue, book, now) {
  validate(remote);
  let next = remote;
  for (const op of queue) {
    if (!Array.isArray(op.base) || op.base.length !== op.changes.length)
      return {ok:false,reason:"旧版本待同步操作没有原始记录，请核对后处理",details:[]};
    const actual = operationBase(next, op.changes);
    const differences = [];
    for (let i=0;i<actual.length;i++) {
      const b=op.base[i], a=actual[i], [kind,row]=op.changes[i];
      if (b.kind !== a.kind || b.uuid !== a.uuid)
        return {ok:false,reason:"待同步记录不匹配",details:[]};
      if (JSON.stringify(b.before) !== JSON.stringify(a.before))
        differences.push({kind,uuid:a.uuid,local:clean(kind,row),cloud:a.before,base:b.before});
    }
    if (differences.length)
      return {ok:false,reason:"同一记录在其他设备已有修改，请核对",details:differences};
    try {
      check(mayWrite(book,next,op.changes),"操作权限已变更");
      next=apply(next,op.changes,now);
    } catch(e) {
      return {ok:false,reason:"无法安全合并："+e.message,details:[]};
    }
  }
  return {ok:true,db:next};
}

// Verify the actual rows, never a client-provided action or role.
export function mayWrite(book, db, changes) {
  if (allows(book, "import")) return true;
  const can = (k) => allows(book, k);
  const same = (k, a, b) =>
    JSON.stringify(clean(k, a)) === JSON.stringify(clean(k, b));
  if (changes.length === 1) {
    const [k, row] = changes[0];
    if (k==="deposit_records") {
      const c=db.contracts.find(c=>c.uuid===row.contract_id && !c.is_deleted);
      return !!c && !row.is_deleted && !db.deposit_records.some(r=>r.uuid===row.uuid) &&
        (row.kind==="receive" ? can("collect") :
          row.kind==="refund" && can("checkout"));
    }
    if (!["houses", "repairs"].includes(k) || !can(k)) return false;
    const prev = db[k].find((r) => r.uuid === row.uuid);
    if ((prev?.is_deleted ?? 0) !== row.is_deleted)
      return (
        !!prev &&
        can("trash") &&
        same(k, row, { ...prev, is_deleted: row.is_deleted })
      );
    return !row.is_deleted;
  }
  if (changes.length !== 2) return false;
  const contract = changes.find(([k]) => k === "contracts")?.[1];
  if (!contract || contract.is_deleted) return false;
  const prev = db.contracts.find((c) => c.uuid === contract.uuid);
  const tenant = changes.find(([k]) => k === "tenants")?.[1];
  if (tenant) {
    return (
      can("lease") &&
      !prev &&
      !tenant.is_deleted &&
      contract.status === "active" &&
      contract.next_due_date === contract.start_date &&
      tenant.uuid === contract.tenant_id &&
      !db.tenants.some((t) => t.uuid === tenant.uuid)
    );
  }
  const receipt = changes.find(([k]) => k === "rent_records")?.[1];
  if (
    !receipt ||
    !prev ||
    prev.is_deleted ||
    prev.status !== "active" ||
    receipt.is_deleted ||
    db.rent_records.some((r) => r.uuid === receipt.uuid) ||
    !validDate(receipt.paid_at)
  )
    return false;
  const closing = contract.status === "closed";
  if (
    !can(closing ? "checkout" : "collect") ||
    (!closing && !canCollectRent(prev, receipt.paid_at))
  )
    return false;
  const expected = payment(
    prev,
    receipt.uuid,
    receipt.paid_at,
    closing ? receipt.amount_cents : null,
  );
  return (
    same("contracts", contract, expected[0][1]) &&
    same("rent_records", receipt, expected[1][1])
  );
}

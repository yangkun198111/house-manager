import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
export function database(path = ":memory:") {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys=ON");
  if (!db.prepare("PRAGMA user_version").get().user_version) {
    db.exec(
      "BEGIN;" +
        readFileSync(
          new URL("../packages/contracts/001.sql", import.meta.url),
          "utf8",
        ) +
        "PRAGMA user_version=1;COMMIT;",
    );
  }
  if (db.prepare("PRAGMA user_version").get().user_version === 1) {
    db.exec(
      "BEGIN;" +
        readFileSync(
          new URL("../packages/contracts/002.sql", import.meta.url),
          "utf8",
        ) +
        "PRAGMA user_version=2;COMMIT;",
    );
  }
  if (db.prepare("PRAGMA user_version").get().user_version === 2) {
    db.exec(
      "BEGIN;" +
        readFileSync(
          new URL("../packages/contracts/003.sql", import.meta.url),
          "utf8",
        ) +
        "PRAGMA user_version=3;COMMIT;",
    );
  }
  if (db.prepare("PRAGMA user_version").get().user_version === 3) {
    db.exec(
      "BEGIN;" +
        readFileSync(
          new URL("../packages/contracts/004.sql", import.meta.url),
          "utf8",
        ) +
        "PRAGMA user_version=4;COMMIT;",
    );
  }
  if (db.prepare("PRAGMA user_version").get().user_version === 4) {
    db.exec(
      "BEGIN;" +
        readFileSync(
          new URL("../packages/contracts/005.sql", import.meta.url),
          "utf8",
        ) +
        "PRAGMA user_version=5;COMMIT;",
    );
  }
  if (db.prepare("PRAGMA user_version").get().user_version === 5) {
    db.exec("BEGIN;" + readFileSync(new URL("../packages/contracts/006.sql", import.meta.url), "utf8") +
      "PRAGMA user_version=6;COMMIT;");
  }
  if (db.prepare("PRAGMA user_version").get().user_version === 6) {
    db.exec("BEGIN;" + readFileSync(new URL("../packages/contracts/007.sql", import.meta.url), "utf8") +
      "PRAGMA user_version=7;COMMIT;");
  }
  if (db.prepare("PRAGMA user_version").get().user_version === 7) {
    db.exec("BEGIN;" + readFileSync(new URL("../packages/contracts/008.sql", import.meta.url), "utf8") +
      "PRAGMA user_version=8;COMMIT;");
  }
  if (db.prepare("PRAGMA user_version").get().user_version === 8) {
    db.exec("BEGIN;" + readFileSync(new URL("../packages/contracts/009.sql", import.meta.url), "utf8") +
      "PRAGMA user_version=9;COMMIT;");
  }
  return {
    db,
    prepare(q) {
      const st = db.prepare(q);
      let args = [];
      return {
        bind(...values) {
          args = values;
          return this;
        },
        first: () => st.get(...args),
        all: () => ({ results: st.all(...args) }),
        run: () => st.run(...args),
      };
    },
    batch(list) {
      db.exec("BEGIN");
      try {
        const result = list.map((st) => st.all());
        db.exec("COMMIT");
        return result;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    },
  };
}

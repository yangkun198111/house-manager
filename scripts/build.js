import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
const origin = process.env.API_ORIGIN || "";
if (origin && !/^https:\/\/[a-z0-9.-]+$/i.test(origin))
  throw Error("API_ORIGIN must be HTTPS");
mkdirSync("dist", { recursive: true });
const ui = "packages/shared-ui/";
const src = [
  "domain/index",
  "contracts/index",
  "contracts/slots",
  "shared-ui/tables",
  "shared-ui/store",
  "shared-ui/app",
  "shared-ui/actions",
]
  .map((f) =>
    readFileSync("packages/" + f + ".js", "utf8")
      .replace(/^import [^;]+;/gm, "")
      .replace(/^export /gm, ""),
  )
  .join("\n");
writeFileSync(
  "dist/app.js",
  "'use strict';\nconst API=" + JSON.stringify(origin) + ";\n" + src,
);
const hash = createHash("sha256").update(src + origin);
for (const name of ["index.html", "style.css"]) {
  copyFileSync(ui + name, "dist/" + name);
  hash.update(readFileSync(ui + name));
}
writeFileSync(
  "dist/sw.js",
  readFileSync(ui + "sw.js", "utf8").replace(
    "BUILD_HASH",
    hash.digest("hex").slice(0, 12),
  ),
);

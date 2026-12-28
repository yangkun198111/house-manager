import {compileModules} from "./architecture.mjs";
const modules=compileModules();
import { mkdirSync, readFileSync, writeFileSync, copyFileSync } from "node:fs";
import { createHash } from "node:crypto";
const origin = process.env.API_ORIGIN || "";
if (origin && !/^https:\/\/[a-z0-9.-]+$/i.test(origin))
  throw Error("API_ORIGIN must be HTTPS");
mkdirSync("dist", { recursive: true });
const ui = "packages/shared-ui/";
const library=readFileSync("packages/vendor/xlsx.mini.min.js","utf8");
if(createHash("sha256").update(library).digest("hex")!=="0cb353f830d7288385492c83d277b058ddeac664ca51cf1393aa1fd3e2b70939")throw Error("SheetJS checksum");
const license=readFileSync("packages/vendor/SheetJS-LICENSE.txt","utf8");
const src = "/*"+license+"*/\nconst XLSX=(function(exports,module,require,define){"+library+"\nreturn XLSX;})();\n"+[
  "domain/index",
  "contracts/index",
  "contracts/slots",
  "shared-ui/tables",
  "shared-ui/workbook",
  "shared-ui/store",
  "shared-ui/app",
  "shared-ui/ports",
  "shared-ui/actions",
]
  .map((f) =>
    (f==="shared-ui/ports"?readFileSync("packages/"+f+".js","utf8")+"\n"+modules.js:readFileSync("packages/" + f + ".js", "utf8"))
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
  if(name==="style.css")writeFileSync("dist/"+name,readFileSync(ui+name,"utf8")+modules.css);
  else copyFileSync(ui + name, "dist/" + name);
  hash.update(readFileSync(ui + name));
}
writeFileSync(
  "dist/sw.js",
  readFileSync(ui + "sw.js", "utf8").replace(
    "BUILD_HASH",
    hash.digest("hex").slice(0, 12),
  ),
);

import { createServer } from "node:http";
import { Readable } from "node:stream";
import { readFile } from "node:fs/promises";
import { database } from "./database.js";
import worker from "../apps/workers/index.js";
import "./build.js";
const DB = database(process.env.DB_FILE || "local.db");
const purge = () => worker.scheduled(null, { DB }).catch(console.error);
await purge();
setInterval(purge, 86400000).unref();
const port = Number(process.env.PORT || 4173);
createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/api/")) {
      const r = await worker.fetch(
        new Request(url, {
          method: req.method,
          headers: req.headers,
          ...(req.method === "POST"
            ? { body: Readable.toWeb(req), duplex: "half" }
            : {}),
        }),
        { DB, REGISTRATION_CODE: process.env.REGISTRATION_CODE },
      );
      res.writeHead(r.status, Object.fromEntries(r.headers));
      res.end(await r.text());
      return;
    }
    const name = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
    const mime = {
      "index.html": "text/html",
      "app.js": "text/javascript",
      "style.css": "text/css",
      "sw.js": "text/javascript",
    };
    if (!Object.hasOwn(mime, name)) throw Error();
    res.setHeader("Content-Type", mime[name] + "; charset=utf-8");
    res.end(await readFile("dist/" + name));
  } catch {
    res.writeHead(404);
    res.end();
  }
}).listen(port, "127.0.0.1", () => console.log("http://127.0.0.1:" + port));

import http from "node:http";
import { readFileSync } from "node:fs";
import { key } from "./bridge.js";
const pages = { "/": "dashboard.html", "/four": "four.html" };
export function serve(session, origin) {
  const watcher = session.watcher;
  let lastRead = 0,
    working = Promise.resolve();
  function serial(fn) {
    const next = working.then(fn);
    working = next.catch(() => {});
    return next;
  }
  async function refresh() {
    try {
      await serial(() => session.tick(Date.now() - lastRead < 1800));
    } catch (e) {
      session.state = {};
      console.error(e.message);
    }
    if (server.listening)
      timer = setTimeout(refresh, Date.now() - lastRead < 1800 ? 100 : 750);
  }
  let timer;
  const server = http.createServer(async (req, res) => {
    const send = (code, data, type = "application/json") => {
      res.writeHead(code, {
        "Content-Type": type,
        "Cache-Control": "no-store",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
      });
      res.end(type === "application/json" ? JSON.stringify(data) : data);
    };
    if (
      "http://" + req.headers.host !==
      (origin || "http://127.0.0.1:" + server.address().port)
    )
      return send(403, {});
    try {
      if (req.method === "GET" && req.url === "/score.json")
        return send(
          200,
          JSON.parse(
            readFileSync(
              new URL("./public/score.json", import.meta.url),
              "utf8",
            ),
          ),
        );
      if (req.method === "GET" && Object.hasOwn(pages, req.url))
        return send(
          200,
          readFileSync(new URL("./public/" + pages[req.url], import.meta.url)),
          "text/html; charset=utf-8",
        );
      const snapshot = () => {
        const { stamp, ...state } = session.state;
        return {
          ...state,
          age: stamp ? (Date.now() - stamp) / 1000 : 0,
          linked: watcher.links.all()[key(state.file)] || null,
          error: watcher.error,
        };
      };
      if (req.url === "/state" && req.method === "GET") {
        lastRead = Date.now();
        return send(200, snapshot());
      }
      if (req.method !== "POST" || !["/transport", "/link"].includes(req.url))
        return send(404, {});
      if (
        req.headers.origin !==
          (origin || "http://127.0.0.1:" + server.address().port) ||
        req.headers["content-type"] !== "application/json"
      )
        return send(403, {});
      if (!(Number(req.headers["content-length"]) <= 4096))
        return send(413, {});
      let body = "";
      for await (const chunk of req) body += chunk;
      const data = JSON.parse(body);
      await serial(async () => {
        if (req.url === "/transport")
          return session.control(data.action, data.beat);
        const file = await session.live.song.get("file_path", false);
        if (!file || data.file !== file || watcher.current !== key(file))
          throw Error("Wait for a saved Set to finish loading.");
        if (data.action === "open") {
          const target = watcher.links.all()[key(file)];
          if (!target) throw Error("No visual linked");
          return watcher.launch(target);
        }
        if (data.action !== "save" && data.action !== "remove")
          throw Error("Unknown action");
        watcher.links.save(file, data.action === "remove" ? null : data.target);
      });
      return send(200, snapshot());
    } catch (e) {
      return send(409, { error: e.message });
    }
  });
  server.once("listening", refresh);
  server.once("close", () => clearTimeout(timer));
  return server;
}

#!/usr/bin/env node
import { Ableton } from "ableton-js";
import open from "open";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import os from "node:os";
import { Session, Links, SetWatcher } from "./bridge.js";
import { serve } from "./server.js";
const [command = "start", file, arg] = process.argv.slice(2);
const home = path.join(os.homedir(), ".sonomika-able");
const links = new Links(path.join(home, "sets.json"));
const origin = "http://127.0.0.1:17844";
async function main() {
  if (command === "install-script") {
    const dir = path.resolve(
      file ||
        path.join(
          os.homedir(),
          "Music",
          "Ableton",
          "User Library",
          "Remote Scripts",
        ),
    );
    const dest = path.join(dir, "AbletonJS");
    if (existsSync(dest))
      throw Error("Existing AbletonJS folder left untouched: " + dest);
    const src = fileURLToPath(
      new URL("./midi-script/", import.meta.resolve("ableton-js")),
    );
    mkdirSync(dir, { recursive: true });
    cpSync(src, dest, {
      recursive: true,
      errorOnExist: true,
      force: false,
      filter: (p) =>
        ![
          "_Framework",
          "Live",
          "__pycache__",
          ".DS_Store",
          ".ruff_cache",
        ].includes(path.basename(p)),
    });
    console.log(
      "Installed",
      dest,
      "\nRestart Live and select AbletonJS under Control Surfaces.",
    );
    return;
  }
  if (command === "list") return console.log(links.all());
  if (command === "link" || command === "unlink") {
    if (!file || !file.toLowerCase().endsWith(".als"))
      throw Error("Supply the path to a saved .als");
    links.save(path.resolve(file), command === "link" ? arg || "four" : null);
    return;
  }
  if (command !== "start")
    throw Error(
      "Use start [--headless], install-script [directory], link <file.als> [url], unlink <file.als>, or list",
    );
  const live = new Ableton({ password: process.env.ABLETON_JS_PASSWORD });
  const launch = (url) => open(url, { wait: false });
  const watcher = new SetWatcher(links, launch, origin);
  const server = serve(new Session(live, watcher), origin);
  server.once("error", (e) => {
    if (e.code === "EADDRINUSE")
      console.error("Port 17844 is in use. Check the running bridge.");
    else console.error(e.message);
    process.exitCode = 1;
  });
  server.listen(17844, "127.0.0.1", () => {
    console.log("SonomikaAble listening at " + origin);
    live.start().catch((e) => console.error(e.message));
    if (file !== "--headless")
      launch(origin).catch((e) => console.error(e.message));
  });
  for (const sig of ["SIGTERM", "SIGINT"])
    process.once(sig, async () => {
      server.close();
      await live.close();
    });
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});

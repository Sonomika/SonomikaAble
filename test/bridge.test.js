import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { once } from "node:events";
import { Ableton } from "ableton-js";
import { WebSocketServer } from "ws";
import { Links, SetWatcher, Session, key, visual } from "../bridge.js";
import { serve } from "../server.js";

function fixture() {
  const links = new Links(
    path.join(mkdtempSync(path.join(os.tmpdir(), "able-")), "sets.json"),
  );
  const launched = [];
  const watcher = new SetWatcher(
    links,
    async (url) => launched.push(url),
    "http://127.0.0.1:17844",
  );
  return { links, launched, watcher };
}
test("only stable saved paths trigger, distinct folders and unlink survive restart", async () => {
  const { links, watcher, launched } = fixture();
  const a = "C:/a/set.als",
    b = "C:/b/set.als";
  links.save(a, "four");
  links.save(b, "https://example.org/show");
  for (const f of ["", a, "", a, a, a, a.toUpperCase(), b, b, b, "", "", a, a])
    await watcher.observe(f);
  assert.deepEqual(launched, [
    "http://127.0.0.1:17844/four",
    "https://example.org/show",
    "http://127.0.0.1:17844/four",
  ]);
  links.save(b, null);
  assert.deepEqual(new Links(links.file).all(), { [key(a)]: "four" });
});
test("only browser links, no executable protocols or remote plain HTTP", () => {
  for (const url of [
    "file:///test",
    "javascript:foo",
    "http://example.com",
    "https://a:b@x.com",
    "--test",
  ])
    assert.throws(() => visual(url));
  assert.equal(visual("http://localhost:9000"), "http://localhost:9000/");
});
test("real ableton-js client with a simulated Live socket and browser launch spy", async (t) => {
  const ws = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await once(ws, "listening");
  const props = {
    file_path: "/music/A.als",
    current_song_time: 4,
    tempo: 170,
    is_playing: false,
    record_mode: false,
    session_record: false,
    tracks: [],
    version: "5.0.4",
  };
  ws.on("connection", (s) => {
    s.on("message", (msg) => {
      const { uuid, commands } = JSON.parse(msg);
      const data = commands.map(({ name, args }) => {
        if (name === "set_prop") props[args.prop] = args.value;
        if (name === "continue_playing") props.is_playing = true;
        if (name === "stop_playing") props.is_playing = false;
        return { ok: true, data: props[args?.prop] ?? null };
      });
      s.send(JSON.stringify({ uuid, event: "result", data }));
    });
    s.send(JSON.stringify({ event: "connect", data: {} }));
  });
  const ab = new Ableton({ port: ws.address().port });
  t.after(async () => {
    await ab.close();
    ws.close();
  });
  await ab.start(4000);
  const { watcher, links, launched } = fixture();
  links.save(props.file_path, "four");
  const session = new Session(ab, watcher);
  await session.tick(true);
  await session.tick(true);
  await session.tick(true);
  assert.equal(launched.length, 1);
  assert.equal(session.state.tempo, 170);
  await session.control("seek", 112);
  assert.equal(props.current_song_time, 112);
  await session.control("play", 112);
  assert.equal(props.is_playing, true);
  await session.control("pause", 112);
  assert.equal(props.is_playing, false);
  props.record_mode = true;
  await assert.rejects(session.control("seek", 0));
  assert.equal(props.current_song_time, 112);
  props.file_path = "/music/B.als";
  links.save(props.file_path, "https://example.org/b");
  await session.tick(false);
  await session.tick(false);
  assert.equal(launched[1], "https://example.org/b");
});
test("server rejects browser requests from third-party pages", async (t) => {
  const { watcher } = fixture();
  const session = { watcher, state: {}, tick: async () => {} };
  const server = serve(session);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const res = await fetch(
    "http://127.0.0.1:" + server.address().port + "/transport",
    {
      method: "POST",
      headers: {
        origin: "https://example.org",
        "content-type": "application/json",
      },
      body: "{}",
    },
  );
  assert.equal(res.status, 403);
});
test("dashboard links the current set, checks identity, and opens on a new arrival", async (t) => {
  const { watcher, links, launched } = fixture();
  let file = "/test/song.als";
  const session = {
    watcher,
    live: { song: { get: async () => file } },
    state: { file },
    tick: async () => {},
  };
  const server = serve(session);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const request = (action, file) =>
    fetch(origin + "/link", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ action, file, target: "four" }),
    });
  for (const page of ["/", "/four", "/score.json", "/state"])
    assert.equal((await fetch(origin + page)).status, 200);
  await watcher.observe(file);
  await watcher.observe(file);
  assert.equal((await request("save", file)).status, 200);
  assert.equal(links.all()[key(file)], "four");
  assert.equal((await request("remove", "/wrong.als")).status, 409);
  await watcher.observe("");
  await watcher.observe("");
  await watcher.observe(file);
  await watcher.observe(file);
  assert.equal(launched.length, 1);
  assert.equal((await request("remove", file)).status, 200);
  assert.deepEqual(links.all(), {});
});
test("no duplicate launch after a temporary disconnect", async () => {
  const { watcher, links, launched } = fixture();
  const path = "/a/live.als";
  links.save(path, "four");
  let connected = true;
  const session = new Session(
    { isConnected: () => connected, song: { get: async () => path } },
    watcher,
  );
  for (const state of [true, true, false, true, true, true]) {
    connected = state;
    await session.tick(false);
  }
  assert.equal(launched.length, 1);
});

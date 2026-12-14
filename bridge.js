import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";

export function key(file) {
  if (!file) return "";
  if (path.win32.isAbsolute(file) && !file.startsWith("/"))
    return path.win32.normalize(file).toLowerCase();
  return path.resolve(file);
}
export function visual(input) {
  if (input === "four") return input;
  const url = new URL(input);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    !(url.protocol === "https:" || (local && url.protocol === "http:"))
  )
    throw Error("Use HTTPS or an HTTP localhost URL without credentials");
  return url.href;
}
export class Links {
  constructor(file) {
    this.file = file;
  }
  all() {
    try {
      return JSON.parse(readFileSync(this.file, "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return {};
      throw e;
    }
  }
  save(file, target) {
    if (!file || !/\.als$/i.test(file)) throw Error("Choose a saved .als file");
    const data = this.all();
    if (target === null) delete data[key(file)];
    else data[key(file)] = visual(target);
    mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = this.file + "." + process.pid + ".tmp";
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
export class SetWatcher {
  constructor(links, open, origin) {
    this.links = links;
    this.open = open;
    this.origin = origin;
    this.candidate = null;
    this.current = null;
    this.error = "";
  }
  // Require two matching reads. A brief disconnect is not a new Set.
  async observe(file) {
    const id = key(file);
    if (id !== this.candidate) {
      this.candidate = id;
      return;
    }
    if (id === this.current) return;
    this.current = id;
    this.error = "";
    const target = id && this.links.all()[id];
    if (target) await this.launch(target);
  }
  async launch(target) {
    const url = target === "four" ? this.origin + "/four" : visual(target);
    try {
      await this.open(url);
      this.error = "";
    } catch (e) {
      this.error = "Could not open the visual. Use Open now to retry.";
      throw e;
    }
  }
}
const titles = ["I Mass", "II Membrane", "III Grain", "IV Drift"];
export class Session {
  constructor(live, watcher) {
    this.live = live;
    this.watcher = watcher;
    this.state = {};
    this.params = [];
    this.discoverAt = 0;
  }
  async discover() {
    const tracks = await this.live.song.get("tracks", false);
    this.params = await Promise.all(
      titles.map(async (title) => {
        const track = tracks.find(
          (t) => t.raw.name.trim().replace(/\s+/g, " ") === title,
        );
        if (!track) return null;
        const op = (await track.get("devices", false)).find(
          (d) => d.raw.class_name === "Operator",
        );
        if (!op) return null;
        return (
          (await op.get("parameters", false)).find(
            (p) => p.raw.name === "Osc-B Level",
          ) || null
        );
      }),
    );
  }
  async tick(active) {
    if (!this.live.isConnected()) {
      this.state = {};
      this.discoverAt = 0;
      this.watcher.candidate = null;
      return;
    }
    const song = this.live.song;
    const file = await song.get("file_path", false);
    if (typeof file !== "string")
      throw Error("Live did not supply a file path");
    if (file !== this.state.file) {
      this.params = [];
      this.discoverAt = 0;
      this.state = { file };
    }
    await this.watcher.observe(file);
    if (!active) return;
    const [beat, tempo, playing] = await Promise.all(
      ["current_song_time", "tempo", "is_playing"].map((p) =>
        song.get(p, false),
      ),
    );
    this.state = {
      file,
      beat,
      tempo,
      playing: Boolean(playing),
      stamp: Date.now(),
      fm: [],
    };
    if (Date.now() > this.discoverAt) {
      this.discoverAt = Date.now() + 10000;
      try {
        await this.discover();
      } catch {
        this.params = [];
      }
    }
    this.state.fm = await Promise.all(
      this.params.map(async (p) => {
        if (!p) return null;
        try {
          return [await p.get("value", false), beat];
        } catch {
          return null;
        }
      }),
    );
  }
  async control(action, beat) {
    if (
      !["play", "pause", "seek"].includes(action) ||
      !Number.isFinite(beat) ||
      beat < 0 ||
      beat > 448
    )
      throw Error("Invalid transport request");
    const song = this.live.song;
    const [record, session, playing, pos, file] = await Promise.all(
      [
        "record_mode",
        "session_record",
        "is_playing",
        "current_song_time",
        "file_path",
      ].map((p) => song.get(p, false)),
    );
    if (record || session || file !== this.state.file)
      throw Error("Recording or switching sets");
    if (action === "seek") await song.set("current_song_time", beat);
    if (action === "pause" && playing) await song.stopPlaying();
    if (action === "play" && !playing) {
      if (pos >= 448) await song.set("current_song_time", 0);
      await song.continuePlaying();
    }
    const [position, running] = await Promise.all([
      song.get("current_song_time"),
      song.get("is_playing"),
    ]);
    this.state = {
      ...this.state,
      beat: position,
      playing: Boolean(running),
      stamp: Date.now(),
    };
  }
}

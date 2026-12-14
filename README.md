# SonomikaAble

Open a browser visual automatically when a saved Ableton Live Set loads. Link each Set to the included Four Bodies animation or a URL you trust. The local Node.js bridge connects to Live through [ableton-js](https://github.com/leolabs/ableton-js). It runs independently of MCP, Max for Live and TouchDesigner.

## First run

Use Node.js 22 or newer and Ableton Live 12. Run these commands in the cloned repository.

```sh
npm ci
node cli.js install-script
```

The second command copies the Remote Script shipped by the pinned dependency into the default Music/Ableton/User Library/Remote Scripts/AbletonJS directory. If your User Library is elsewhere, supply its Remote Scripts directory instead.

```sh
node cli.js install-script "/path/to/User Library/Remote Scripts"
```

The installer refuses to replace an existing AbletonJS folder. If you already use this version of AbletonJS, skip the copy. Restart Live, then select **AbletonJS** in a free Control Surface slot under Settings → Link, Tempo & MIDI. Keep the default loopback address and port 39031. If you configured a password in the Remote Script, set the matching ABLETON_JS_PASSWORD environment variable before starting the bridge.

```sh
npm start
```

1. Open a saved Set in Live. The [local dashboard](http://127.0.0.1:17844/) shows its path.
2. Select **Four Bodies** or enter a trusted HTTPS or localhost HTTP URL. Choose **Link visual**, then **Open now** to check the result.
3. Load another Set and return to the linked one. The bridge asks the default browser to open the visual once the same file path appears on two successive checks. Switching Sets does not close existing tabs.

Keep the bridge running. For subsequent performances use `npm start -- --headless` to skip opening the dashboard. This does not install a login service. Run one instance per machine.

## Set links

The bridge reads [Song.file_path](https://docs.cycling74.com/apiref/lom/song/) over the AbletonJS WebSocket. It polls about every 750 ms while idle and more frequently while the dashboard or visual is active. A brief reconnect to the same path does not open a duplicate. If you reopen the same Set without a detectable path change, use **Open now**.

Links live in `~/.sonomika-able/sets.json`. They use the full path, so relink after moving or renaming a project. Unsaved Sets have no path. Only configure trusted URLs. Custom pages launch in the browser and need their own integration for synchronization. The bridge does not forward Set data to them.

```sh
node cli.js link "/music/Four Bodies.als" four
node cli.js link "/music/Second Show.als" "http://localhost:5173/show"
node cli.js list
node cli.js unlink "/music/Second Show.als"
```

## Four Bodies

The [included visual](http://127.0.0.1:17844/four) follows the Live playhead. Play, Pause, Space and the bottom scrub bar control the current arrangement. Seeking commits on release. **Preview motion** is silent and independent of Live.

The example covers 448 beats in 4/4. Its pulses follow the included score. Later MIDI edits do not rewrite that score. Live FM readings blend with the programmed animation when tracks named I Mass, II Membrane, III Grain and IV Drift contain Operator with an Osc-B Level parameter. Other sets use the score alone. Audio comes from Live. No Live Set or recorded audio is included.

## Tests

Run `npm test`. The suite runs the actual ableton-js client against a simulated WebSocket endpoint and tests link persistence, switching, transport commands, recording guards, reconnects and HTTP request validation. For a hardware smoke test, switch between two saved Sets, check each linked page opens once, then seek and resume playback in Four Bodies.

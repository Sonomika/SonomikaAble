# SonomikaAble

SonomikaAble is an open-source bridge that links a saved Ableton Live Set to a browser visual. When you load that Set, SonomikaAble opens the linked page in your default browser.

The local bridge connects to Live through [ableton-js](https://github.com/leolabs/ableton-js). You can use the built-in visual or link a page you host yourself.

## Set up the bridge

Use Ableton Live 12 and Node.js 22 or newer. From the repository folder, run

```sh
npm ci
node cli.js install-script
```

The installer copies the AbletonJS Remote Script into your default Ableton User Library. It leaves an existing AbletonJS folder untouched. If your User Library is in a different location, specify its Remote Scripts folder when installing.

```sh
node cli.js install-script "/path/to/User Library/Remote Scripts"
```

Restart Live. In **Settings → Link, Tempo & MIDI**, select **AbletonJS** in a free Control Surface slot. Keep the default loopback address and port 39031. If you set a password in the Remote Script, set the matching `ABLETON_JS_PASSWORD` environment variable before launching the bridge.

## Link a visual

1. Run `npm start` and open a saved Set in Live.
2. Check that the [local dashboard](http://127.0.0.1:17844/) shows the correct Set path.
3. Choose the built-in visual or select **Custom browser URL** and enter a trusted HTTPS address or local HTTP address.
4. Click **Link visual**, then **Open now** to test it.

Keep the bridge running. Switch to another Set and back to confirm the linked page opens automatically. Each saved Set can have its own link. Use **Unlink** to remove it.

## Playback and projection

The built-in visual follows Live's playhead. Use Play, Pause or Space to control playback. Drag the bottom timeline and release to seek. **Preview motion** runs silently without changing playback in Live.

Custom URLs open automatically too. To synchronise a custom page with Live, provide your own connection. The bridge does not send Set data to external pages.

For performances, run `npm start -- --headless` to start the bridge without opening the dashboard. Run one instance per machine.

## Manage links from the command line

Replace the example Set path and URL with your own.

```sh
node cli.js link "/path/to/Set.als" "http://localhost:5173/visual"
node cli.js list
node cli.js unlink "/path/to/Set.als"
```

## Troubleshooting

- **No Set path appears.** Save the Set and check that the AbletonJS control surface is enabled.
- **A link stopped working after a rename or move.** Links are stored by full file path in `~/.sonomika-able/sets.json`. Link the Set again at its new location.
- **The same page didn't reopen.** The bridge waits for a stable path change to prevent duplicate tabs. Use **Open now** to reopen a page manually. Switching Sets leaves previously opened tabs in place.

## Tests

Run `npm test` to check link storage, Set switching, transport commands, recording guards, reconnects and HTTP request validation against a simulated Live connection.

## License

SonomikaAble is licensed under the [MIT License](LICENSE).

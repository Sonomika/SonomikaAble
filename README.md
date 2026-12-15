# SonomikaLive

SonomikaLive is an open-source, browser-based visual instrument for Ableton Live. Load a patch, sync visuals to your tracks, and project or record the result.

## Quick start

1. Install Python 3.13 on Windows and open a Live Set in Ableton Live.
2. Enable a compatible AbletonMCP Remote Script in Live. This separate dependency must listen on localhost port 9877 and support the commands listed below.
3. Double-click **Open SonomikaLive.cmd**. Open the **Browse patches** grid icon in the header to search the Factory and User lists. Choose a result or use the arrow keys and Enter. Leave the console open while using the app.
4. Press Play in Live or in the browser. The interface opens at [localhost on port 17845](http://127.0.0.1:17845/).

## Controls

The top bar contains transport, recording and output controls. The bottom tray shows the current marker in Info View alongside the patch controls.

- Drag the ruler to scrub or click a marker to jump to it.
- Use the loop button beside Play to repeat the section between two Live locators. Click another marker to move the loop.

- Choose **16:9** for landscape or **9:16** for portrait.
- Use the **Open projector window** icon to open a separate projection window without controls.
- Press **Space** to play or pause, **F** for fullscreen, **Esc** to exit fullscreen and **H** to hide or show the interface.

## Install and select patches

Factory patches ship in `Patches/Factory/`. Put each downloaded or custom patch in its own folder under `Patches/User/`, with `index.html` at the top of the patch folder. The launcher creates the User folder on first run.

The app remembers your last selection. Open the **Browse patches** grid icon again to discover newly installed patches. Changes also update the projection window. Finish recording before switching. To list installed patches or start one by its full name, run these commands from the repository root. Replace `My Patch` with your folder name.

```sh
python App/main.py --list
python App/main.py --patch "User/My Patch" --open
```

Copy a factory patch into User before customising it. Git ignores user patches and recordings, so back them up separately. Only install patches you trust. A patch can include a Python adapter that runs on your computer.

## Interlock

The Factory patch uses the first six Live track meters, including group tracks. It runs without a saved Set path. Rename a track in Live to update its label. The third visual slot drives the close-ups when CUTS is enabled.

The app serves `Patches/Factory/Interlock/index.html` directly. The older `build_ink.py` script uses a legacy template and can overwrite newer changes.

Optional set-specific MIDI and drum settings belong in `Patches/User/Interlock.local.json`. Keep this file local. Removing it and restarting the app restores the meter-only mapping.

## Optional recording on Windows

Install the recording dependencies from the repository root.

```sh
python -m pip install -r requirements.txt
```

The video camera button records one loop or the full arrangement from the beginning and saves a 60 fps MP4 in `Recordings/`. Recording captures the default Windows audio output, including sounds from other apps. **Options → Audio Sync** adjusts audio timing in the exported file. The default advances audio by 80 ms. Set it to zero to remove the offset.

## Live connection

The local bridge uses `get_session_info` for transport and loop timing, `batch` with `get_track_meters` for track names and stereo levels, and `start_playback`, `stop_playback` and `set_current_song_time` for transport control. Marker sync and section looping use `get_locators` and `set_loop`.

If the interface stays on **WAITING FOR LIVE**, check that the Remote Script is enabled and supports these commands. If a grouped track shows no activity, expand its group in Live to restore individual meters.

## License

SonomikaLive is licensed under the [MIT License](LICENSE).

The embedded IBM Plex Mono font is covered by the [SIL Open Font License](App/IBM-Plex-Mono-OFL.txt).

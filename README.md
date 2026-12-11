# Steptoes

Your smart lights, in time with the music. Steptoes listens to the music playing in your room and moves your lights with every beat, build and drop. Works with Philips WiZ color bulbs today, more brands coming. Free, and it runs on your own computer: the audio is analyzed in your browser and never uploaded anywhere.

## Quick start

**Easiest: the app (no terminal, no Node.js).**

1. Download the app from the [Releases page](https://github.com/NJ-0803/steptoes/releases/latest): `Steptoes-Mac.zip` or `Steptoes-Windows.zip`. Unzip it.
2. Open it. Mac first time: right-click the app and choose Open (it's unsigned), and say Allow if macOS asks about finding devices on your local network, your lights need that. It offers to start at login, and a browser tab opens.
3. Open https://steptoes.vercel.app (or use the local tab it opened). Your bulbs are found automatically.
4. Pick a style, press Start, allow the microphone, play music.

**From source instead:** install Node.js (free, nodejs.org), download this repo (Code, Download ZIP, or `git clone`), then Mac: double-click "Start Steptoes.command", Windows: double-click "Start Steptoes.bat" (or run `npm start` in the folder). Same thing from step 3.

That's it. No account, no sign-up.

## How it works

- **Listening.** By default the browser takes the music straight from a Chrome/Edge tab or the system audio, so it hears the song and none of the room. Untick that to use the microphone instead; the microphone path is still there and now filters out rumble below 120 Hz. All analysis happens on your machine.
- **Beat.** Steptoes detects the tempo of the song from the last few seconds of audio and locks the lights to the beat grid. It searches 50-90 BPM, which is where slow songs live, and when two tempos score close it takes the slower one, so a 65 BPM track reads 65 instead of 130. Every beat gives a soft swell rather than a snap, and the swell is only as strong as the hit that caused it. Fast tracks above 90 BPM read as their slower subdivision on purpose.
- **Noise.** With the microphone, the beat detector only looks above 120 Hz (so rumble, traffic and fan noise drop out) and gates onsets on a threshold that follows the room, measured from a rolling median plus a multiple of the median absolute deviation. A hiss that never rises above that gate does not move the lights. Better still, tick "Listen to this computer's audio directly" and the room is out of the picture entirely.
- **Builds.** While the energy climbs, the lights step up in pulses that double in rate as the build goes on, then the lights drop out for the moment before the drop.
- **Drops.** It listens for the classic pattern, a build-up, a brief quiet dip, then the drop. On the dip the lights go fully off, and on the drop they burst hard in colour: flash, glitter, meteor or a rising sweep. A short effect plays for a few seconds, then normal sync resumes.
- **Transitions.** Every beat swells instead of switching, the colour moves on the phrase (every 8 beats) rather than at random, and a brightness limiter caps how far the level can travel in one frame, so nothing twitches.
- **Silence.** When the music pauses, the lights settle to a dim hold within about a second, and resume instantly when it comes back.
- **Auto-tune.** After Start, Steptoes listens for about 5 seconds to learn your room and music level, then keeps adapting. It remembers what it learned for next time. "Re-learn the room" is under Fine tuning.

## Modes and styles

- **Brightness** (Style tab): 1 to 10. 10 is full output, 5 is a little over half, 1 is a dim night light. It is saved with your other settings and scales everything the app sends to the bulbs.
- **Pulse** (default): colors drift, brightness follows the music.
- **Beat**: a new palette color on every beat.
- **Spectrum**: bass, mids and highs mix the color.
- **Ambient**: slow, smooth color wash.
- **Chill**: for slow songs and late nights. Gentle color breathing in your palette, low intensity, no flashes, no blackouts.
- **Let me handle bro**: full send. Every hue, brightness locked to the song's intensity, hard full-bright flashes on every beat, and a fast colored flicker right after each drop. Never white, saturation always stays full.

## Colors

Pick from curated club palettes (purples, magentas, cyans, deep reds, ocean, forest and more), or tap **Custom** and pick 1 to 3 colors. Steptoes completes the palette to 5 colors that match (neighbors, complements and deeper shades of your picks), live, even mid-song. The palette cards show a small 3D cone built from your colors.

## Multiple lights

Select 2 or more bulbs and colors and beat pulses sweep across them in a wave (each light shows the main color from a moment earlier). The Lights tab offers Wave, Slow wave, or All the same. One light behaves exactly as before.

## Spotify (optional)

Connect Spotify and Steptoes follows the real playback: instant pause and track-change detection, each song's tempo is remembered, and drops are learned per song (the first play learns, the next play blacks out right before the drop and hits on it).

What Spotify gives new apps today is playback state only: no BPM or audio analysis for apps created after 27 Nov 2024. So the beat itself still comes from the mic or tab audio. Needs Spotify Premium on the account that owns the app, 5 users max in Development Mode.

Setup:
1. developer.spotify.com/dashboard, log in, Create app.
2. Name and description: anything. Redirect URI: `http://127.0.0.1:5757/` (add `https://YOUR-SITE.vercel.app/` too if hosting). Tick "Web API".
3. Settings, copy the Client ID.
4. Open Steptoes at http://127.0.0.1:5757 (not localhost), Sound tab, paste the Client ID, Connect Spotify, Agree.
5. Play a song in Spotify and press Start. Add other people's Spotify emails under User Management (max 5). No client secret is needed or used.

## Watch demo

"Watch demo" on the Play tab (or open the site with #demo at the end) runs a simulated song, groove, build, blackout, drop, driving the page background and three virtual lights. No mic or bulbs needed.

## The local helper

WiZ bulbs only listen on your home WiFi, and a website cannot reach them directly. The helper is the small `server.js` in this folder: it serves the UI locally and forwards color commands to your bulbs over UDP. The packaged app from Releases is this same helper bundled with Node.js, so nothing needs installing. From source it runs with `node server.js` (default port 5757), and it is also what lets a hosted copy of the site (for example on Vercel) drive your bulbs: the hosted page talks to the helper on your computer (localhost ports 5757-5777, with CORS and Private Network Access headers). The status chip shows "Helper: connected" when it is found. The helper accepts only localhost and *.vercel.app origins (extend with `ALLOWED_ORIGINS=comma,separated,origins`).

## Hosting on Vercel (optional)

Put this folder in a git repo and import it in Vercel; vercel.json serves /public as a static site. Visitors open the site, run the helper once (`node server.js`), and reload. Chrome may ask to allow access to devices on your local network; say Allow. Safari blocks https pages calling http://localhost, so Safari users should use the local copy instead.

## If no bulb shows up

- Computer and bulb must be on the same WiFi (2.4 GHz networks count).
- In the WiZ app: Settings > Security > turn on "Allow local communication".
- On macOS: System Settings > Privacy & Security > Local Network, and make sure Steptoes (or Terminal, if you run from source) is allowed. If you clicked Don't Allow when it asked, the site still says "Helper: connected" but no lights appear.
- You can also type the bulb IP (WiZ app > bulb settings > About) under "Add a light by IP".

Works with any WiZ color bulb or lamp. Tip: for the cleanest result, play music from speakers near the computer, or choose a loopback input in your system sound settings.

## Tips

- The lights keep syncing when you switch to another browser tab or window. Keep the window open behind others rather than fully minimized; some browsers throttle fully hidden windows.
- Browser notes: Chrome or Edge recommended for tab-audio capture and background play.
- Fonts load from Google Fonts; self-host them if you prefer.

## Privacy

Audio is analyzed in your browser and never leaves your computer. Bulb commands stay on your local network. Spotify, if you connect it, talks only to Spotify's own API with your Client ID. There is no account, no tracking, no server of ours.


## The app

The Quick start covers install. Notes:

- The app runs the same helper as `server.js` at 127.0.0.1:5757, so https://steptoes.vercel.app finds it automatically. Opening the app again just opens the site.
- The Mac build is Intel (x64) and runs on Apple Silicon through Rosetta; macOS offers to install Rosetta once if needed.
- It runs quietly in the background (no dock or menu-bar icon). To quit it: Activity Monitor, find "steptoes-bin", stop it. On Windows, close its console window.
- The app is unsigned, so Mac asks for right-click, Open the first time, and Windows SmartScreen may ask for "More info", "Run anyway".

## Roadmap

- More light brands. The helper is now pluggable: each brand is a module in `brands/` (see `brands/wiz.js` for the adapter interface: discover, setColor, setWarm, setOff). WiZ is implemented and tested. Philips Hue (local bridge API), LIFX (LAN protocol) and Govee (LAN control) are planned and need testing on real hardware.

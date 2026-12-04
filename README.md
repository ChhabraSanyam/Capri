# Capri

A spatial AI companion for Meta Quest 3 and 3S. Capri is an embodied avatar who stands in your real room through passthrough AR, understands what you point at, controls your smart lights through Home Assistant, and answers questions and runs jobs through your own Hermes agent — hands only, seated, entirely in the browser, with no backend of her own.

**Try it:** open **https://project-capri.sanyamchhabra.in** in Quest Browser. Mock Mode is the default and needs no account, no smart home, and no configuration.

## Quick start

1. Put the controllers down so hand tracking takes over.
2. A full-page loading screen with a progress bar covers the page while the app, her avatar, and her voice lines arrive, then fades out. **Enter AR** is ready as soon as those three are in. Tap **Enable microphone** if you want voice (optional; the menu works without it). The speech model (about 40 MB on the first visit, cached afterwards) loads in the background and does not hold up Enter AR; until it is ready, only the menu works.
3. Tap **Enter AR**. Capri appears about 1.25 m ahead, waves, and greets you.
4. Point your right index finger at the bulb on your left. Hold a pinch with your left hand, say **"turn that on"**, and let go. She flicks her hand, the hacking effect streams to the bulb, and the light changes when the pulse lands.
5. Turn your left palm toward your face and poke the glowing button on your wrist. The menu opens with **Status, Lights, Commands, Ask Hermes, and Close**. Poke **Commands** to see every phrase she understands; poke a row to run it.
6. Say **"ask hermes"** (or poke the Ask Hermes tile) with your own Hermes connected: the Quest system keyboard opens, your question goes to Hermes, and pulsing dots appear above Capri while she waits.

## Features

- **Presence in your room.** A VRM avatar on the detected floor, or floating when there is none. She breathes, blinks, follows your head with her eyes. She holds her spot when you approach, steps aside only inside a 0.5 m comfort radius, re-homes only after 3 s out of view, and every destination stays inside the detected walls. Every 8–18 s she stretches, fidgets, or glances at a bulb or your furniture; ignore her for a minute and she says so.
- **Pointing selection.** A ring follows the light you point at, and Capri looks at it. A right pinch confirms a light for 8 seconds. Gaze breaks ties when two markers are close.
- **Push-to-talk voice.** Hold a left pinch; a small bubble above Capri shows she is listening, then your words. An untracked hand never counts as pinching, and if the hand drops out of view mid-pinch the mic closes and the unfinished words are discarded. Offline recognition with a restricted grammar — no audio leaves the headset. Commands: turn on/off ("turn that on" or "turn on that"), named lights, dim, brighten, set to one of 12 colours, "that one" to pick a light; "hello"/"hi"/"hey capri" (she answers herself with a wave), "come here", "go away", "sit on the table" (a desk counts as a table; say "table", because the recogniser only listens for that word), "sit on the couch", "look at me", "point at that", "remember this as window/door/bed/tv/kitchen", "set a timer for 1–60 minutes", and "ask hermes". Sitting and coming back work as many times as you like.
- **Situational voice lines.** Every recorded line is tagged to the situation that triggers it — greeting, ignored, light ack, light success/failure, toggle tease, Hermes thinking/done/failed, timer, generic error, repeat — so she never says a lamp quip as a hello. 88 lines, 7–9 variants per situation, each request picks only from its own situation. Generated at development time with Piper. Dynamic text (like naming the light you toggled) is shown as a speech bubble with a chirp, because Quest Browser has no speech synthesis.
- **Hacking effect.** Hand flick, cyan/magenta beams, hexagon glyphs, sparks, and a pulse on the target for every light command. The command is sent when the pulse lands; the result line reflects the real outcome. Capped particle budget, at most 5 draw calls, and a quality governor that halves emission if frame time runs long.
- **Wrist menu, clear view.** After Enter AR you see only Capri, the lights, and her bubbles. Turn your left palm toward you and a small button appears on that wrist; poke it with your right index finger to open or close the menu. It sits in front of you, not head-locked, and auto-hides after 30 s untouched.
- **Commands tile.** Generated from the same phrase table as the speech grammar, so it can never drift. Lights and Capri tabs; rows without a parameter run on a poke.
- **Hermes Agent (optional).** Ask Hermes (tile or spoken "ask hermes") opens the Quest system keyboard, and your message goes to your Hermes as a run, which decides whether to answer directly, use tools, or ask for an approval (Approve/Deny on the task panel; one pinch approves one operation). A plain answer appears as Capri's speech bubble (cut at about 280 characters); the task panel opens only for steps or an approval. Every message in a visit (one page load or AR launch) continues the same conversation; a page refresh starts fresh. There is no reply timeout (only a 15 s limit on connecting), so slow is not failed, and a Hermes that goes away is re-tested in the background and reconnects without a reload. A small three-dot indicator above Capri shows she is waiting, and the tile reads Cancel meanwhile. Without a connection the tile reads "Set up Hermes on the 2D page".
- **Live Mode (optional).** Enter your Home Assistant (and optionally Hermes) credentials on the 2D page and Capri switches to your real lights automatically; **Forget credentials** returns to Mock Mode. Teach her a lamp with a visible pointer: a ray from your fingertip and a ring show where the marker will land, and a pinch places it there. Each position is saved with a WebXR anchor and restored on the next visit (anchors restore to within about 10 cm; a "Re-teach lights" action stays available).
- **Stable room tracking.** The session asks for a boundaryless (`unbounded`) reference space with a `local-floor` fallback. After a tracking reset, the bulbs and Capri re-place in front of you, and lights without an anchor are flagged for re-teaching.
- **Pause and resume.** The Quest system menu pauses animation, timers, effects, the microphone, and audio; resume announces timers that ran out. A pinch held through a resume never triggers push-to-talk.

## How it works

Capri is a static site: no Capri server, no proxy, no bridge. The headset's browser talks to your Home Assistant and your Hermes directly over HTTPS. All decision logic — intent parsing, pointing, the persona, the task model, the response contract, the menu state, the Commands list — lives in pure `src/domain/` modules with no Three.js, DOM, or IWSDK imports, covered by unit and property tests. The XR, audio, and UI layers are thin adapters behind ports.

Speech recognition runs on the headset with Vosk and a restricted grammar rebuilt in single-digit milliseconds whenever a device is added or renamed. Hermes receives only a short context note — the pointed light's name and your registered lights with their on/off states; no coordinates, no room mesh. Hermes is asked to reply in a fixed structure (`speech`, `emotion`, `animation`, at most one `action`); Capri validates the reply before doing anything with it, and an action runs only if its target exists in the room. She never claims a result she has not received, and the agent's chain of thought is never read, shown, or logged.

Two tiers of intelligence: everything you say as a command runs on the headset, offline (Tier 1). Only what you type through Ask Hermes goes to your Hermes (Tier 2). Free speech outside the grammar is never sent to Hermes; she asks you to say it again. With Hermes absent or down, Capri says so in character.

## Your credentials

Credentials are stored **only on this device**, in the browser's storage for this site, and are sent **only to the endpoints you enter**. They never go to the app's host or anyone else, and are never logged. The dedicated subdomain keeps browser storage isolated to this app. The "Remember on this device" toggle off keeps them in session storage instead; **Forget credentials** removes them and returns Capri to Mock Mode.

## Browser requirements

- Meta Quest 3 or 3S, Quest Browser, over HTTPS (the hosted link already is).
- Hand tracking only; no controller is required anywhere. Seated and stationary use.
- Quest Browser has no `speechSynthesis`, so text outside the recorded voice library is shown as a speech bubble with a chirp.
- The Quest system keyboard appears only in Quest Browser builds that support it in WebXR; if it is not offered, the text entry is hidden and the menu says so.

## Live Mode

### What you need

| Backend                 | Needs                                                                                                         |
| ----------------------- | ------------------------------------------------------------------------------------------------------------- |
| Home Assistant (lights) | An HTTPS URL you can reach from the headset, a long-lived access token, and this app's origin allowed in CORS |
| Hermes Agent (optional) | An HTTPS URL in front of the API server, an API key, and this app's origin in `API_SERVER_CORS_ORIGINS`       |

### Configure it on the headset

1. On the 2D page, open **Connect your own home (optional)**.
2. Paste your **Home Assistant URL** and **long-lived token**; optionally your **Hermes URL** and **Hermes key**. Tap **Save**: a complete set switches Capri to Live Mode automatically and the mode badge updates at once. A half-filled pair stays in Mock Mode and names what is missing.
3. Tap **Test connections**. Each integration gets one result line, with the exact origin to allow if CORS blocks it.
4. Tap **Enter AR**. The bulbs are gone; your real lights are listed for teaching.
5. **Forget credentials** returns Capri to Mock Mode at any time.

### Home Assistant

- **Token:** create a long-lived access token under Profile → Security.
- **HTTPS:** use your Nabu Casa remote URL, Tailscale Serve/Funnel HTTPS, or a reverse proxy (Caddy, nginx) with a real certificate. Plain `http://` is refused — WebXR pages cannot make mixed-content requests.
- **CORS:** on Home Assistant 2026.8 and later, add the origin in the UI (Settings → HTTP / allowed origins). On earlier versions, add it to `configuration.yaml`:

  ```yaml
  http:
    cors_allowed_origins:
      - https://project-capri.sanyamchhabra.in
  ```

  The origin must match exactly, with no trailing slash. The YAML block is imported and deprecated from 2026.8; the UI path replaces it.

### Hermes Agent

1. Enable the API server in `~/.hermes/.env` or under `gateway.api_server` in `config.yaml`: `API_SERVER_ENABLED=true` and `API_SERVER_KEY` (16+ characters), then run `hermes gateway`.
2. Put it behind HTTPS. A Cloudflare Tunnel works well; its CORS headers pass through.
3. Set `API_SERVER_CORS_ORIGINS=https://project-capri.sanyamchhabra.in` (exact, no trailing slash) and restart.
4. **Warning:** the API key unlocks the agent's full toolset, including terminal commands on the machine it runs on. Only store it on a headset you control.

In Capri, Hermes is reached one way: **Ask Hermes** (tile or the spoken "ask hermes"). It opens the Quest system keyboard; your message runs on Hermes (`POST /v1/runs`), which may answer, use tools, or raise an approval. Approvals appear on the task panel with Approve/Deny; one pinch approves one operation. Capri sends a random session id with every run, kept in memory only, so context carries across messages until the page reloads or you re-enter AR. A reply is never timed out. If Hermes is down, the 2D page and the headset re-test it on their own (when you start AR, before a send, and every 30 s while it is failed), so restarting it needs no page reload.

### Same-origin option (serve from Home Assistant)

You can serve the built app from HA's `/config/www` (it then loads at `/local/capri/`), which makes requests same-origin and removes the CORS entry. Caveats: the app must be built with a matching base path; the security headers from `vercel.json` (CSP, Permissions-Policy) do **not** apply, so verify them yourself; WebXR still requires HTTPS; watch the console for 404s on first load.

### Troubleshooting

| Symptom                                                     | Cause                                           | Fix                                                                                                                              |
| ----------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| "Could not reach" on Test connections, no status in console | CORS blocked (appears as a plain network error) | Add `https://project-capri.sanyamchhabra.in` to the allowed origins (HA) or `API_SERVER_CORS_ORIGINS` (Hermes), restart, re-test |
| Request refused, nothing sent                               | Mixed content: an `http://` endpoint            | Use an HTTPS URL                                                                                                                 |
| 401                                                         | Token or key rejected                           | Re-create the token / check the key                                                                                              |
| Preflight answered by something else                        | A proxy in front answering `OPTIONS`            | Check the proxy's CORS handling                                                                                                  |

Safe preflight check (no token needed):

```sh
curl -sS -i -X OPTIONS https://your-hermes-host/v1/runs \
  -H "Origin: https://project-capri.sanyamchhabra.in" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: authorization,content-type,idempotency-key"
```

It must return 200 with `access-control-allow-origin: https://project-capri.sanyamchhabra.in`.

## Development

Prerequisites: Node 22.18 or newer, ffmpeg (for the voice script).

```sh
npm install
npm run fetch:vosk      # downloads the speech model (git-ignored)
npm run build:lexicon   # builds the recognition lexicon from the model
npm run dev             # HTTPS dev server on port 8081
```

Open the URL from `npx @iwsdk/cli dev status` (under `runtimeUrls.network`) in Quest Browser on the same Wi-Fi, and accept the certificate warning. Over USB: `adb reverse tcp:8081 tcp:8081` and open `https://localhost:8081/`. A tunnel (Cloud Tunnel, ngrok) is a last resort — a tunnel URL is a different origin, so saved settings and backend CORS entries do not carry over.

The dev server includes IWER, the browser-based XR emulator, for most verification. The dev overlays are off by default and enabled per load:

| Query               | Shows                        |
| ------------------- | ---------------------------- |
| `?dev=1`            | The developer panel          |
| `?handtest=1`       | The hand test panel          |
| `?hands=1`          | Hand joint dots              |
| `?perf=1`           | Frame-time overlay           |
| `?fakehands=manual` | Scripted fake hand source    |
| `?pointgate=0/1`    | Override the point-pose gate |
| `?clipidle=0/1`     | Override the idle clip       |

Commands:

| Command                | Runs                                                                |
| ---------------------- | ------------------------------------------------------------------- |
| `npm run typecheck`    | TypeScript check                                                    |
| `npm test`             | Vitest suite (unit + property tests)                                |
| `npm run lint`         | Domain purity lint                                                  |
| `npm run voice`        | Regenerate the voice library (Piper; see `docs/voice-engine.md`)    |
| `npm run build`        | Production build                                                    |
| `npm run check`        | Lint plus 21 smoke checks on the build                              |
| `npm run build:vercel` | Full deploy build (typecheck, tests, model, lexicon, build, checks) |

## Deployment

Vercel, from the Git integration (or the CLI). Set the project's Node version to 22.x, add the domain, and point the DNS CNAME at the target Vercel shows (DNS only, no proxy). The build runs the 21 smoke checks last; if any fails, the previous production deployment stays live. Details: [`docs/hosting.md`](docs/hosting.md).

## Known limitations

- Restricted voice grammar; free speech outside it is not understood and is never sent to Hermes. Both "turn that off" and "turn off that" work; results arrive about 2.5 s after you stop talking.
- Lines outside the voice library, including every Hermes reply, are a bubble with chirps.
- Mock Mode has no agent ("ask hermes" gets the not-connected line); every bulb starts off.
- Hermes replies are not spoken: plain answers show as a speech bubble of about 280 characters, and a slow reply is waited for, not timed out. A Hermes session lasts one page load or AR launch.
- Quest frame time is not measured; the target is 72 fps.
- The right hand always points and the left wrist holds the button; there is no swap setting.
- Restored anchors land within about 10 cm.
- The avatar is a sample VRM model, swappable via one config path.

## Docs

| Doc                                                            | What it covers                                                                                                              |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| [`docs/demo-path.md`](docs/demo-path.md)                       | The two-minute demo script, where things appear, the menu tiles, working phrases, fallbacks                                 |
| [`docs/description.md`](docs/description.md)                   | Project description: quick reference, short and long descriptions, limitations                                              |
| [`docs/demo-video-plan.md`](docs/demo-video-plan.md)           | Shot list and Quest recording method for the demo video (under 3 minutes)                                                   |
| [`docs/submission-checklist.md`](docs/submission-checklist.md) | Deploy, headset checks, video, and form steps before the deadline                                                           |
| [`docs/project-plan.md`](docs/project-plan.md)                 | Step order, cut-line, project structure, IWSDK API check                                                                    |
| [`docs/spike-report.md`](docs/spike-report.md)                 | Milestone 0 headset results and the capability flags they set, plus the boundaryless session and system keyboard follow-ups |
| [`docs/hosting.md`](docs/hosting.md)                           | Vercel build, deploy, domain, and smoke checks                                                                              |
| [`docs/hermes-integration.md`](docs/hermes-integration.md)     | The confirmed Hermes API surface, the single run path, sessions, timeouts, and reconnect, with sources                      |
| [`docs/voice-engine.md`](docs/voice-engine.md)                 | Piper setup, the situation-tagged manifest, loudness normalisation                                                          |
| [`docs/performance-note.md`](docs/performance-note.md)         | Scene cost, emulator measurements, and the headset readings table                                                           |
| [`docs/comfort-check.md`](docs/comfort-check.md)               | Comfort and accessibility checks                                                                                            |
| [`docs/animation-clips.md`](docs/animation-clips.md)           | The idle clip, how to add or remove clips safely                                                                            |
| [`docs/THIRD_PARTY.md`](docs/THIRD_PARTY.md)                   | Full third-party asset and license details                                                                                  |

## Third-party assets

- **Avatar:** "VRM1_Constraint_Twist_Sample" by pixiv Inc. (VRM Consortium samples), VRM Public License 1.0. Unmodified; credited though not required.
- **Idle animation:** `idle_loop.vrma` from pixiv/ChatVRM, MIT.
- **Speech model:** `vosk-model-small-en-us-0.15` (Alpha Cephei), Apache 2.0, via `vosk-browser` (Apache 2.0).
- **Voice:** Piper `en_US-kristin-medium` (LibriVox-derived); Piper itself is a dev-time tool and does not ship.
- **Libraries:** `@iwsdk/core`, `super-three` (three.js), `@pixiv/three-vrm`, `@pixiv/three-vrm-animation` (MIT), plus Vite, Vitest, fast-check, esbuild, jsdom.

## License

This project is licensed under the GNU General Public License v3.0 - see the [LICENSE](LICENSE) file for details.
Third-party assets keep their own licenses (see above and `docs/THIRD_PARTY.md`).

---

## Built with Kiro

[`docs/kiroween-2026.md`](docs/kiroween-2026.md) | The Kiro write-up

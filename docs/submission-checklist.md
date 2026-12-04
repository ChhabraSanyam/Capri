# Submission checklist

Work through the sections in order: the first section deploys the current build, and every later check runs against that deployment.

| Deliverable | Value | Source |
| --- | --- | --- |
| Hosted playable link | https://project-capri.sanyamchhabra.in | [`hosting.md`](hosting.md) |
| Demo video (shorter than 3:00) | `VIDEO_URL_TBD` (fill in after upload) | [`demo-video-plan.md`](demo-video-plan.md) |
| Project description | See the file | [`description.md`](description.md) |
| README and deploy config | `README.md`, `vercel.json` | [`../README.md`](../README.md), [`../vercel.json`](../vercel.json) |
| Demo_Path (the 2-minute script) | `docs/demo-path.md` | [`demo-path.md`](demo-path.md) |

## 1. Commit and deploy the current build

Vercel builds from the git checkout, not from this machine. `npm run build:vercel` runs typecheck, the tests, `vite build`, and `npm run check`. Every file those steps read must be committed, or the Vercel build fails and the previous deployment stays live.

The task 33 changes are already committed and pushed: `main` matches `origin/main` at `f9459b1`. The working tree now holds the task 34 (headset round 2) changes, and some of them are already staged. All of them belong in the next commit, the deletions included. This list was derived from `git status --short` on the working tree after task 34.7 (280 entries):

- **Modified** (124 files; staged or not, `git add -A` takes both):
  - `README.md`, `index.html` (the pre-AR page and the loading screen), `voice/voice-manifest.txt` (the situation-tagged manifest)
  - Docs (10): `docs/animation-clips.md`, `comfort-check.md`, `demo-path.md`, `demo-video-plan.md`, `description.md`, `hermes-integration.md`, `hosting.md`, `performance-note.md`, `submission-checklist.md`, `voice-engine.md`
  - `public/ui/dev-panel.uikitml`, `public/ui/hud-menu.uikitml`
  - `public/voice/index.json` and `public/voice/greeting_01.mp3` to `greeting_07.mp3` (re-synthesised)
  - 55 files under `src/` (the Hermes adapter, HUD, speech grammar, Persona, settings, setup page, hands, and app wiring), 37 under `tests/`, 5 under `tools/` (`tools/checks/rules.ts`, `tools/voice-script/*`, `tools/audio-mix/*`)
  - The four spec files under `.kiro/specs/capri-spatial-companion/`
- **Deleted** (52 files; the Vercel checkout still has them until the deletion is committed):
  - `src/ui/setup-page/capri-load-view.ts`
  - 51 old voice files: `public/voice/celebrate_*`, `confirm_*`, `error_*`, `task_complete_*`, `thinking_*` (7 each), and `quip_*`, `tease_*` (8 each), all `.mp3`
- **New** (104 files; modified files import or read them, so committing only the modified files breaks `npm run typecheck`, the tests, or the voice-index smoke check):
  - 81 voice files under `public/voice/`: `generic_error_01-07`, `greeting_08`, `hermes_done_01-07`, `hermes_fail_01-07`, `hermes_thinking_01-07`, `ignored_01-07`, `light_ack_01-08`, `light_fail_01-07`, `light_success_01-09`, `repeat_01-07`, `timer_01-07`, and `toggle_tease_01-07` (each `.mp3`)
  - `src/app/hermes-connection-monitor.ts`
  - `src/domain/hermes-connection.ts`, `src/domain/load-progress.ts`, `src/domain/thinking-indicator-model.ts`, `src/domain/persona/situations.ts`, `src/domain/pointing/hand-plausible.ts`
  - `src/ui/thinking-indicator.ts`, `src/ui/setup-page/load-screen.ts`
  - `tests/fixtures/hand-loss-rig.ts`
  - `tests/property/`: `hermes-connection`, `hermes-only-through-ask`, `hermes-session`, `hud-tiles-thinking`, `live-mode-follows-credentials`, `repeated-sit`, `spatial-note`, `thinking-pending`, `untracked-hands-never-pinch`, and `voice-situations` (each `.test.ts`)
  - `tests/unit/`: `hand-tracking-loss`, `hermes-connection-monitor`, `load-progress`, and `persona-situations` (each `.test.ts`)

The smoke checks (`tools/checks/run-checks.ts`) read `README.md` and every file it links to, `public/voice/index.json` (checked against `voice/voice-manifest.txt`), and the `public/ui/*.uikitml` files copied into `dist/ui/`. `dist/`, `.tmp/`, `.env`, and `public/vosk/` are git-ignored and must stay out of the commit. The Vosk model is fetched during the Vercel build.

- [ ] Check locally that the production pipeline passes (needs `public/vosk/`; run `npm run fetch:vosk` and `npm run build:lexicon` first if it is missing):

  ```sh
  npm run typecheck && npm test -- --run && npm run build && npm run check
  ```

  The last line must read `21 of 21 checks passed.`
- [ ] Stage, review, and commit:

  `git add -A` with paths stages new, changed, and deleted files under those paths, so the 52 deletions are committed too. Every path in the list above is under one of these:

  ```sh
  git add -A README.md index.html docs src tests tools voice public/ui public/voice .kiro/specs/capri-spatial-companion
  git status --short
  ```

  `git status --short` must print nothing. If it lists a file, it was missed: add it by name (`git add -A <path>`, or `git rm <path>` for a deleted one). If it lists anything under `dist/`, `.tmp/`, `public/vosk/`, or an `.env` file, stop: that file must not be committed.

  ```sh
  git commit -m "Headset round 2: push-to-talk fix, situational voice lines, loading screen, trimmed commands, single Ask Hermes path with one session"
  git push origin main
  ```

- [ ] In the Vercel dashboard, open the new deployment's build log. It must end with `21 of 21 checks passed.` and the deployment must be promoted to production. If a `FAIL` line appears, it names the check and the file. Commit the missing file and push again.

## 2. Hosted link (Requirement 31.1)

- [ ] **HTTPS and headers.** On the Mac:

  ```sh
  curl -sI https://project-capri.sanyamchhabra.in/ | grep -iE '^HTTP/|content-security-policy|permissions-policy|strict-transport-security'
  ```

  Expect `HTTP/2 200` and all three headers.
- [ ] **Fresh profile on desktop.** This proves Mock Mode needs no saved state:

  ```sh
  open -na "Google Chrome" --args --user-data-dir="$(mktemp -d)" https://project-capri.sanyamchhabra.in
  ```

  Expect the **Mock Mode** badge, no setup form in the way, and **Voice model ready** after the 41 MB download. Close that window when done. A desktop browser cannot enter AR, so this does not replace the Quest check.
- [ ] **Quest Browser, clean state.** In Quest Browser, clear this site's data (Settings, Privacy, Clear browsing data) or open a private window, so no saved credentials or cached model remain. Then:
  1. Open `https://project-capri.sanyamchhabra.in`. The page loads with no certificate warning and shows the full-page loading screen with a progress bar, which fades out when the app, her avatar, and her voice lines are in.
  2. The **Mock Mode** badge shows. Do not open **Connect your own home**.
  3. Put the controllers down. Tap **Enable microphone** and allow it.
  4. Wait for **Voice model ready**.
  5. Tap **Enter AR**. Capri appears, waves, and says her greeting, and three mock bulbs appear. Nothing else floats in view: no hand joint dots, buttons, or status panels.
  6. Point the right index finger at a bulb, hold a left pinch, say **"turn that on"**, let go. The bulb lights after the hacking effect.
  7. Turn the left palm toward you and poke the wrist dot with the right index finger. The **Capri menu** opens on **Status** with **Mode: Mock Mode** and **Hermes: Not configured**. Poke **Commands**, point at a dark bulb with the right hand, and poke the **"turn that on"** row with the left index finger. The bulb lights after the hacking effect.
  8. Poke the **Ask Hermes** tile (it reads **Set up Hermes on the 2D page**), or say **"ask hermes"**. Capri answers in a bubble that Hermes isn't connected, and no task panel opens. Say **"hello"**: she waves and answers with a greeting line.
- [ ] Run the rest of the post-deploy smoke check in [`hosting.md`](hosting.md), section "5. Post-deploy smoke check" (cache headers, voice files, no CSP violations).

## 3. Quest-only checks still open

These need the headset. Do them before recording the video, because a result can change the build (step 3 below).

- [ ] **Performance readings.** Follow [`performance-note.md`](performance-note.md), "How to take the reading", steps 1 to 10, starting from `https://project-capri.sanyamchhabra.in/?perf=1`. Fill every `TBD` in the "Quest readings" table, including the headset, Quest Browser version, and refresh rate line. The depth occlusion rows need the dev server (step 8 there); skip them if short of time and leave depth occlusion off.
- [ ] **Comfort check.** In one seated session, tick the boxes in [`comfort-check.md`](comfort-check.md), "Headset check (user)": menu poke reach, ray-pinch reach without turning the shoulders, text readability (including marker labels at 1.8 to 2.2 m), Capri's size at 1.25 m and her personal space, the hacking effect not strobing, and no strain after 10 minutes. Then change the "Reach, readability, and Avatar scale on the headset" row in that file's summary table to the result.
- [ ] **Task 33 pieces on the headset.** Each one has been tested in code and in the desktop emulator only. Use `https://project-capri.sanyamchhabra.in` in Mock Mode unless noted. If one fails, add it to "Limitations" in [`description.md`](description.md) and to "Known limits" in [`demo-path.md`](demo-path.md).
  1. **Boundary.** Enter AR and look for the Quest boundary in passthrough. Walk across where it used to be: the bulb markers stay put. With USB remote DevTools, the console shows `[capri:xr-space] reference space: unbounded granted` (or a warning naming the fallback). Fill in the "Headset results" table in [`spike-report.md`](spike-report.md), section "Follow-up, 2026-11-18: boundaryless session".
  2. **Wrist menu.** With the left palm facing you, the dot appears within about a quarter second and hides when you turn the palm away. A right index poke opens the menu straight ahead, a little below eye level; a second poke closes it. The menu stays in place when you turn your head, closes after 30 s untouched, and closes when a row runs. Note whether Quest's own palm menu icon shows over the dot or opens during the poke. A left pinch with the palm down still talks.
  3. **System keyboard.** The keyboard now opens only from **Ask Hermes**, so test it with Hermes connected (see "Optional: live Hermes" below). Poke the **Ask Hermes** tile (or say "ask hermes"). The Quest system keyboard shows (at once, or after one pinch), Capri pauses while it is up, and typing a question plus Done sends it. If the menu shows **Text entry is not available here** instead, the keyboard is unsupported in this session. Fill in the "Headset checks" table in `spike-report.md`, section "Follow-up, 2026-11-18: Quest system keyboard".
  4. **Teach pointer.** Menu, **Lights**, **Teach a light**. A thin ray runs from the right index fingertip to a ring. On a wall or table the ring sits on the surface (blue). Pointing at open space puts it 2.0 m along the finger (amber) with **Nearer** and **Farther**. In Live Mode, a right pinch places the marker at the ring, never at the hand. Poke **Cancel** to leave in Mock Mode.
  5. **Hair.** Watch Capri for 15 s, then turn your head quickly and stop. Her hair hangs down and settles within about 2 s. It never floats up or sticks out.
  6. **Personal space.** Lean toward Capri: she holds her spot. Stand up and step to within about half a metre of her: she steps aside, not back. Face a nearby wall and say **"go away"**: she stays on your side of the wall.
- [ ] **Task 34 (round 2) fixes on the headset.** Each one has been tested in code and in the desktop emulator only. Use the hosted link in Mock Mode unless noted. If one fails, add it to "Limitations" in [`description.md`](description.md) and to "Known limits" in [`demo-path.md`](demo-path.md).
  1. **Left hand out of view.** Enter AR and keep the left hand low and out of view for 10 s: no **Listening** bubble appears and the mic stays off. Then hold a left pinch, say "turn that on", and move the hand out of view while still pinching: the bubble disappears at once and no command runs. Bring the hand back with the fingers still closed: nothing starts until you open the hand and pinch again.
  2. **Situational voice lines.** Watch and listen through the arrival greeting, a spoken "hello", five or six light commands, a toggle tease (three on/off toggles of one bulb within a minute), 60 s of no input (the ignored line), and a timer. Greeting and ignored lines never mention lights or Hermes, and the light lines only appear after light commands. A line that does not fit is a bug: note its text (the voice manifest id is in the console).
  3. **Pre-AR page and loading screen on the hosted link.** In a private window (or after clearing the site's data), open the link. The loading screen with its progress bar shows from the first paint, the percentage rises, and it fades out in under a second at the end. **Enter AR** is enabled while the speech model is still downloading. The entry page is readable in the Quest 2D window, with the **Connect your own home** section collapsed. Optional: throttle the connection and confirm that a failed part shows its reason with **Retry**.
  4. **Auto Live Mode.** On the 2D page, open **Connect your own home**, enter a Home Assistant URL and token, and select **Save**. The badge reads **Live Mode** within a moment, with no separate switch. Clear the token and save again: the page stays in Mock Mode and names what is missing. **Forget credentials** returns to **Mock Mode**.
  5. **Repeated sit.** With a desk or table scanned, say "sit on the table", then "come here", then "sit on the table" again, three rounds in a row. She sits every time and never says she can't hold you or can't find a table. If a couch was scanned, "sit on the couch" works too.
  6. **Hermes session continuity** (needs your own Hermes, see "Optional: live Hermes"). Ask Hermes: "My favourite colour is teal." Then ask: "What colour did I just mention?" The answer refers to teal. Reload the page, enter AR, and ask the second question again: Hermes no longer knows, because a new page load is a new session.
  7. **No timeout with a slow request.** Ask Hermes something that takes more than a minute, for example "wait 90 seconds with a tool, then say done". The three dots keep pulsing, no failure line or "Hermes unavailable" appears, and the answer arrives when it is ready. Poke **Cancel** on another slow request: the dots disappear within half a second.
  8. **Reconnect after restarting Hermes.** With Hermes connected, stop the gateway and poke **Ask Hermes** until the tile reads **Set up Hermes on the 2D page**. Start Hermes again and wait up to 30 s with the page visible (no reload). The tile returns to **Ask Hermes**, and on the 2D page the Hermes result updates by itself.
  9. **HUD tiles and thinking dots.** The menu has exactly **Status, Lights, Commands, Ask Hermes, and Close**: no **Give Hermes a task**, and no **Type** on **Commands**. While a Hermes request is pending the three dots sit above Capri without covering her speech or transcript bubble.
- [ ] **If a result changes the build** (the performance note says the frame time is over budget, or depth occlusion holds the budget and `depthOcclusion` goes to `true` in `src/config/feature-flags.ts`): make the change, repeat section 1, and repeat the Quest steps in section 2 on the new deployment.
- [ ] **Update the submission text.** In [`description.md`](description.md), "Limitations", rewrite "Frame time on the headset is not measured yet" and "Comfort on the headset is not checked yet" with the results, or delete them if both passed. Commit and push the filled-in docs:

  ```sh
  git add docs/performance-note.md docs/comfort-check.md docs/description.md
  git commit -m "Record Quest performance and comfort results"
  git push origin main
  ```

- [ ] **Optional: live Home Assistant.** Only needed if the video uses shot 9 or the text claims a tested Live Mode. Follow the README section "Live Mode": HTTPS URL, long-lived token, and `https://project-capri.sanyamchhabra.in` in the CORS allowed origins. Then on the headset follow "Configure Live Mode on the headset", steps 1 to 7. Expect a success line for Home Assistant from **Test connections**, and the menu's **Status** tile in AR reading Live Mode with Home Assistant connected. Teach one real lamp (menu, **Lights**, **Teach a light**), then point at it and say "turn that off". The real lamp turns off when the pulse lands. If anything fails, use "Troubleshooting Live Mode" in the README, including the `curl -i -X OPTIONS` preflight check.
- [ ] **Optional: live Hermes.** Same session, with **Hermes URL** and **Hermes key** filled in. Each item below closes one open point in [`hermes-integration.md`](hermes-integration.md), section "H. Still unconfirmed". Write the result next to the matching item in that section.
  1. **Test connections** shows a success line for Hermes. This is the first authenticated call from Quest Browser (section G).
  2. In the menu, the **Ask Hermes** tile reads **Ask Hermes** (not **Set up Hermes on the 2D page**). Poke it (or say "ask hermes"), type a short free-form question on the system keyboard, and press Done. Three dots pulse above Capri, then the answer shows in her speech bubble (cut at about 280 characters) and the task panel stays closed. That confirms what the runs endpoint returns for a plain question (section I). Note how many seconds the reply took (item 6).
  3. Ask something that needs tools, for example "use a tool to tell me today's date". The task panel shows steps as they happen, not all at once at the end. That confirms live event delivery through Cloudflare Tunnel (item 5) and the event shapes (item 2).
  4. Ask Hermes to run a shell command, for example "run `uname -a` in the terminal". If Approve and Deny appear, approvals work (item 4). If the run finishes without asking, record that the approval policy does not raise requests for API runs.
  5. Item 1, the exact Hermes build, stays open unless `hermes --version` on the server prints more than 0.21.4.

  If Hermes does not work from the headset, leave shot 9 out of the video and keep the "Live Hermes is not yet confirmed end to end" limitation in the submission text.

## 4. Demo video (Requirements 31.2, 31.4)

- [ ] Record following [`demo-video-plan.md`](demo-video-plan.md): the test take first, then three main takes and the signature pickups, each from a fresh reload, with the phone B-roll running. Do not use `?perf=1` in a recorded take.
- [ ] Edit with the plan's "Editing checklist". The video must show Mock Mode from the hosted link (shot 2), hands-only interaction, the signature moment (shot 1), and the wrist menu with a Commands row (shots 6 and 7). Hermes appears only in the optional Live Mode shot 9, and no Mock Mode shot shows a Hermes task.
- [ ] Check the exported length is under 3:00 (standard cut about 2:15, ceiling 2:55):

  ```sh
  mdls -name kMDItemDurationSeconds capri-demo.mp4
  ```

  The value must be below 180, and should be 175 or lower.
- [ ] Upload the video where the submission form asks (for example YouTube, unlisted or public, not private). Open the link in a signed-out browser window to confirm it plays.
- [ ] Replace `VIDEO_URL_TBD` in the table at the top of this file with the link.

## 5. Submission form (Requirements 31.3, 31.5, 31.10)

- [ ] Paste the fields from [`description.md`](description.md), "Quick reference": title, tagline, playable link `https://project-capri.sanyamchhabra.in`, platform, input, play position.
- [ ] Fill in any track, category, or award fields the submission form requires.
- [ ] Paste the description: the "Long version" if the form allows about 550 words, else the "Short version". Add "How to try it" if the form has an instructions field. Paste the remaining sections where the form has room for them.
- [ ] Paste the video link.
- [ ] If the form asks for a source or docs link, give the repository and point to `README.md` (Mock Mode from the hosted link, Live Mode setup, third-party licenses).
- [ ] Submit before the deadline. Keep the confirmation email or screenshot.

## 6. Final link check

- [ ] Every link in the README resolves. This runs as part of `npm run check`, and section 1 already ran it. To rerun it on its own after `npm run build`:

  ```sh
  npm run check:smoke
  ```

  The line `PASS  README links resolve` must appear.
- [ ] The hosted link in the README, `docs/description.md`, the video's title card and closing card, and the form all read `https://project-capri.sanyamchhabra.in`.

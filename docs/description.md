# Capri: project description

Every claim below describes the current product. The limitations section lists what has not been verified.

## Quick reference

| Field | Value |
| --- | --- |
| Title | Capri |
| Tagline | A spatial AI companion who stands in your room, sees what you point at, and hacks your lights. |
| Platform | Meta Quest 3 and 3S, Quest Browser (WebXR, passthrough AR) |
| Input | Hand tracking only. No controllers. |
| Play position | Seated, stationary |
| Playable link | https://project-capri.sanyamchhabra.in |
| Setup needed | None. Mock Mode is the default. |
| Time to try | About 2 minutes for the scripted path |
| Built with | IWSDK, Three.js, three-vrm, Vosk (vosk-browser), Piper (dev-time voice generation) |
| Source and docs | `README.md` (setup, Live Mode, third-party licenses), `docs/demo-path.md` (the 2-minute script) |

Shorter taglines, if a form limits length:

- "Point at a lamp, say 'turn that on', and Capri hacks it."
- "An embodied AI companion for your real room, hands only."

## Short version (about 100 words)

Capri is a spatial AI companion for Meta Quest. She stands in your real room in passthrough AR, the mode where the headset shows your room through its cameras. Point at a lamp with your right index finger, hold a pinch with your left hand, and say "turn that on". Capri looks at the lamp, flicks her hand, and sends a beam of hacking effects to it. The light changes only when the effect lands, and she reports what really happened. She teases, fidgets, and glances at your furniture. Hands only, seated. The hosted link opens in Mock Mode, so no smart home or setup is needed.

## Long version (about 550 words)

Capri is a spatial AI companion for Meta Quest 3 and 3S. She is an animated VRM avatar who stands on your real floor in passthrough AR. She breathes, blinks, and follows your head with her eyes. She holds her spot when you lean toward her and steps aside only if you come within half a metre. If you look away from her for 3 seconds she glides back into view, and her destinations stay inside the walls the headset has detected. Every 8 to 18 seconds she stretches, fidgets, or glances at a bulb or a piece of furniture. Leave her alone for a minute and she gets bored and says so.

You control her with your hands while seated. Point your right index finger at a light and a ring highlights it, and Capri turns her head to look at it. Hold a pinch with your left hand to talk. Say "turn that on", "dim that", or "set to red", and she resolves "that" to the light you pointed at. Then she flicks her hand and sends beams, glyphs, and sparks to the bulb. The command goes out only when the pulse lands, and she reacts to the real result with a recorded line and a quip. Toggle the same lamp three times in a minute and she teases you about it. The view stays clear: turn your left palm toward you and a small button appears on your wrist. Poke it to open her menu. Its Commands tile lists every phrase she understands, and poking a row runs it without speaking. Say "hi Capri" and she waves and greets you herself — greetings never leave the headset.

Capri is not a wrapper around a chatbot or a smart-home app. The avatar, her awareness of where your devices and furniture are, and her personality are the product, and they all run in the browser on the headset. Home Assistant and Hermes Agent are optional plug-ins behind one interface. Without them, Capri runs in Mock Mode with three virtual bulbs and no agent, and that is what the hosted link opens by default.

The agentic part is where her space meets an agent. With Hermes Agent connected, the Ask Hermes tile, or the spoken phrase "ask hermes" opens the Quest system keyboard; your message goes to your self-hosted Hermes agent as a run, and Hermes decides for itself whether to answer directly or use tools and ask for approvals. Every message in a visit continues the same conversation, so context carries; a page refresh starts fresh. While Capri waits, three pulsing dots hover above her, and you can cancel from the tile. There is no reply timeout — a slow answer is a slow answer, not a failure — and if the connection drops, Capri re-tests it in the background and reconnects without a reload. What Hermes receives about the room is deliberately small: the light you are pointing at, and the names and on/off states of your registered lights. No coordinates, no room mesh. Hermes is asked to answer in a fixed structure — what to say, an emotion, a gesture, and at most one action — and Capri validates the reply before doing anything with it. An action runs only if its target exists in the room, and it goes through the same hacking sequence as a spoken command. Capri never claims a result she has not received, and never shows the agent's chain of thought.

Capri is a static site with no backend. Speech recognition runs on the headset with Vosk and a restricted grammar, so no audio leaves the device. Her spoken lines come from a pre-generated voice library. Credentials for Home Assistant and Hermes are stored only on the headset and sent only to the endpoints you enter.

## How to try it

Mock Mode needs no account, no smart home, and no configuration.

1. On a Quest 3 or 3S, open `https://project-capri.sanyamchhabra.in` in Quest Browser. Put the controllers down so hand tracking takes over.
2. Tap **Enable microphone** and allow it (optional: the menu works without it). Wait for **Voice model ready** on first visit (about 40 MB, cached afterwards).
3. Sit facing an open part of the room and tap **Enter AR**. Capri appears, waves, and greets you.
4. Point your right index finger at the bulb on your left. Pinch and hold with your left hand, say **"turn that on"**, and let go.
5. Turn your left palm toward your face and poke the glowing dot on your wrist. The menu opens. Poke **Commands** to see every phrase; poke a lit row to run it.

## Key features

- **Presence in your room.** A VRM avatar on the detected floor. She holds her spot when you approach, steps aside only inside a 0.5 m comfort radius, re-homes only after 3 s out of view, and every destination stays inside the detected walls.
- **Pointing selection.** A ring follows the light you point at, and Capri looks at it. A right pinch confirms a light for 8 seconds.
- **Push-to-talk voice.** Hold a left pinch; a small bubble above Capri shows she is listening, then your words. Commands: on/off (both word orders), dim, brighten, 12 colours, named lights, timers 1–60 minutes, remembered places, and moves — "come here", "go away", "sit on the table", "sit on the couch", "look at me", "point at that".
- **Situational voice lines.** Every recorded line is tagged to the situation that triggers it — greeting, idle, ignored, light acknowledgement, light success and failure, toggle tease, Hermes thinking, done and failed, timer — so a greeting is always a greeting and never a quip about lamps. 5–10 variants per situation; dynamic text (like naming the light you just toggled) is spoken as a bubble with a chirp, since Quest Browser has no speech synthesis.
- **Hacking effect.** Hand flick, beams, glyphs, sparks, and a pulse for every light command. The command is sent when the pulse lands, and the result line reflects the real outcome.
- **Wrist menu instead of floating panels.** The default view shows only Capri, the lights, and her bubbles. A button on the left wrist opens a menu with **Status, Lights, Commands, Ask Hermes, and Close**. It auto-hides after 30 s untouched.
- **Commands list.** Generated from the same phrase table as the speech grammar, so it can never drift. Lights and Capri tabs; rows without a parameter run on a poke.
- **AI Agent** Ask Hermes (tile or spoken "ask hermes") opens the Quest system keyboard. One run-based path; Hermes decides whether to answer, use tools, or request an approval. One conversation per visit; no reply timeout; automatic reconnect; a subtle thinking indicator above Capri while waiting, cancellable from the tile.
- **Live Mode** Enter your Home Assistant (and optionally Hermes) credentials on the 2D page and Capri switches to your real lights automatically. Teach her a lamp with a visible pointer — a ray from your fingertip and a ring show where the marker lands, and a pinch places it there. Each position is saved with a WebXR anchor and restored on the next visit.
- **Stable room tracking.** A boundaryless reference space with a floor-level fallback. After a tracking reset, bulbs and Capri re-place in front of you, and lights without an anchor are flagged for re-teaching.
- **Pause and resume.** The Quest system menu pauses animation, timers, effects, the microphone, and audio. Resume announces timers that ran out.

## The agentic angle

Capri connects an agent to a physical room through pointing, voice, and a body.

- **Pointing plus voice.** "that", "this", "it" resolve to the light you confirmed with a right pinch in the last 8 seconds, otherwise the light you are pointing at, latched when push-to-talk starts. With nothing pointed at, she asks you to point first instead of guessing.
- **One path to the agent, decided by the agent.** Ask Hermes sends your text as a Hermes run with the event stream read through `fetch` (the key travels in a header `EventSource` cannot send). Hermes chooses: a plain answer appears in Capri's speech bubble; a step-using run shows the current tool in the task panel; an approval request shows Approve and Deny, and one pinch approves one operation only. There are no separate "chat" and "task" modes to pick between.
- **Session continuity.** One session id per page load, held in memory, sent on every request. Conversation context carries across Ask Hermes messages; a refresh or re-entry starts clean.
- **A deliberately small context.** The agent receives a short text note: the pointed light's name, and every registered light's name with its on/off state. No coordinates, no room mesh, nothing the agent cannot use in a sentence.
- **A response contract that gates actions.** Hermes is asked for `{speech, emotion, animation, action: {type, target, params}}`; Capri parses tolerantly and validates strictly. Unknown emotions become neutral, gestures owned by other systems are refused, an action runs only if its target resolves to a real light, place, or surface, and then through the same hack sequence as a spoken command. Rejected actions are dropped with an in-character refusal. Chain-of-thought is never read, shown, or logged.
- **Patience and honesty.** No timeout on a Hermes reply; slow is not failed, and the connection state only drops on real auth, network, or CORS failures, with automatic re-testing so a recovered Hermes reconnects by itself. Capri never claims a result before it arrives; a light result comes from the backend's answer, a task's closing line from its final state, never a timer. If Hermes is absent or down, the on-device tier answers.

## How it's built

- **IWSDK, Three.js, and three-vrm.** An `immersive-ar` session with hand tracking, plane and mesh detection, hit-test, and anchors, in a boundaryless reference space with a `local-floor` fallback. The avatar is a VRM model rendered with MToon materials and animated by a procedural animator (breathing, blinking, gaze, keyframed gestures), with one optional idle clip as a base layer.
- **Pure domain plus XR shell.** Intent parsing, pointing, the persona, the task model, the response contract, the menu state, and the Commands list live in `src/domain/` with no Three.js, DOM, or IWSDK imports, and are covered by unit and property tests under Node.
- **Vosk offline speech.** A restricted grammar built from fixed phrase pieces, rebuilt in single-digit milliseconds whenever a device is added or renamed. No audio leaves the device.
- **Pre-generated Piper voice library.** A situation-tagged library synthesised at development time with Piper and the `en_US-kristin-medium` voice, loudness-normalised (EBU R128) with per-line gain in the index. Lines outside the library appear as a speech bubble with a chirp.
- **Static site, no backend.** Static files on Vercel; no Capri server, proxy, or bridge. Live Mode calls your Home Assistant and your Hermes directly, over HTTPS only. The Vercel build runs 22 smoke checks and keeps the previous deployment live if any fail.
- **Credentials on the device only.** Stored in this site's browser storage on the headset, sent only to the endpoints you enter, never logged. "Forget credentials" removes them and returns Capri to Mock Mode.

## Accessibility and comfort

- Hands only and seated. Nothing needs standing, walking, or teleporting; the app never moves your viewpoint.
- The menu opens about 0.54 m from the eyes, straight ahead and slightly below eye level, where a seated hand reaches it.
- Every voice command has a non-voice route: a tappable Commands row.
- Capri keeps her distance without backing away; glides are capped at 0.9 m/s.
- Nothing is head-locked except an opt-in developer frame-time overlay (`?perf=1`).
- The hacking effect was checked against the WCAG 2.3.1 flash rules; the beam's glitch jump was halved for extra margin.
- Text you press or must read to act is at least about 1.6° tall.
- Speech recognition is on-device and microphone use is opt-in; the app works fully without the microphone.

## Limitations

- **Restricted voice grammar.** The recogniser knows a fixed set of phrase pieces, so free speech outside them is not understood. Both "turn that off" and "turn off that" work. Results arrive about 2.5 s after you stop talking (median measured on a Quest 3 in the platform spike, 28 of 30 test commands recognised).
- **Spoken voice only for recorded lines.** Lines outside the voice library, including every Hermes reply, are a speech bubble with chirps.
- **Mock Mode has no agent.** Every bulb starts off; Hermes needs your own instance.
- **Frame time on the headset is not measured yet.** The target is 72 fps on Quest 3 and 3S; the only measurement so far is in the desktop emulator. A one-time shader compile hitch on the first hacking effect after a page load is likely.
- **Right hand only.** The right hand always points and the left wrist holds the menu button. There is no setting to swap hands.
- **Approximate light positions in Live Mode.** A restored anchor landed 95 mm from where it was saved, in one measurement after a reload.
- **Placeholder avatar.** The VRM is a sample model from the VRM Consortium, not a custom character.

## Credits and licenses

- **Avatar:** "VRM1_Constraint_Twist_Sample" by pixiv Inc. (VRM Consortium sample models), (c) 2022 pixiv Inc., VRM Public License 1.0 (https://vrm.dev/licenses/1.0/). Unmodified. Nothing here implies endorsement by pixiv.
- **Idle animation clip:** `idle_loop.vrma` from pixiv/ChatVRM, (c) 2023 pixiv Inc., MIT License. Unmodified.
- **Voice:** Piper voice `en_US-kristin-medium`, trained by Bryce Beattie on public-domain LibriVox recordings (https://huggingface.co/rhasspy/piper-voices). Piper itself (GPL-3.0-or-later) is a development tool and does not ship with the app.
- **Speech model:** `vosk-model-small-en-us-0.15` by Alpha Cephei, Apache 2.0 (https://alphacephei.com/vosk/models), used through `vosk-browser` (Apache 2.0).
- **Libraries:** IWSDK (`@iwsdk/core`), Three.js (`super-three`), `@pixiv/three-vrm`, and `@pixiv/three-vrm-animation` (MIT), each under its own license.
- **Optional backends:** Home Assistant and Nous Research Hermes Agent. Neither is bundled. Users connect their own.

Full details are in `docs/THIRD_PARTY.md` and the README section "Third-party assets".

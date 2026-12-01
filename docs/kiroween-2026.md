# Capri — Kiroween 2026 entry

**Capri** is a spatial AI companion for Meta Quest 3/3S: an embodied anime-style avatar who stands in your real room via passthrough AR, understands what you point at, controls your smart lights through Home Assistant, and delegates free-form questions and long-running jobs to a self-hosted Hermes agent — all hands-only, all seated, all in the browser with no backend.

- **Playable link:** https://project-capri.sanyamchhabra.in (opens in Mock Mode, zero setup)
- **Full project description:** `docs/description.md` (quick reference, short/long descriptions, features, limitations)
- **Two-minute demo script:** `docs/demo-path.md`

The entire application — roughly 100 source files, ~1,100 tests, a 41 MB speech model pipeline, a situation-tagged generated voice library, a Vercel deployment with a 22-check build gate — was specified, implemented, tested, and documented through Kiro. The author has no prior VR/XR experience and did not write application code; the author's contributions were product decisions, credentials, and on-headset testing. Everything else is Kiro.

---

## 1. How this project meets the technology requirement

Capri was built end-to-end inside **Kiro IDE**, and the build was structured so that Kiro did the work of a small engineering team: a spec author, a designer, an implementer, a tester, and a reviewer, coordinated by an orchestrator session. Below is exactly which Kiro capabilities were used and what they did.

### Spec-driven development (the core of the build)

The whole project ran off a formal spec in `.kiro/specs/capri-spatial-companion/`, produced by Kiro in phases before any application code existed:

1. **Clarify phase.** Kiro interviewed the author (scope, animation approach, hosting) and locked the decisions into the spec.
2. **Requirements.** `requirements.md` — 34 requirement groups with several hundred testable SHALL/WHEN acceptance criteria, a tier table (MVD / post-MVD / optional), and a visible cut-line so scope could be dropped under pressure without losing the demo.
3. **Design.** `design.md` (~1,400 lines) — module map, interfaces, a numbered assumption register (A1–A22, each with a validation plan and a fallback), a testing strategy split by what must be verified on-device vs. in the emulator, and **62 numbered correctness properties** that later became property-based tests.
4. **Tasks.** `tasks.md` — **177 tasks** in a validated dependency graph, grouped into waves, each task referencing the requirement numbers it satisfies, with non-blocking hand-off notes and hard gates.
5. **Cross-consistency review.** A separate Kiro review pass traced every requirement to design and tasks; it found and fixed 6 inconsistencies (e.g. the mandatory hosted link was scheduled too late and got moved inside the minimum demo).

A telling correction happened during spec authoring: the requirements agent initially ran without the full brief and *guessed* the on-device feasibility items. The orchestrator detected the guessed content and re-ran the phase with the authoritative brief embedded. The spec process caught its own error before any code depended on it.

Execution then went task by task: each task was dispatched with a self-contained brief (the task text, referenced requirements, integration notes from earlier tasks, explicit "do not touch other agents' files" rules for concurrent waves), and closed only after typecheck, lint, the full test suite, a production build, and later a 22-check smoke suite passed. Task status was tracked in the graph, so at any moment the run knew exactly what was ready, in progress, or blocked.

**Spec-driven vs. vibe coding.** With a restricted-grammar voice recognizer, WebXR anchors, and a 72 fps budget, "iterate until it looks right" doesn't work — you cannot A/B a Quest passthrough session from a laptop. The spec forced the risky unknowns to the front: Milestone 0 was a 2-hour on-headset feasibility spike (AR session, hand joints, planes/anchors, microphone, Vosk, speechSynthesis) whose results were pasted back into the spec as capability flags before Step 1 was allowed to start. Quest Browser turned out to have **no `speechSynthesis` at all** — a fact that would have been discovered weeks later under vibe coding, and here was a one-line spec update plus a three-tier fallback that was already designed. Later, user feedback from the headset (10 items in one round) didn't become ad-hoc patches: it became a new requirement group with its own tasks, and every superseded criterion was *marked* superseded, never deleted — so the spec stayed a truthful history of the product.

### Custom agents

The build ran on two custom agents configured in the Kiro setup:

- **`fast-task-workflow`** — spec phases and spec surgery. It ran clarify → requirements → design → tasks → review, and was re-used whenever the spec needed updating after headset feedback (three major revision groups), always re-validating format and the dependency graph after edits.
- **`spec-task-execution`** — the implementer. Every one of the ~120 dispatches went to this agent with a self-contained brief. It read the spec, implemented only its task, ran the verification commands, and reported files changed, what was verified in the emulator, and the exact headset steps for the author.

The orchestrator session stayed lightweight: it sequenced waves, tracked statuses, and relayed the user's on-device results back into task briefs. Up to **five implementer agents ran concurrently in one wave**, with explicit rules for shared files (re-read immediately before editing; append-only edits to constants files) — the same codebase, parallel agents, no merge conflicts, because the dependency graph had already been designed so same-file tasks never shared a wave.

### Agent hooks

Honestly: **no hooks were configured**. The automation that hooks usually provide — running checks on save, enforcing rules on tool calls — was covered by two other Kiro layers instead: the steering configuration made every sub-agent run `npm run typecheck`, lint, and the test suite before reporting a task done, and the Vercel build gate runs the 22-check smoke suite on every deploy, so a rule violation fails CI rather than needing a local hook. If the project continued, the obvious hook would be a pre-push run of `npm run check`; it simply never became necessary.

### Steering

Steering shaped the entire build in two layers:

1. **Orchestration steering** — the workspace steering set delegation policy ("delegate all work; the top-level session stays lightweight and conversational"). That is why a single author could run a 177-task project: the orchestrator never burned context reading source; sub-agents did, with briefs instead.
2. **The IWSDK project rules (AGENTS.md)** — the scaffold ships deep, path-scoped steering: "`iwsdk.config.json` is the project authority, not `vite.config.ts`", "import Three.js from `@iwsdk/core`, never from `three`", "never allocate in `update()`", "the editor render does not run application systems, so verify with a runtime screenshot, not the editor view", plus a table of silent-failure traps. These rules rode along on every sub-agent dispatch and repeatedly prevented real bugs (the duplicate-Three.js trap alone would have produced days of "subtle breakage").

The single most effective strategy: steering that **encoded what an observation proves**. "A flat runtime screenshot can prove the app renders, but it cannot prove immersive pose correctness" — that sentence, applied over ~120 dispatches, is why every pose/interaction claim in the docs is tied to an actual XR-session check rather than a guess.

### MCP

Two MCP surfaces were used:

- **context7** (library docs). The design phase verified current API reality against published packages instead of memory: IWSDK npm latest is 1.1.0 while the docs were written against 0.5.3; `vosk-browser` 0.0.8's typings show `KaldiRecognizer(sampleRate, grammar?)` with **no `setGrammar`** (so grammar changes must recreate the recognizer — which became a measured 4 ms operation); Home Assistant moved CORS configuration to the UI in 2026.8 while the YAML block is deprecated (both paths are documented in the README). Each of these became an assumption-register entry with a fallback, instead of a runtime surprise.
- **The IWSDK MCP/CLI bridge** (runtime verification). Because the editor render doesn't run application systems, every milestone was verified through the browser command bridge against the live app in the IWER XR emulator: runtime screenshots, ECS entity queries to confirm components actually attached, console logs (unfiltered, since a level filter hides errors), XR session status, and fixed-frame stepping to validate animation ordering. This is also how the hacking-effect draw-call budget (≤5) and particle cap (≤192) were measured rather than estimated.

Without MCP, the alternative was manual headset round-trips for every integration question — at one author-with-one-headset, that's the difference between a two-week and a two-month project.

### Property-based testing

`fast-check` (100–300 runs per property, wired into Vitest) was used for the invariants where unit tests only sample the happy path. The design's 62 numbered properties were implemented as generators covering:

- **Pointing/capture:** the reticle may *never* land at the hand — the generator always includes a global room-mesh box (and optionally boxes around hand and head), which is exactly the Quest bug the author reported; the property now encodes the fix for any room shape.
- **Personal space and room bounds:** for any head position, approach direction, and wall set, Capri never retreats beyond the 0.5 m comfort radius and no destination ever crosses a wall plane.
- **HUD/tier routing:** the menu's tile set and the tier router's decisions hold for any connection state and any loaded-clip subset.
- Plus pinch hysteresis, grammar round-trips, sentence limits, seat zones, and the command catalog staying in sync with the grammar.

**PBT caught a real bug unit tests missed:** the gesture-fallback property (any clip subset, any gesture sequence, every `play()` must resolve) shrank to a case where the router's `activeGesture` stayed set forever after a clip finished and a posture played — which would have permanently suppressed Capri's idle behaviours. No example-based test had that sequence. A timing-boundary failure in the HUD auto-hide property was also caught (a 30.0 s check landing a float hair under 30 s).

### Kiro powers, skills, and third-party tooling

The project did not need Kiro **powers**; the bundled best practices came from the IWSDK scaffold's **project skills** (`iwsdk-dev`, `iwsdk-compose-scene`, `iwsdk-build-model`, `iwsdk-native-xr-test`, `iwsdk-glasses-test`, `iwsdk-debug`...), whose procedures governed which agent owned each kind of work (a model-local defect routes back to the model skill; a placement defect stays in the scene skill) and kept hand-authored scene JSON, models, and panels from being improvised.

Third-party tooling the Kiro agents drove themselves, and would not otherwise have been wired up: a headless-Chromium + IWER harness for every integration claim; Playwright verification scripts; a Piper-based dev-time voice-library generator (`npm run voice`) with ffmpeg loudness measurement (EBU R128) writing per-line gain into the index; a Vosk model fetch/repackage tool; and the 22-check deploy gate wired into the Vercel build so the *previous* production deployment stays live if any check fails.

### IDE, CLI, Web, Crew

Only **Kiro IDE** was used for this project, so there's no honest cross-client comparison to offer. The IDE carried the full loop: steering, spec authoring and validation, ~120 sub-agent dispatches (up to 5 concurrent), task-graph tracking, and the interactive gates. CLI or Crew would plausibly have helped for scripted re-runs of the verification suites; the need never arose because the smoke suite was attached to the build itself.

---

## 2. Pre-existing code and work disclosed

Capri is a new project: all application code in `src/` (~100 files), all tests, the build tooling, the docs, and the spec itself were produced inside this repo by Kiro agents. Beyond standard frameworks and libraries, the following pre-existing material was used:

| Item | What it is | License | Role |
|---|---|---|---|
| **IWSDK scaffold** (`npm create @iwsdk@latest`, AR target) | Official starter template for the Immersive Web SDK | Scaffold's own terms | Project skeleton, dev-server/toolchain config, and the workspace steering + project skills described above. The template's demo content (robot, panels, CDN asset) was removed in the first working session and replaced. |
| **VRM avatar model** — "VRM1_Constraint_Twist_Sample" by pixiv Inc. (VRM Consortium samples) | Sample humanoid model | VRM Public License 1.0 (permits use/redistribution; no attribution required — credited anyway) | Placeholder avatar, swappable via one config path (`src/config/avatar-config.ts`). |
| **Idle animation clip** — `idle_loop.vrma` from pixiv/ChatVRM | Retargetable VRM Animation | MIT | The one optional animation clip (idle base layer). All other gestures are procedural. |
| **Vosk speech model** — `vosk-model-small-en-us-0.15` (Alpha Cephei) | Pretrained acoustic model | Apache 2.0 | On-device speech recognition via `vosk-browser`. |
| **Piper voice** — `en_US-kristin-medium` | Pretrained neural TTS voice (LibriVox, public domain) | Voice: permissive; Piper itself GPL-3.0 (dev-time tool, not shipped) | Generated the 58-line voice library at development time. The MP3s ship; the tool does not. |
| **Libraries** | `@iwsdk/core`, `super-three` (three), `@pixiv/three-vrm`, `@pixiv/three-vrm-animation`, `vosk-browser`, Vite, Vitest, fast-check, esbuild, jsdom | MIT / Apache 2.0 each | Runtime and build dependencies. |

Also disclosed: the 58 voice lines and their MP3s, and the recognition lexicon, are **generated in-repo** by dev-time scripts (from the manifest and the Vosk model), not pre-existing assets. Full license details and attribution live in `docs/THIRD_PARTY.md`.

Nothing else was borrowed: the Home Assistant client, the Hermes adapter (built only after a documented investigation of the real API from its upstream source, with the confirmed surface recorded in `docs/hermes-integration.md`), the intent grammar, the persona, the VFX, and every panel are original to this project.

---

## 3. Kiro in numbers

| Measure | Value |
|---|---|
| Requirement groups in the spec | 34 |
| Tasks in the dependency graph | 177 |
| Numbered correctness properties in the design | 62 |
| Sub-agent dispatches (spec, implementation, review, fixes) | ~120 |
| Peak concurrent implementer agents | 5 |
| Tests in the suite | ~1,100 |
| Deploy-time smoke checks | 22 (all must pass or the build fails) |
| On-device feasibility items verified before Step 1 | 5 (Milestone 0 spike) |
| Headset feedback rounds turned into new requirement groups | 3 |

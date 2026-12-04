# Implementation Plan: Capri Spatial Companion

## Overview

The plan relies on the order and the cut-line, not on time estimates, and no task asks the user to log or report times. The Milestone 0 spike follows a soft guideline of staying short (about 2 hours of working time) with no timestamp logging.

Implementation language: TypeScript (Vite, IWSDK, Three.js, `@pixiv/three-vrm`, `vosk-browser`). Tests use Vitest and fast-check. All decision logic lives in pure `src/domain/` modules. XR, audio, and UI code are thin adapters behind ports.

Build order is strict: Milestone 0 (feasibility spike), then Steps 1 to 7, then Mock Mode (Step 10a), then one Hermes task (Step 8a), then the first Vercel deploy of the Mock Mode build on the user's custom subdomain (Step 8c). That is the MVD. Everything after the MVD cut-line is Post-MVD. Retargeted clips are an OPTIONAL group at the end.

| Tier | Top-level tasks | Contents |
|---|---|---|
| Milestone 0 | 1, 2 | On-headset feasibility spike, items (a) to (e) |
| MVD | 3 to 20 | Steps 1 to 7 (tasks 3, 5, 7, 9, 11, 13, 15), Mock Mode (17), one scripted Hermes task, `vercel.json`, and first Vercel deploy with the custom subdomain (19), MVD cut-line marker (20) |
| Post-MVD | 21 to 30 | Live Hermes and Tier 2 (21), personality (23), setup and live Home Assistant and CORS docs (25), polish and smoke checks (27), submission deliverables (29). `vercel.json` and the `build:vercel` script are built in task 19.5 (MVD), the deploy and custom subdomain in 19.6 (MVD), and the smoke checks are only added to the build in 27.5 |
| OPTIONAL | 31 | Retargeted animation clips. Cut first. No core task depends on it. |
| Post-MVD fixes | 32, 33 | Demo fixes (32). Headset feedback fixes and HUD declutter (33), run after every other group |

Working rules for the developer agent (Requirements 1, 7, 29, 30):

- Finish and verify each step before starting the next. Make small commits.
- Each hand-off note task is short and non-blocking. It tells the user what to test, what they should see, and how to open the build on the Quest (HTTPS dev URL, LAN IP, `adb reverse`, or the hosted custom-subdomain URL). The agent writes it and continues to the next task without waiting for a reply (Requirements 7.6, 7.12).
- The agent waits only in three cases: a Milestone 0 failure (state it plainly, give the cheapest workaround, wait for confirmation, Requirement 1.7), the Hermes investigate-then-ask gate (Gate H, task 21.2), and a specific missing input (voice engine, custom subdomain and Vercel domain verification, Home Assistant details, Hermes details).
- If anything fails on the headset outside Milestone 0, state it plainly to the user at once and propose the cheapest workaround, then continue with unaffected work (Requirement 29.8).
- Never ask the user to log timestamps, report elapsed time, or give headset time (Requirement 7.13).
- Ask the user for one input at a time (Requirement 29.10).
- Never run long-lived commands such as `npm run dev` in the foreground. Start the dev server as a background process or ask the user to run it.
- Never write a Hermes endpoint, credential, header, field name, or example call before Gate H (task 21.2) has produced them from the user.
- Milestone 0 findings that bind later tasks (see `docs/spike-report.md`): `speechSynthesis` is missing on Quest Browser, so dynamic text is a bubble plus chirp; the microphone permission and the Vosk model are handled on the 2D page before Enter AR and never inside the AR session; restored anchors are approximate (about 10 cm); and the code never relies on the hand `gamepad`.

## Tasks

- [x] 1. Milestone 0: on-headset feasibility spike
  - [x] 1.1 Write the project plan and confirm IWSDK APIs
    - Create `docs/project-plan.md` with the tier table above, the step order and cut-line from the design cut-line table (no time estimates or budgets), and the proposed project structure
    - Read the IWSDK docs and typings for hand tracking, passthrough, planes, meshes, anchors, depth, and audio, and list which APIs are confirmed available
    - Record the working rules in the plan: strict order with the Mock Mode exception, finish and verify each step on the target, cut order (OPTIONAL, then Post-MVD, never MVD), a short non-blocking hand-off note per step (HTTPS dev URL, hosted custom-subdomain URL, tunnel, or `adb reverse`), the three waiting rules (Milestone 0 failure confirmation, Gate H, a specific missing input), vertical slice over breadth, small commits, secrets only on the device through the Setup_Page, immediate failure reporting with the cheapest workaround, and brief explanations of non-obvious steps
    - Present the structure and the cut-line order to the user before scaffolding, then continue unless the user replies with changes
    - Note in the plan that the spike follows a soft guideline of staying short (about 2 hours of working time), with no timestamp logging
    - _Requirements: 1.2, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 7.12, 7.13, 29.6, 29.8, 29.9_

  - [x] 1.2 Scaffold the repository and run pre-flight desk checks
    - Run `npm create @iwsdk@latest` (Node 20.19+, 22.12+, or 24+) and record the exact `@iwsdk/core` version
    - Run `npm ls three` and `vite build` with `@pixiv/three-vrm` imported. Add `resolve.dedupe: ['three']` only if two copies appear
    - Run `vite build` and `vite preview` with `base: '/'` and confirm every asset URL resolves from the root, as it will on the custom subdomain
    - Set `dev.emulator.environment` to `home_office` in IWER and confirm planes appear
    - Import `vosk-browser@0.0.8`, build, and write `tools/fetch-vosk-model.ts` to fetch and repackage `vosk-model-small-en-us-0.15` (including `conf/model.conf`) into git-ignored `public/vosk/`
    - Record each result against assumptions A1, A2, A8, A14, A18 in `docs/spike-report.md` (pre-flight section)
    - _Requirements: 7.10, 9.2, 30.2_

  - [x] 1.3 Build the spike harness
    - Add `spike.html` as a second Vite input and `src/spike/spike-main.ts` that calls `World.create` with the product's XR options (`ImmersiveAR`, `offer: 'none'`, `handTracking`, `anchors`, `hitTest`, `planeDetection`, `meshDetection`)
    - Implement `SpikeItem`, `SpikeResult`, and `Verdict` types, and a `SpikeRunner` with one UIKit row per item (pending, running, needs-user, works, fails) and a pinch-operated `Next` button
    - Implement `src/spike/workarounds.ts` with the pre-written cheapest workaround for every failure, taken from the design failure-workaround table
    - Implement pure `src/spike/report.ts` `buildReport(results)` producing exactly one verdict line per item (a) to (e) and six separate capability rows under item (b)
    - Show the report in a `<textarea>` with a Copy button on the 2D page when the session ends
    - Show each item's exact headset steps in-scene
    - _Requirements: 1.3, 1.4, 1.9, 2.4, 3.8, 4.4, 5.4, 6.4_

  - [ ]* 1.4 Write property test for the spike report
    - **Property 1: Spike report completeness**
    - **Validates: Requirements 1.4, 2.4, 3.8, 4.4, 5.4, 6.4**

  - [x] 1.5 Spike item (a): immersive AR session, passthrough, and hand joints
    - Implement `src/spike/items/a.ts`: start `immersive-ar` with `handTracking`, draw 25 joint spheres per hand from `frame.getJointPose`, and list input sources (`hand` present, `gamepad` absent)
    - Tell the user the exact headset steps: open `https://<LAN-IP>:<port>/spike.html` in Quest Browser, accept the certificate warning, tap Enter AR, put controllers down, hold both hands up, and confirm joints follow the fingers
    - Report plainly whether item (a) works. If it does not work, state the failure and the cheapest workaround (IWSDK ray and grip spaces for a coarse pointing ray), then STOP and WAIT for the user's confirmation before continuing. Spend no further time on this item
    - _Requirements: 1.3, 1.5, 1.6, 1.7, 1.8, 1.9, 2.1, 2.2, 2.3, 2.4_

  - [x] 1.6 Spike item (b): planes, semantic labels, mesh, anchors, hit-test, depth
    - Implement `src/spike/items/b.ts`: subscribe to `XRPlane` and `XRMesh`, read `semanticLabel`, run `EnvironmentRaycastTarget` on dominant pinch, create an `XRAnchor` at the hit and hold it for 300 frames
    - Place a stand-in avatar (capsule with head sphere) using `domain/placement.ts` draft logic on the floor and at a table
    - Run the restart check: save the persistent anchor handle if `requestPersistentHandle` exists, reload, and try `restorePersistentAnchor`
    - Run the optional depth-occlusion bonus probe
    - Tell the user the exact steps: scan the room by looking around, pinch on the floor, then on a table, then reload the page and repeat the anchor check
    - Report six separate rows (planes, semantic labels, mesh, anchors, hit-test, depth occlusion) plainly. On any failure state it, propose the cheapest workaround (semantic labels: manual surface tagging; mesh: planes only; anchors: `localStorage` plus Re-teach lights; hit-test: ray against plane quads), then STOP and WAIT for the user's confirmation
    - _Requirements: 1.5, 1.6, 1.7, 1.8, 1.9, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

  - [x] 1.7 Spike item (c): microphone capture during an immersive session
    - Implement `src/spike/items/c.ts`: on pinch call `getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } })`, drive a live level bar from an `AnalyserNode`, and show the mapped failure reason in-scene
    - Tell the user the exact steps: pinch the mic row, allow the permission prompt, speak, and watch the bar move
    - Report plainly whether item (c) works. On failure state the reason and propose the cheapest workaround (request mic permission on the Setup_Page before Enter AR, else Quick_Actions and Hand_Keyboard only), then STOP and WAIT for the user's confirmation
    - _Requirements: 1.5, 1.6, 1.7, 1.8, 1.9, 4.1, 4.2, 4.3, 4.4_

  - [x] 1.8 Spike item (d): vosk-browser with a restricted grammar
    - Implement `src/spike/items/d.ts`: load the model from the same origin and time it, create a recognizer with `["turn on","turn off","come here","[unk]"]`, and prompt each phrase 10 times counting correct results
    - Run the composition probe (fragment grammar `["turn off","that","[unk]"]`, say "turn off that") and the recreate-latency probe (`remove()` plus new recognizer, in ms)
    - Tell the user the exact steps: pinch Start, say each prompted phrase clearly when the row highlights, and repeat until the counter reaches 10 per phrase
    - Report load time in seconds, per-phrase accuracy, composition result, recreate latency, and whether item (d) works. On failure state the cause and propose the cheapest workaround (Quick_Actions and Hand_Keyboard become primary, shrink the grammar), then STOP and WAIT for the user's confirmation
    - _Requirements: 1.5, 1.6, 1.7, 1.8, 1.9, 5.1, 5.2, 5.3, 5.4, 5.5_

  - [x] 1.9 Spike item (e): speechSynthesis availability and voice quality
    - Implement `src/spike/items/e.ts`: check `'speechSynthesis' in window`, wait for `voiceschanged`, list voices, speak one test sentence per English voice, and show Usable and Not usable buttons
    - Tell the user the exact steps: pinch Play for each voice and rate it for a playful hacker-girl character
    - Report plainly whether item (e) works and which voice is usable, if any. If none, state that tier 3 (bubble and chirp) will be used for dynamic text and WAIT for the user's confirmation
    - _Requirements: 1.5, 1.6, 1.7, 1.8, 1.9, 6.1, 6.2, 6.3, 6.4, 6.5_

  - [x] 1.10 Compile the Spike_Report and record capability flags
    - Paste the harness output into `docs/spike-report.md`: one verdict per item (a) to (e), six capability rows under (b), measured numbers, and the user-confirmed workarounds
    - Create `src/config/feature-flags.ts` from the report: `anchorsWork`, `semanticLabelsWork`, `meshWork`, `hitTestWork`, `micInSession`, `voskWorks`, `grammarStrategy` (`'fragments'` or `'utterances'`), `pointPoseGate`, `ttsUsable`, `ttsVoiceURI`
    - Tell the user the plan for any failed item
    - _Requirements: 1.1, 1.4, 11.6, 12.5, 12.6, 16.9, 16.10_

- [ ] 2. Hand-off note: Milestone 0 results
  - **What to test:** each spike item (a) to (e) once on the headset, if not already done
  - **What you should see:** five rows with a clear works or does not work verdict, the six capability rows under (b), and a copyable report. Any failed row shows its cheapest workaround
  - **Open on Quest:** run `npm run dev`, then in Quest Browser open `https://<LAN-IP>:<port>/spike.html` (accept the certificate warning), or run `adb reverse tcp:<port> tcp:<port>` and open `https://localhost:<port>/spike.html`
  - If every item works, continue to Step 1 without waiting. If any item failed, the failure, its cheapest workaround, and the wait for the user's confirmation already happened in that item's task (Requirement 1.7), so continue once the user has confirmed each workaround
  - _Requirements: 1.7, 7.6, 7.12_

- [x] 3. Step 1 [MVD]: scaffold and passthrough
  - [x] 3.1 Configure Vite and the HTTPS dev server
    - Update `vite.config.ts`: `iwsdkDev()`, `base: '/'` for build and dev (the app is served from the root of the custom subdomain), two inputs (`index.html`, `spike.html`), HTTPS dev certificate
    - Add `src/config/asset-url.ts` (`assetUrl(path)` using `import.meta.env.BASE_URL`) so no asset URL or origin is hard-coded
    - Add `.env.example` with dev-only placeholders read only under `import.meta.env.DEV`
    - Set `features.physics: false` in `iwsdk.config.json` and configure the dev emulator
    - _Requirements: 9.6, 9.7, 24.12, 29.1, 30.1, 30.2, 30.8_

  - [x] 3.2 Set up test tooling and the domain purity rule
    - Configure Vitest, fast-check (`numRuns: 100` default), and a `tests/` layout (`unit`, `property`, `component`, `arbitraries`, `fixtures`)
    - Add an ESLint `no-restricted-imports` rule so `src/domain/**` cannot import `three`, `@iwsdk/*`, `vosk-browser`, `window`, or `document`
    - Add `npm run typecheck` and `npm test` (run once, not watch)
    - _Requirements: 9.1, 17.1_

  - [x] 3.3 Build the composition root and frame loop
    - Create `src/main.ts` calling `World.create` with `sessionMode: ImmersiveAR`, `offer: 'none'`, `handTracking: { required: true }`, `anchors`, `hitTest`, `planeDetection`, `meshDetection`, and `features: { spatialUI, sceneUnderstanding, environmentRaycast, physics: false, locomotion: false, grabbing: false }`
    - Create `src/app/` with `events.ts` (typed `AppEvents` bus), `clock.ts`, `rng.ts` (seeded PRNG), `frame-context.ts` (reused buffers), `safe-run.ts`, `logger.ts`, and `capri-system.ts` (single IWSDK system calling `app.tick` with the fixed stage order)
    - Create `src/config/constants.ts`
    - Update `index.html` with a minimal page and an Enter AR button whose click handler calls `world.launchXR()`. Show the failure reason on the page if the session request fails
    - Add the Mic_Setup_Step to the entry page (`src/ui/setup-page/mic-step.ts`): an "Enable microphone" button that calls `getUserMedia({ audio: true })` on the 2D page, stops every track of the returned stream at once, records `granted` or `denied` (in memory and `sessionStorage` key `capri.v1.mic`), and shows that state on the page. The Enter AR click handler and every in-session module never call `getUserMedia` while an AR session is active
    - Keep Enter AR enabled whether or not the microphone was granted. When it was not granted, show a hint beside the button: voice commands need the microphone, and Quick_Actions and Hand_Keyboard are the fallback. This is the same entry page that Mock Mode uses, so the Mock Mode zero-configuration page offers the step and never blocks Enter AR on it
    - Leave a mount point on the page for the voice model progress bar (the Model_Preload is implemented in task 13.21)
    - _Requirements: 9.1, 9.2, 9.3, 9.8, 15.15, 15.16, 15.17, 15.19, 23.11, 29.1_

  - [ ]* 3.4 Write the architecture test
    - Create `tests/unit/arch.test.ts` asserting that no file under `src/domain/` imports `three`, `@iwsdk/*`, `vosk-browser`, or uses `window` or `document`
    - _Requirements: 17.1_

  - [x] 3.5 Implement hand source and hand skeleton rendering
    - Create `src/xr/hands.ts` with a `HandSource` returning per-frame joint positions (wrist, index metacarpal, index proximal, index tip, middle, ring, pinky, and thumb tips) and `tracked`, using `frame.getJointPose` or `fillPoses` with reused buffers
    - Render a visible hand skeleton for each tracked hand using IWSDK hand visuals or small joint meshes
    - Add a guard so no code path reads controller-only inputs, and no code path reads `inputSource.gamepad` (on Quest, hand input sources do expose a `gamepad` with mode `tracked-pointer`, and the code must simply not rely on it)
    - Read the index tip from `xrOrigin.indexTipSpaces` when present (the spike measured it identical to the `index-finger-tip` joint) and from the joint pose otherwise
    - Add a small hand-operated test panel (poke and ray pinch) to the Step 1 build and check on the headset that panel and multipointer interaction by hand works (assumption A6). If the IWSDK multipointer does not activate for hands, use the own-pinch fallback from `domain/pointing/pinch.ts`
    - The Spike (a) workaround is not needed because item (a) works
    - _Requirements: 8.1, 8.2, 8.3, 9.4, 9.5, 9.11, 9.12_

  - [x] 3.6 Implement the hand-tracking-lost monitor and message panel
    - Create pure `src/domain/hand-lost.ts` state machine: starts counting when no hand is tracked, shows after 1.0 s, hides within 0.5 s after tracking resumes
    - Create a "bring your hands into view" panel and a stub `ui/status-chips.ts`, and wire both into `app.tick`
    - _Requirements: 9.9, 9.10_

  - [ ]* 3.7 Write property test for hand-lost timing
    - **Property 11: Hand-lost message timing**
    - **Validates: Requirements 9.9, 9.10**

- [ ] 4. Hand-off note: Step 1
  - **What to test:** enter AR and move both hands
  - **What you should see:** your real room in passthrough, a hand skeleton following each hand, a "bring your hands into view" message that appears after about 1 second with hands out of view and disappears when they return, and a test panel that you can poke or pinch with your hands. Tap "Enable microphone" on the page before Enter AR and allow it. The app never asks for the microphone inside AR
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/` in Quest Browser (accept the certificate warning) and tap Enter AR, or run `adb reverse tcp:<port> tcp:<port>` and open `https://localhost:<port>/`
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 5. Step 2 [MVD]: avatar presence
  - [x] 5.1 Add the placeholder VRM, license note, and avatar config
    - Source a free, permissively licensed VRM (CC0 or a VRoid sample under its terms) and place it at `public/models/capri.vrm`. If none can be fetched, tell the user and ask for one, one item at a time
    - Create `docs/THIRD_PARTY.md` recording model name, author, source URL, and license
    - Create `src/config/avatar-config.ts` with the single `AVATAR_VRM_URL = assetUrl('models/capri.vrm')` and `AVATAR_TARGET_HEIGHT_M = 0.6`
    - _Requirements: 10.2, 10.3, 10.4, 10.5, 10.6_

  - [x] 5.2 Implement pure geometry, look clamp, and blink scheduler
    - Create `src/domain/geometry.ts` with vector helpers, ray-sphere intersection, and `clampLook` (yaw ±70°, pitch ±40°, identity inside limits)
    - Create the blink scheduler (interval drawn from [2 s, 6 s] with the injected `Rng`)
    - _Requirements: 10.8, 10.9, 10.12_

  - [x] 5.3 Implement spawn and idle placement
    - Create `src/domain/placement.ts` with `idleHome(head, floor?)` (1.25 m ahead, rotated 25° to the user's side, on the floor when a floor Surface exists, else `head.y − 0.7`) and `constrainIdlePosition(head, pos)` projecting onto the annulus [1.0 m, 1.5 m]
    - _Requirements: 10.1, 10.11_

  - [ ]* 5.4 Write property test for spawn placement
    - **Property 3: Spawn placement follows the floor**
    - **Validates: Requirements 3.6, 10.1**

  - [ ]* 5.5 Write property test for the idle distance constraint
    - **Property 4: Idle distance constraint**
    - **Validates: Requirements 10.11**

  - [ ]* 5.6 Write property test for look clamping
    - **Property 5: Look direction is clamped**
    - **Validates: Requirements 10.9, 10.12**

  - [ ]* 5.7 Write property test for blink intervals
    - **Property 6: Blink intervals**
    - **Validates: Requirements 10.8**

  - [x] 5.8 Implement the avatar loader
    - Create `src/avatar/avatar-loader.ts`: `GLTFLoader` with `VRMLoaderPlugin`, then `VRMUtils.removeUnnecessaryVertices`, `removeUnnecessaryJoints`, `combineSkeletons`, `combineMorphs`, `rotateVRM0` for VRM 0.x, `frustumCulled = false`
    - Measure `AvatarMetrics` and apply a uniform scale to `AVATAR_TARGET_HEIGHT_M`
    - Return `Err(AvatarLoadError)` on failure
    - _Requirements: 10.2, 10.3, 10.13_

  - [x] 5.9 Implement the procedural animator core
    - Define the `Animator` port, `GestureId`, `Emotion`, and `GestureDef` types, and a reused `PoseBuffer` (`src/avatar/pose-buffer.ts`)
    - Create `src/avatar/procedural-animator.ts` with layers: rest pose, breathing (about 0.01 rad, 4 s), blink, look (torso-frame clamp, 60% head and 40% neck, critically damped), emotion smoothing, mouth `aa` setter, and a keyframed gesture layer
    - Add `gestures/wave.ts` and play it when the avatar first appears. Call `vrm.update(dt)` after bone writes
    - _Requirements: 10.7, 10.8, 10.9, 10.10, 10.12, 29.2, 29.3_

  - [x] 5.10 Add the developer frame-time overlay
    - Create `src/ui/perf-overlay.ts` shown only with `?perf=1`, displaying a rolling frame-time average and worst frame, and call `perfOverlay.sample(dt)` as the last tick stage
    - _Requirements: 29.4, 29.5_

  - [x] 5.11 Wire the avatar into the app
    - Spawn the avatar when the session starts using `idleHome`, apply `constrainIdlePosition` each frame, follow gently when the user turns more than 60° away for more than 3 s, and look at the user's head
    - On load failure show a minimal speech bubble naming the failure and keep the session running
    - Add `depthOcclusion: false` to `src/config/feature-flags.ts`. When it is true, request `depthSensing` and enable depth occlusion on the Avatar materials (bonus feature: depth occlusion works on Quest, and it never gates any other feature). Leave it off until the frame time is measured with it on
    - _Requirements: 10.1, 10.9, 10.10, 10.11, 10.13, 29.11_

- [ ] 6. Hand-off note: Step 2
  - **What to test:** enter AR, look at Capri, move your head side to side, and wait several seconds
  - **What you should see:** Capri in your room (on the floor if a floor was detected, otherwise floating), a wave when she appears, steady breathing, blinks every 2 to 6 seconds, and her head and eyes following you without twisting past a natural range. With `?perf=1` the frame-time overlay shows a value near 13.9 ms or lower
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/?perf=1` in Quest Browser and tap Enter AR, or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/?perf=1`
  - The `?perf=1` overlay shows frame time against the 13.9 ms budget (assumption A16). The user does not need to read out or report any number. If the overlay looks over budget, the user may mention it and the developer applies the performance levers in design order
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 7. Step 3 [MVD]: spatial interaction
  - [x] 7.1 Implement surface mapping and navigation targets
    - Create `src/domain/surfaces.ts`: total `mapLabel(raw)` (`floor`, `ceiling`, `wall`, `table`, `desk`, and `couch` map to themselves, and everything else maps to `other`, including the Quest labels `wall art`, `door`, and `shelf`; `desk` and `table` both table-class), `moveTarget`, `perchTarget`, and `sitTarget` (table, desk, or couch only)
    - Narrow `SurfaceLabel` to `floor | ceiling | wall | table | desk | couch | other` and keep the raw label in `Surface.rawLabel`
    - _Requirements: 3.1, 11.1, 11.2, 11.3, 11.9_

  - [x] 7.2 Add the destination visibility policy
    - Extend `src/domain/placement.ts` with `visibilityPolicy` (destination within 3.0 m horizontally of the head and between floor and `head.y + 1.0`, otherwise clamped and Capri points at the real target)
    - _Requirements: 8.5, 11.8_

  - [ ]* 7.3 Write property test for label mapping
    - **Property 2: Surface label mapping is total**
    - Include `wall art`, `door`, and `shelf` as examples mapping to `other`, and the `pickTable` selection rule (nearest within seated range, largest area as the tiebreak)
    - **Validates: Requirements 3.1, 11.2, 11.9, 11.10**

  - [ ]* 7.4 Write property test for navigation targets
    - **Property 8: Navigation targets lie on the named surface**
    - **Validates: Requirements 3.7, 11.1, 11.2, 11.3**

  - [ ]* 7.5 Write property test for missing surfaces
    - **Property 9: Missing surface leaves the avatar in place**
    - **Validates: Requirements 11.7**

  - [ ]* 7.6 Write property test for destination visibility
    - **Property 10: Destinations are comfortably visible**
    - **Validates: Requirements 8.5, 11.8**

  - [x] 7.7 Implement the surface store
    - Create `src/xr/scene-surfaces.ts` filling `Surface[]` from `XRPlane` and `XRMesh` entities (reading `semanticLabel` through `_plane` and `_mesh`), and subscribe in `CapriSystem.init`
    - Add pure `pickTable(surfaces, head)` to `src/domain/surfaces.ts`: Quest can report several table-labelled planes (six at peak in the spike), so keep table-class surfaces within comfortable seated range of the head (horizontal distance at most 1.5 m, top between `head.y − 0.9` and `head.y − 0.1`), choose the nearest to the head, and break a tie (within 0.10 m) by the largest area. Use it for `sit_on` and `perch` on a table, and fall back to the nearest table-class surface of any distance when none is in range
    - Use the Y of the floor-labelled plane as the Avatar's standing height (the spike measured floor label −0.034 m and floor hit −0.012 m, so the label plane is the single source). With no floor plane the Avatar floats at `head.y − 0.7`
    - Semantic labels and meshes both work on Quest, so the manual tagging and planes-only workarounds are not needed
    - _Requirements: 3.1, 3.2, 11.6, 11.10, 11.11_

  - [x] 7.8 Implement abilities, locomotion, and the avatar state machine
    - Create `src/domain/actions/abilities.ts` with `SUPPORTED_ACTION_TYPES` (move_to, sit_on, perch, look_at, point_at, remember_place, set_timer, and the four light actions)
    - Create `src/avatar/locomotion.ts` (smooth-damped glide, 0.9 m/s, bob and lean) and the Idle, Moving, Perched, Sitting, Acting, Away state machine
    - When the requested Surface is missing, keep the position and emit a `surface_missing` situation through a `PersonaPort` (plain bubble text until the Persona exists in Step 6)
    - _Requirements: 11.1, 11.2, 11.3, 11.7, 11.8, 17.4_

  - [x] 7.9 Implement point, sit, and perch gestures
    - Create `gestures/point.ts` with the pure `aimArm(shoulderPos, target)` solver (joint limits, index finger extended), `gestures/sit.ts`, `gestures/perch.ts`, and a `look_at` target API on the animator
    - Expose `handEmitterWorld()` (fingertip world position) for the VFX in Step 7
    - _Requirements: 11.2, 11.3, 11.4, 11.5_

  - [x] 7.10 Add developer test controls and wire spatial abilities
    - Add a `?dev=1` hand-operated panel with Come here, Sit on table, Perch on table, Look at me, Point at floor, and Go away, calling the abilities through the animator and locomotion
    - Wire `SurfaceStore` into `app.tick` and the ability dispatcher
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.7, 11.8_

- [ ] 8. Hand-off note: Step 3
  - **What to test:** with the dev panel, press Sit on table, Perch on table, Point at floor, Look at me, and Come here. Try Sit on table in a room section with no table
  - **What you should see:** Capri glides to the table and sits or perches on its edge, points an arm and index finger at the target, and stays put with a short in-character line if the surface is missing. She always stays within view without you walking
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/?dev=1` in Quest Browser, or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/?dev=1`. Scan the room first by looking at the floor and table for a few seconds
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 9. Step 4 [MVD]: device registration
  - [x] 9.1 Define backend interfaces and the mock home reducer
    - Create `src/backends/types.ts` with `ConnectionState`, `BackendError`, `BackendErrorKind`, `Result<T>`, `LightEntity`, `LightState`, `DeviceCommand`, and `SmartHomeBackend`
    - Create `src/backends/mock/mock-home.ts`: in-memory reducer over `mock.bulb_1` to `mock.bulb_3` (`on`, `off`, `brightnessPct`, `rgb`), `listLights`, `applyCommand` with short simulated latency, `state$`, and no network calls. Rendering and registration come in Step 10a
    - _Requirements: 23.3, 23.4, 23.6, 23.8, 25.2_

  - [x] 9.2 Implement the device registry and naming
    - Create `src/domain/devices/registry.ts` (`add`, `rename`, `remove`, `all`, `byId`, `candidatesByName` matching full name and head-noun aliases, emitting `registry:changed`)
    - Create `src/domain/devices/naming.ts` (friendly name to speakable name, digits spelled out) and `src/domain/speech-lang/lexicon.ts` stub, flagging out-of-lexicon words and offering nickname choices
    - Create `tools/build-lexicon.ts` producing the lexicon from the model `words.txt`
    - _Requirements: 12.4, 12.8, 14.5_

  - [x] 9.3 Implement device persistence
    - Create `src/persistence/local-store.ts`, `device-store.ts` (`LocalStorageDeviceStore` under `capri.v1.devices`), and `anchor-store.ts` (`AnchorDeviceStore` using `XRAnchor` and `requestPersistentHandle` or `restorePersistentAnchor`) with a single factory keyed on `featureFlags.anchorsWork`
    - Tolerate missing or corrupt data by returning defaults
    - Treat restored anchor positions as approximate: the spike measured 95 mm between the saved and the restored position, so a restored marker may be off by roughly 10 cm. The pointing hit radius minimum of 0.15 m still selects it. Keep the "Re-teach lights" action visible whenever any marker exists, and write no label, Persona line, or log that claims a restored position is exact
    - _Requirements: 12.5, 12.6, 12.10, 12.11, 12.12_

  - [ ]* 9.4 Write property test for device persistence
    - **Property 12: Device persistence round trip**
    - **Validates: Requirements 12.4, 12.5, 12.6**

  - [x] 9.5 Implement point capture
    - Create pure `capturePoint(ray, surfaces, hitTest?)` in `src/domain/pointing/capture.ts` (nearest plane quad or mesh box intersection, else the environment-raycast hit, else 2.0 m along the ray)
    - Create `src/xr/hit-capture.ts` using `EnvironmentRaycastTarget`, plus a Nearer and Farther adjuster for the fallback
    - _Requirements: 12.2_

  - [ ]* 9.6 Write property test for point capture
    - **Property 13: Point capture lies on the ray**
    - **Validates: Requirements 12.2**

  - [x] 9.7 Build the device marker, device list, and teach flow
    - Create `src/ui/device-marker.ts` (hex ring, additive `MeshBasicMaterial`, invisible hit sphere, highlight ring and name label)
    - Create `src/ui/panels/device-list` (UIKitML under `public/ui`) listing `SmartHomeBackend.listLights()`, and the teach flow state machine `Idle → AwaitPoint → Captured → PickEntity → Stored`, operated by dominant-hand pinch
    - Add "Teach me your lights" and "Re-teach lights" actions
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.7_

  - [x] 9.8 Wire registration into the app
    - Load the registry at start, render markers for each device, persist on change, and emit `registry:changed`
    - _Requirements: 12.4, 12.5, 12.6, 12.7, 12.8_

  - [ ]* 9.9 Write unit tests for the teach flow
    - Test each state transition, the Nearer and Farther fallback, and rename and remove behaviour
    - _Requirements: 12.1, 12.2, 12.3, 12.4_

- [ ] 10. Hand-off note: Step 4
  - **What to test:** open "Teach me your lights", point at a real lamp and pinch with your dominant hand, then pick an entry from the floating list. Reload the page and re-enter AR
  - **What you should see:** a hex marker at the lamp position, a list of three test lights to choose from (live Home Assistant lists come in Step 10b), and the marker still there after reload if anchors work, usually within about 10 cm of the lamp (restored anchors are approximate, and "Re-teach lights" stays available), or after "Re-teach lights" if they do not
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/` in Quest Browser, or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/`
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 11. Step 5 [MVD]: pointing selection
  - [x] 11.1 Implement the pinch detector
    - Create `src/domain/pointing/pinch.ts`: thumb-tip to index-tip distance with hysteresis (on below 0.020 m, off above 0.035 m), per-hand `pinchStart` and `pinchEnd` edge events
    - _Requirements: 13.7, 15.6_

  - [x] 11.2 Implement the ray and selector
    - Create `src/domain/pointing/ray.ts` (origin at the index tip from `xrOrigin.indexTipSpaces`, which matches the `index-finger-tip` joint, direction tip minus proximal, exponential smoothing alpha 0.35, optional point-pose gate from `featureFlags.pointPoseGate`). The spike has no data on the gate, so decide whether it stays on during this task on the headset
    - Create `src/domain/pointing/selector.ts`: effective radius `max(0.15, 0.06 × d)`, candidates within (0, 6 m], gaze-angle tiebreak, 1.0 s clear delay, 250 ms pointed history confirming the value from 200 ms before pinch onset, `selected` expiring after 8 s, and `confirm_pointed` for voice
    - _Requirements: 13.1, 13.2, 13.3, 13.6, 13.7, 13.8, 13.9_

  - [ ]* 11.3 Write property test for pinch hysteresis
    - **Property 21: Pinch detector hysteresis**
    - **Validates: Requirements 13.7, 15.6**

  - [ ]* 11.4 Write property test for pointing geometry
    - **Property 19: Pointing selection geometry**
    - **Validates: Requirements 13.1, 13.2, 13.3, 13.6**

  - [ ]* 11.5 Write property test for pointer persistence and confirmation
    - **Property 20: Pointer persistence and confirmation**
    - **Validates: Requirements 13.7, 13.9**

  - [x] 11.6 Implement head gaze and the fake hand source
    - Create `src/xr/head.ts` with the `GazeProvider` port returning the head forward ray
    - Extend `HandSource` to expose the dominant hand (setting `dominantHand`, default right) and create dev-only `src/xr/fake-hands.ts` (`?fakehands`) feeding scripted joint poses to the same pointing code
    - _Requirements: 13.1, 13.6_

  - [x] 11.7 Wire pointing into the app
    - Run `pointing.update(frameCtx)` in `app.tick`, highlight the Pointed_Device marker, orient the avatar's gaze toward it, confirm on dominant pinch, and emit `pointed:changed` and `selected:changed`
    - _Requirements: 13.4, 13.5, 13.7, 13.9_

- [ ] 12. Hand-off note: Step 5
  - **What to test:** point your dominant index finger at a registered marker (other fingers curled), move off it, point at two close markers, and pinch
  - **What you should see:** the marker highlights with a ring, Capri looks at it, the highlight stays about 1 second after you point away, and a pinch confirms the target you were pointing at before the pinch
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/` in Quest Browser, or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/`. Values that may need tuning on the headset (ray smoothing, point-pose gate, hit radius) live in `config/constants.ts`, and the user can mention any that feel off
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 13. Step 6 [MVD]: voice command loop
  - [x] 13.1 Ask the user for the voice engine decision
    - Ask the user, as one question, which engine the dev-time Voice_Script should use: macOS `say` plus `ffmpeg` (recommended default for the MVD), Piper, or a cloud service (key in dev `.env` only). Wait for the answer before 13.19
    - _Requirements: 16.6, 29.10_

  - [x] 13.2 Implement the speech language core
    - Create `src/domain/speech-lang/phrases.ts` (one declarative table shared by grammar and parser), `grammar-builder.ts` (`buildGrammar(input, strategy)` with fragments or utterances, always including `"[unk]"`, deduplicated, lexicon-filtered), `intent-parser.ts` (normalise, longest-match templates, `Intent` union), and `resolver.ts` (`resolve(intent, ctx)` returning resolved, `clarify` with `no_pointed` or `ambiguous`, `repeat`, or `unsupported`)
    - Map `dim` to 30 percent, `brighten` to 100 percent, and colour names to a fixed RGB table
    - Add a single `processText(text, ctx)` used by speech, Hand_Keyboard, and Quick_Actions
    - Use the `fragments` grammar strategy (`featureFlags.grammarStrategy`, confirmed by the spike). Grammar rebuilds are cheap on the Quest (median 4 ms, max 157 ms)
    - Add a low-confidence rule to the parser: multi-word hypotheses for short or single-word commands are possible (the spike heard "come here" and "turn off" as "turn on turn off"), so a result with contradictory or repeated command verbs, or a short command replaced by unrelated command fragments, returns `{ type: 'repeat' }` and never a device action
    - _Requirements: 14.2, 14.3, 14.4, 14.5, 15.2, 15.3, 15.12, 15.13, 15.14, 15.23, 15.24, 17.2, 22.6, 22.10_

  - [ ]* 13.3 Write property test for grammar completeness
    - **Property 14: Grammar completeness**
    - **Validates: Requirements 12.8, 15.2, 15.3**

  - [ ]* 13.4 Write property test for intent parsing
    - **Property 16: Intent parsing round trip and determinism**
    - **Validates: Requirements 14.2, 17.2**

  - [ ]* 13.5 Write property test for intent resolution
    - **Property 17: Intent resolution outcomes**
    - Include low-confidence multi-word hypotheses such as "turn on turn off" yielding `repeat`
    - **Validates: Requirements 13.8, 14.3, 14.4, 14.5, 15.14, 15.24, 22.6, 22.10**

  - [ ]* 13.6 Write property test for keyboard and speech equivalence
    - **Property 18: Keyboard and speech paths are equivalent**
    - **Validates: Requirements 15.12**

  - [x] 13.7 Implement the Persona and Banter engine
    - Create `src/domain/persona/call-state.ts`, `truncate.ts` (`limitSentences(text, 2)`), `templates.ts` (3 to 6 variants per context, slotted), `action-memory.ts` (ring buffer of 20 actions, `toggleRepeat`), `banter.ts`, and `persona.ts` producing `Utterance` values from situations and `CallState`
    - Enforce claims: `ack` only while pending, `done` only after success, `fail` lines carrying the sanitised backend message
    - _Requirements: 17.8, 17.9, 17.10, 22.1, 22.2, 22.3, 22.4, 22.5, 22.7, 22.8, 22.9, 22.10_

  - [ ]* 13.8 Write property test for the sentence limit
    - **Property 26: Sentence limit**
    - **Validates: Requirements 17.8, 22.2, 22.3**

  - [ ]* 13.9 Write property test for Persona truthfulness
    - **Property 27: Persona truthfulness**
    - **Validates: Requirements 14.7, 18.6, 18.7, 19.9, 19.10, 21.5, 21.6, 22.5, 22.7, 22.8, 22.9**

  - [ ]* 13.10 Write property test for action memory and toggle tease
    - **Property 28: Action memory and toggle tease**
    - **Validates: Requirements 17.9, 17.10, 21.4**

  - [x] 13.11 Implement timers, places, and the notify gesture
    - Create `src/domain/actions/timers.ts` (`TimerService.start/tick`, expiry once, not persisted) and `places.ts` (`PlaceBook.remember/recall`, pointed position first, else gazed, else 1.5 m along the gaze ray) with `src/persistence/places-store.ts` under `capri.v1.places`
    - Add `gestures/notify.ts` and play it with a bubble line on timer expiry
    - _Requirements: 17.4, 17.5, 17.6, 17.7_

  - [ ]* 13.12 Write property test for timers
    - **Property 29: Timers fire on time**
    - **Validates: Requirements 17.6**

  - [ ]* 13.13 Write property test for place memory
    - **Property 30: Place memory round trip**
    - **Validates: Requirements 17.5**

  - [x] 13.14 Author the voice manifest and speech output logic
    - Write `voice/voice-manifest.txt` with all eight categories (greeting, confirm, quip, error, tease, celebrate, thinking, task-complete), 5 to 10 playful lines each (two sentences at most, not mean), and `claims` tags (`ack`, `done`, `fail`, `neutral`)
    - Create `src/domain/speech/voice-manifest.ts` (parser, formatter, validator), `tier-select.ts` (`selectTier`: library for canned lines, `tts` only when `featureFlags.ttsUsable` is true, otherwise `bubble`), `variant-picker.ts` (no immediate repeat, injected `Rng`), and `lip-flap.ts` (`mouthFrom(rms, prev, dt)` with about 40 ms attack and 90 ms release, for tier 1 library audio only)
    - _Requirements: 16.2, 16.3, 16.5, 16.8, 16.9, 16.10, 16.11, 16.12, 22.2_

  - [ ]* 13.15 Write property test for speech tier selection
    - **Property 22: Speech tier selection**
    - Include the Quest Browser case (`ttsUsable = false`): `tts` is never selected
    - **Validates: Requirements 6.5, 16.8, 16.9, 16.10**

  - [ ]* 13.16 Write property test for variant picking
    - **Property 23: No immediate variant repeat**
    - **Validates: Requirements 16.12**

  - [ ]* 13.17 Write property test for the mouth driver
    - **Property 24: Mouth driver bounds**
    - **Validates: Requirements 16.11**

  - [ ]* 13.18 Write property test for the voice manifest
    - **Property 25: Voice manifest round trip and validity**
    - **Validates: Requirements 16.2, 16.3, 16.5, 22.2**

  - [x] 13.19 Build the dev-time Voice_Script and generate the Voice_Library
    - Create `tools/voice-script/generate-voice-library.ts` and `engines/*` for the engine chosen in 13.1: read the manifest, synthesise each line, encode mono MP3 at about 64 kbps with `ffmpeg`, write `public/voice/<id>.mp3` and `public/voice/index.json` (id, category, claims, duration, text hash), and skip unchanged hashes
    - Keep `tools/` out of `src/` imports and out of the bundle. Run the script and commit the generated files
    - _Requirements: 16.1, 16.4, 16.6, 16.7_

  - [x] 13.20 Implement the audio engine and speech output
    - Create `src/audio/audio-engine.ts` (`AudioContext` created and resumed in the Enter AR click handler, separate playback context), `voice-player.ts` (preload greeting and confirm, 12-buffer LRU, `GainNode` and `AnalyserNode`), `sfx-synth.ts` (bubble chirp), `tts-fallback.ts` (tier 2, a flag-guarded no-op: it acts only when `featureFlags.ttsUsable && 'speechSynthesis' in window`, which is false on Quest Browser, and it adds no synthetic mouth oscillator), and `src/avatar/mouth.ts` driving `aa` from the analyser of tier 1 library audio only
    - Route dynamic text (including Hermes replies) to tier 3: speech bubble plus chirp, with the speaking gesture and no audio-synchronised mouth movement. Fall through to tier 3 when a voice file is missing or fails to decode
    - _Requirements: 16.1, 16.8, 16.9, 16.10, 16.11, 16.13, 16.14_

  - [x] 13.21 Implement microphone capture and the STT engine
    - Create `src/audio/mic-capture.ts` (acquire on push-to-talk start and release on end, only when microphone permission was already granted on the 2D page, checked through the Permissions API where supported or the recorded `capri.v1.mic` value; otherwise do not call `getUserMedia`, show Quick_Actions and Hand_Keyboard, and never trigger a prompt inside the AR session. Capture with `AudioContext({ sampleRate: 16000 })` or the context rate (the spike recognizer ran at 48 kHz via `acceptWaveformFloat`), `AudioWorklet` forwarding `Float32Array` chunks, `ScriptProcessorNode` fallback, barge-in stopping current speech)
    - Create `src/audio/stt-engine.ts` implementing `SpeechRecognizerPort` over `vosk-browser` (`setWords(false)`, partial results, `retrieveFinalResult`), and pure `domain/speech-lang/grammar-scheduler.ts` (150 ms debounce, `remove()` then `new KaldiRecognizer(sampleRate, JSON.stringify(phrases))`, queued while push-to-talk is active)
    - Implement the Model_Preload on the 2D entry page (mounted in the slot left by task 3.3): download and cache the 41 MB Vosk model (IndexedDB, done by vosk-browser) before Enter AR with a visible progress indicator and a "Voice model ready" state. The spike measured a 26 s cold load and a 75 ms frame gap while loading, so the STT engine never downloads or initialises the model inside the AR session. If the user enters AR before the model is ready, show Quick_Actions and a "voice loading" status chip, and keep Enter AR available. The Mock Mode entry page offers the same preload and never blocks Enter AR on it
    - Handle low-confidence results from the recognizer: pass multi-word hypotheses for single-word commands (for example "turn on turn off" for "come here") to the parser's low-confidence rule from task 13.2, so Persona asks the user to repeat or use Quick_Actions instead of acting
    - The Spike (c) and (d) workarounds from `featureFlags` apply only if a later headset run shows a failure: with permission denied or the model not ready, use Quick_Actions and Hand_Keyboard
    - _Requirements: 14.1, 15.1, 15.3, 15.4, 15.5, 15.15, 15.16, 15.17, 15.18, 15.19, 15.20, 15.21, 15.22, 15.23, 15.24, 23.11_

  - [ ]* 13.22 Write property test for grammar rebuild timing
    - **Property 15: Grammar rebuild converges within 1 s**
    - **Validates: Requirements 12.8, 15.4, 15.5**

  - [x] 13.23 Build the voice UI panels and seated placement
    - Create `src/domain/ui-placement.ts` (`place(kind, head)` zones: mic orb 0.45 m, Quick_Actions 0.50 m, Hand_Keyboard 0.45 m tilted up, transcript 0.9 m, device list and task panel 0.9 to 1.2 m, status chips 1.2 m)
    - Create `ui/panels/mic-orb`, `transcript`, `quick-actions` (Turn on, Turn off, Dim, Brighten, Come here, Sit on the desk, Go away, Run my evening routine), `ui/hand-keyboard.ts`, and the full `ui/speech-bubble.ts` (bubble plus chirp)
    - _Requirements: 8.4, 8.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 15.12, 15.13, 16.10_

  - [ ]* 13.24 Write property test for panel placement
    - **Property 46: Panels stay in the seated zones**
    - **Validates: Requirements 8.4, 8.5**

  - [x] 13.25 Wire the voice loop and the interim device runner
    - Add the orchestrator: non-dominant pinch hold-to-talk (400 ms trailing) and mic-orb poke (1.2 s silence or 8 s cap) start push-to-talk, final text goes through `processText`, and results dispatch to avatar abilities, timers, `remember_place`, clarifications, and Persona lines
    - Add an interim `DirectRunner` for light actions: ack line, `applyCommand` on `MockHome`, then a success or failure line. Task 15.8 replaces it with the hacking sequence
    - Tint each Device_Marker from `MockHome.state$` so on and off are visible
    - Rebuild the grammar on `registry:changed` and when places change. On mic failure show Quick_Actions and Hand_Keyboard. Route `confirm_pointed` and "that one"
    - _Requirements: 13.8, 14.1, 14.2, 14.3, 14.4, 14.5, 14.7, 15.4, 15.5, 15.6, 15.7, 15.10, 15.14, 17.3, 17.5, 17.6, 17.11, 22.5, 22.7, 22.9_

  - [ ]* 13.26 Write unit tests for the voice loop edge cases
    - Test an `[unk]`-only result, microphone failure showing Quick_Actions, Quick_Actions parity with the parse path, and deictic with no pointed device
    - _Requirements: 14.4, 15.10, 15.13, 15.14_

- [ ] 14. Hand-off note: Step 6
  - **What to test:** point at a marker, hold a pinch with your non-dominant hand, say "turn off that", then try "come here", "sit on the desk", "set a timer for one minutes", and a nonsense phrase. Also poke the Quick_Actions buttons and open the keyboard
  - **What you should see:** live words in the transcript panel, Capri's confirm line in her own voice with lip movement, the marker changing from lit to dim, a clarification question when nothing is pointed at, "say that again" for nonsense or a garbled multi-word result, and a bubble plus chirp for dynamic text (Quest Browser has no speech synthesis)
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/` in Quest Browser. Before tapping Enter AR, tap "Enable microphone" on the page, allow it, and wait for "Voice model ready" (the first load takes about half a minute and is cached afterwards). Enter AR works without them, with Quick_Actions and the keyboard as the fallback. Or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/`
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 15. Step 7 [MVD]: hacking VFX
  - [x] 15.1 Implement the hack sequence state machine
    - Create pure `src/domain/actions/hack-sequence.ts` with phases `AIM (0.25 s) → FLICK (0.35 s) → BEAM (0.45 s) → PULSE (0.35 s) → CALL → LINK_HOLD → RESULT`, driven by `dt` and ports `AnimatorPort`, `VfxPort`, `BackendPort`, and `PersonaPort`
    - Dispatch the backend call exactly once, strictly after `pulseEnded`
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7_

  - [ ]* 15.2 Write property test for hack sequence ordering
    - **Property 31: Hack sequence ordering**
    - **Validates: Requirements 18.1, 18.2, 18.3, 18.4, 18.5**

  - [x] 15.3 Implement the particle pool
    - Create `src/vfx/particle-pool.ts` with a fixed `VFX_PARTICLE_CAP = 192` (128 sparks, 24 glyphs, 32 glitch lines) that recycles the oldest element when full
    - _Requirements: 18.9, 29.2_

  - [ ]* 15.4 Write property test for the particle cap
    - **Property 32: Particle cap**
    - **Validates: Requirements 18.9**

  - [x] 15.5 Implement the VFX renderers and quality governor
    - Create `src/vfx/hacking-vfx.ts`, `beam.ts`, `glyphs.ts`, `pulse.ts`: one `THREE.Points` for sparks, one `InstancedMesh` for hex glyphs, one `LineSegments` for glitch lines (jittered at 15 Hz with the seeded `Rng`), two ribbon beams, and one pulse ring, cyan `#00f0ff` and magenta `#ff2bd6`, additive `MeshBasicMaterial` and `PointsMaterial` only, 6 draw calls or fewer, no lights, no post-processing
    - Emit from `handEmitterWorld()` to the marker
    - Create `src/vfx/quality-governor.ts` halving spark and glyph counts when the rolling 30-frame time exceeds 12.5 ms
    - _Requirements: 18.3, 18.4, 18.9, 18.10, 29.2_

  - [x] 15.6 Add the VFX sound cues
    - Extend `src/audio/sfx-synth.ts` with oscillator and noise cues: flick whoosh, beam zap, and pulse ping
    - _Requirements: 18.8_

  - [x] 15.7 Implement the flick, shrug, and celebrate gestures
    - Add `gestures/flick.ts` (0.35 s snap with finger spread), `shrug.ts`, and `celebrate.ts` to the procedural animator
    - _Requirements: 18.2, 18.6, 18.7, 21.5, 21.6_

  - [x] 15.8 Replace the interim runner with the hacking sequence
    - Make the orchestrator run every accepted light action through `HackSequence`: gaze at the marker, flick, beams, pulse, backend call, then celebrate plus quip on success or shrug plus the real failure message on failure
    - Keep a faint shimmer in `LINK_HOLD` while the call is pending and keep Persona on `ack` wording
    - Remove `DirectRunner`
    - _Requirements: 14.6, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 22.7, 22.9_

- [ ] 16. Hand-off note: Step 7
  - **What to test:** point at a marker, pinch-hold with the non-dominant hand and say "turn off that", then "turn on that". Watch frame time with `?perf=1`
  - **What you should see:** Capri looks at the marker, flicks her hand, cyan and magenta beams, hex glyphs, and sparks stream to the marker, a pulse lands, the marker changes state, then she celebrates and quips. Frame time stays at or under 13.9 ms during the effect
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/?perf=1` in Quest Browser, or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/?perf=1`
  - The `?perf=1` overlay shows frame time during the effect. The user does not need to read out any number. If the effect looks over budget, the user may mention it and the developer applies the performance levers in design order
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 17. Step 10a [MVD]: Mock Mode (built right after Step 7, per Requirement 7.1)
  - [x] 17.1 Implement mode resolution and status mapping
    - Create pure `src/domain/settings/mode-resolver.ts` (`resolveMode(creds, liveRequested)`: no credentials gives Mock, incomplete Home Assistant credentials stay Mock and list missing names, incomplete Hermes credentials give `agent: 'absent'`)
    - Create `src/domain/settings/status.ts` mapping each of the four connection states to a distinct indicator state, and a connection test report with one entry per configured integration
    - _Requirements: 23.1, 23.2, 27.3, 27.4, 27.6_

  - [ ]* 17.2 Write property test for status mapping
    - **Property 44: Status mapping and connection test report**
    - **Validates: Requirements 27.2, 27.3, 27.6**

  - [ ]* 17.3 Write property test for the mock backend
    - **Property 39: Mock backend matches its model**
    - **Validates: Requirements 23.4**

  - [x] 17.4 Render the three virtual bulbs
    - Create `src/ui/mock-bulbs.ts`: emissive sphere plus halo sprite per bulb following `MockHome.state$` (on, off, brightness, colour), no real-time lights
    - Place the bulbs head-relative at session start (yaw −35°, +5°, +40°, distance 1.8 to 2.2 m, varied heights) and register them automatically with Device_Markers and names (for example "desk lamp", "floor lamp", "ceiling light")
    - _Requirements: 12.9, 23.3, 23.4_

  - [x] 17.5 Implement the full status chips
    - Complete `src/ui/status-chips.ts`: Home Assistant, Hermes, and mode chips fed by `connection:changed`, updating on the same frame
    - _Requirements: 23.7, 27.1, 27.2, 27.3_

  - [x] 17.6 Wire Mock Mode as the default
    - In `main.ts` resolve the mode at start with no credentials, construct `MockHome`, pass backends to the orchestrator through the shared interfaces, and make no network request to Home Assistant or Hermes
    - Confirm the zero-configuration path: open, optionally Enable microphone and wait for the voice model, Enter AR (allowed without either), point, voice command, hacking effect, bulb change, reaction
    - _Requirements: 8.7, 8.8, 23.1, 23.2, 23.6, 23.7, 23.8, 23.9, 23.11_

  - [ ]* 17.7 Write a unit test that Mock Mode makes no network requests
    - Spy on `fetch` and `WebSocket` across a scripted loop and assert zero calls to Home Assistant or Hermes
    - _Requirements: 23.6_

- [ ] 18. Hand-off note: Mock Mode
  - **What to test:** open the page with no setup, enter AR, and run the whole loop: point at a bulb, say "turn off that", "dim that", "set that to red"
  - **What you should see:** three virtual bulbs floating in your room with markers, a Mock Mode chip, the hacking sequence, and the bulb visibly changing off, dim, or red, followed by a quip. No network requests to Home Assistant
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/` in Quest Browser, or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/`. Do not enter any credentials
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 19. Step 8a [MVD]: one scripted Hermes task (no live Hermes code)
  - [x] 19.1 Add the agent interface and the scripted mock task
    - Extend `src/backends/types.ts` with `AgentBackend`, `TaskHandle`, `TaskEvent`, `AgentTaskRequest`
    - Create `src/backends/mock/mock-agent.ts`: scripted "evening routine" task with progress events at fixed offsets (0%, 25%, 60%, 100%) that completes and reports. Add no Hermes endpoint, header, field name, or example call
    - _Requirements: 19.3, 23.5, 23.8, 23.10_

  - [x] 19.2 Implement the task model
    - Create `src/domain/contract/task-model.ts` reducing `TaskEvent`s into `{ state, progress, label }` with non-decreasing progress and final terminal states
    - _Requirements: 19.6_

  - [x] 19.3 Build the Task_Panel and wire the task flow
    - Create `src/ui/panels/task-panel` (progress and label) and the `task` intent flow ("run my evening routine"): acknowledge, show the panel, run the mock task, and play `fidget` playful idles while it runs
    - On completion interrupt idle with `notify` and a `task-complete` line. On failure interrupt with `notify` and a line stating the reason
    - _Requirements: 19.5, 19.6, 19.8, 19.9, 19.10, 23.5, 23.10_

  - [ ]* 19.4 Write unit tests for the scripted task
    - Test progress ordering, completion, and a forced failure path through `TaskModel` and `MockAgent`
    - _Requirements: 19.6, 19.9, 19.10, 23.5_

  - [x] 19.5 Add `vercel.json` and the Vercel build script
    - Create `vercel.json` with `installCommand: "npm ci"`, `buildCommand: "npm run build:vercel"`, `outputDirectory: "dist"`, and one SPA-safe rewrite that sends only extensionless paths to `/index.html`. Static files such as `/spike.html`, `/assets/*`, `/voice/*`, and `/vosk/*` are served first, and a missing file with an extension stays a 404
    - Add `headers` for all routes: `Content-Security-Policy`, `Permissions-Policy: microphone=(self), xr-spatial-tracking=(self), camera=(), geolocation=(), payment=(), usb=()`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, and `Strict-Transport-Security`, plus a long immutable `Cache-Control` (`public, max-age=31536000, immutable`) for `/assets/*` and for `/vosk/*` (the model file name carries its version, so the 41 MB model is downloaded once per visitor)
    - Write the CSP so it never blocks user-configured endpoints: `connect-src 'self' https: wss: blob:` (no plain `http:` or `ws:`), `script-src 'self' 'wasm-unsafe-eval'`, `worker-src 'self' blob:`, `img-src 'self' data: blob:`, `media-src 'self' blob: data:`, `font-src 'self' data:`, `style-src 'self' 'unsafe-inline'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`
    - Record the trade-off in `docs/hosting.md`: a build-time CSP cannot list the Home Assistant and Hermes URLs the user types on the Setup_Page, so `connect-src` allows any `https:` and `wss:` endpoint, and the remaining controls are `script-src 'self'`, the URL guard, and sending credentials only to the configured endpoint
    - Add the `build:vercel` script to `package.json`: `npm run typecheck`, `npm test -- --run`, the Vosk model fetch and verify, then `vite build`. Any failing step fails the Vercel build, so the previous production deployment stays live
    - Add `tests/unit/vercel-config.test.ts` that parses `vercel.json` and asserts `outputDirectory` is `dist`, `connect-src` contains `https:` and `wss:` but not `http:` or `ws:`, `worker-src` contains `blob:`, `script-src` contains `'wasm-unsafe-eval'`, and the Permissions-Policy allows `microphone` and `xr-spatial-tracking` for `self`, and the `/vosk/(.*)` header entry has a long-lived `Cache-Control`
    - Run `npm run build:vercel` and `vite preview` locally to confirm the build works from the root
    - _Requirements: 30.1, 30.2, 30.3, 30.4, 30.8, 30.9, 30.11, 30.12, 30.13, 30.15_

  - [x] 19.6 Deploy to Vercel and attach the custom subdomain
    - Ask the user for their custom subdomain (one question, for example `capri.<their-domain>`). Never hard-code it in source. It appears only in the README CORS snippets and the submission files
    - Deploy through the Vercel Git integration (the user imports the repository in Vercel, and pushes to the default branch build production) or the Vercel CLI (`vercel login`, `vercel link`, `vercel --prod`), whichever the user prefers. If the subdomain has not arrived yet, deploy to the project's default `*.vercel.app` URL and continue with the next task
    - Ask the user to add the subdomain in the Vercel project (Settings, Domains), add the `CNAME` record that Vercel displays at their DNS provider, and verify the domain in Vercel until it shows as verified (assumption A20). Vercel then issues HTTPS automatically
    - Check the first deployed page for CSP violations in desktop Chrome DevTools (assumption A19). If a directive blocks Vosk, the worker, or an asset, report it and relax only that directive, recording why in `docs/hosting.md`
    - Write the hand-off note: open `https://<custom-subdomain>/` in Quest Browser and confirm that Mock Mode runs with no setup. If the Vosk model or voice files fail to load from the hosted site, report it and propose the cheapest workaround
    - _Requirements: 8.9, 30.3, 30.4, 30.8, 30.10, 30.13, 30.14_

- [ ] 20. Hand-off note: MVD cut-line reached
  - Mark the MVD cut-line as reached in `docs/project-plan.md` and make a commit tagged `mvd-cut-line`. Everything after this task is Post-MVD or OPTIONAL and is cut in that order under schedule pressure (OPTIONAL first, then Post-MVD, never an MVD item). The hosted link from task 19.6 must exist before the cut-line is marked
  - **What to test:** the full demo loop in Mock Mode, once in sequence: wave on entering, point and "turn off that", then "run my evening routine". Run it from the hosted custom-subdomain link as well as the dev server
  - **What you should see:** passthrough presence, pointing highlight, a voice command, the hacking effect, a bulb change and quip, a Task_Panel with progress, and Capri announcing completion
  - **Open on Quest:** the hosted `https://<custom-subdomain>/`, or run `npm run dev` and open `https://<LAN-IP>:<port>/`, or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/`
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.4, 7.6, 7.12_

- [x] 21. Step 8b [POST-MVD]: live Hermes and Tier 2 (Gate H: investigate, then ask)
  - [x] 21.1 Gate H, part 1: investigate the real Hermes integration surface
    - Research the real Hermes agent: endpoint shape, authentication, request and response format, streaming behaviour (SSE, WebSocket, or polling), and CORS support. Use web search and the user's repository or docs where available
    - Write findings to a draft `docs/hermes-integration.md`, marking every unknown as unknown. Write no `Hermes_Client` code
    - _Requirements: 19.1_

  - [x] 21.2 Gate H, part 2: ask the user for the Hermes details and WAIT
    - Ask one item at a time: the Hermes endpoint, then the authentication method, then one working example call. Wait for each answer
    - Do not invent any endpoint, credential, header, or example call. If the user cannot supply them, keep the scripted task for the demo, report that live Hermes is cut, and stop this task group
    - _Requirements: 19.2, 19.3, 29.10_

  - [x] 21.3 Gate H, part 3: record the confirmed surface and check browser feasibility
    - Update `docs/hermes-integration.md` with the confirmed endpoint shape, auth, request and response format, transport, and CORS findings
    - If the surface cannot be called from a browser because of CORS or authentication, report the constraint to the user and add no backend or bridge server
    - _Requirements: 19.4, 19.7, 19.12, 30.1_

  - [x] 21.4 Implement the contract, spatial context, and tier router
    - Create `src/domain/contract/response-contract.ts` (`validateContract` total and never throwing, unknown emotion to `neutral`, unknown animation to `none`, `gateAction`), `src/domain/context/spatial-context.ts` (`buildSpatialContext` with exactly five keys, 1 cm rounding, caps of 16 devices and 12 surfaces, 4 KB bound), and `tier-router.ts` (Tier 2 only when connected, fallback with a Hermes-unavailable line on every failure)
    - Add a canned `chat` reply to `MockAgent`
    - _Requirements: 17.3, 17.11, 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9_

  - [ ]* 21.5 Write property test for the spatial context
    - **Property 40: Spatial_Context shape and bound**
    - **Validates: Requirements 17.3, 20.3, 20.4**

  - [ ]* 21.6 Write property test for contract validation
    - **Property 41: Response_Contract validation and action gating**
    - **Validates: Requirements 20.2, 20.5, 20.6, 20.7**

  - [ ]* 21.7 Write property test for tier routing
    - **Property 42: Tier routing and fallback**
    - **Validates: Requirements 17.11, 20.1, 20.8, 20.9**

  - [x] 21.8 Implement the endpoint URL guard
    - Create `src/domain/settings/url-guard.ts` accepting only `https://` or `wss://` URLs for Home Assistant and Hermes, refusing with an error that names the setting and never includes the value
    - _Requirements: 19.11, 25.9, 26.1, 26.7_

  - [ ]* 21.9 Write property test for the URL guard
    - **Property 34: Endpoint URL guard**
    - **Validates: Requirements 19.11, 25.9, 26.1**

  - [x] 21.10 Implement the live Hermes adapter from the confirmed surface only
    - Create `src/backends/hermes/hermes-adapter.ts` (`HermesWire`, `TaskEventSource`), `live-hermes-adapter.ts`, and the single transport confirmed in 21.3 (`SseSource` using `fetch` streaming if headers are needed, `WebSocketSource`, or `PollingSource`)
    - Implement only fields recorded in `docs/hermes-integration.md`. Enforce the URL guard and sanitise errors. Add fake transports for tests
    - _Requirements: 19.7, 19.11, 20.2, 24.6, 29.7_

  - [ ]* 21.11 Write property test for task model and transport conformance
    - **Property 43: Task model monotonicity and transport conformance**
    - **Validates: Requirements 19.6, 19.7**

  - [x] 21.12 Wire Tier 2 into the app
    - Route Hand_Keyboard free-form text that parses to `unknown` through `TierRouter` when Hermes is connected, send `buildSpatialContext` with each request, play the returned emotion and animation and present the speech text as a Speech_Bubble plus chirp (tier 3, because `speechSynthesis` is missing on Quest Browser and `ttsUsable` is false, with no synthetic mouth flap), and gate actions through `gateAction`
    - Swap `MockAgent` for `LiveHermesAdapter` when `resolveMode` yields `agent: 'live'`
    - _Requirements: 16.10, 16.13, 19.5, 19.6, 19.9, 19.10, 20.1, 20.3, 20.5, 20.6, 20.7, 20.8, 20.9_

- [ ] 22. Hand-off note: live Hermes
  - **What to test:** with Hermes credentials entered, start a task by voice, then type a free-form question on the Hand_Keyboard. Then turn Hermes off and try again
  - **What you should see:** the Task_Panel showing real progress, Capri announcing completion or the failure reason, a bubble-and-chirp reply to the free-form question, and an in-character "Hermes is out, Tier 1 is covering" when Hermes is down
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/` in Quest Browser, or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/`. Your Hermes URL must be HTTPS
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 23. Step 9 [POST-MVD]: personality and aliveness
  - [x] 23.1 Implement the idle scheduler
    - Create pure `src/domain/idle-scheduler.ts` choosing idle behaviours (stretch, fidget, glance at a Surface or marker) with random gaps in [8 s, 18 s], reset by any command, and an ignored-reaction plus tease after 60 s without input, limited to playful gestures while a Hermes task runs
    - _Requirements: 19.8, 21.1, 21.2, 21.3_

  - [ ]* 23.2 Write property test for idle cadence
    - **Property 7: Idle cadence and ignored reaction**
    - **Validates: Requirements 21.2, 21.3**

  - [x] 23.3 Add the personality gestures
    - Add `gestures/stretch.ts`, `glance.ts`, `ignored.ts`, and `tease.ts`, and extend `fidget.ts`
    - _Requirements: 21.1, 21.3, 21.4_

  - [x] 23.4 Wire personality into the app
    - Run the idle scheduler in `app.tick`, glance at real Surfaces and markers, deliver the ignored tease, apply the repeated-toggle tease through `ActionMemory`, play celebrate with a `celebrate` line on success and shrug on failure
    - Add any missing tease, ignored, and celebrate lines to `voice/voice-manifest.txt` and regenerate the Voice_Library
    - _Requirements: 17.10, 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7_

- [ ] 24. Hand-off note: personality
  - **What to test:** do nothing for about 20 seconds, then 60 seconds, then toggle the same light three times within a minute
  - **What you should see:** idle stretches, fidgets, and glances at real objects at least every 20 seconds, an ignored reaction with a tease line after 60 seconds of no input, and a tease naming the light you kept toggling
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/` in Quest Browser, or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/`
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 25. Step 10b [POST-MVD]: setup page, live Home Assistant, CORS docs
  - [x] 25.1 Implement secret redaction and credential types
    - Create `src/domain/settings/redact.ts` (`SecretRegistry`, `redact(text)` replacing registered secrets of length 4 or more with `[redacted]`) and `credentials.ts` (types, trimming, line-break stripping)
    - Make `app/logger.ts` the only logging path and pass every error-to-UI path through `redact`
    - _Requirements: 24.10, 29.7_

  - [x] 25.2 Implement the credential store
    - Create `src/persistence/credential-store.ts` (`capri.v1.credentials` in `localStorage`, or `sessionStorage` when "Remember" is off) with `forget()` removing every key and triggering mode re-resolution to Mock
    - _Requirements: 24.5, 24.8, 24.9_

  - [ ]* 25.3 Write property test for secrets never appearing in output
    - **Property 36: Secrets never appear in output**
    - **Validates: Requirements 24.10, 26.6, 26.7, 29.7**

  - [ ]* 25.4 Write property test for mode resolution and credentials
    - **Property 38: Mode resolution and credentials**
    - **Validates: Requirements 23.1, 24.5, 24.9, 27.4**

  - [x] 25.5 Implement the Home Assistant client
    - Create `src/backends/ha/ha-requests.ts` (pure: `light.` prefix only, `GET /api/states` filtered to `light.`, `POST /api/services/light/turn_on` and `turn_off`, `brightness_pct` clamped 0 to 100, `rgb_color` clamped 0 to 255, bearer header), `ha-errors.ts` (401 `auth`, 404 `not_found`, 5xx `server`, `TypeError` `network_or_cors`, errors built only from enums and fixed text), and `ha-client.ts` (URL guard, 10 s `AbortController` timeout, confirm via `GET /api/states/<id>` when the target is absent from the response, `unsupported_color` from `supported_color_modes`)
    - Add no hard-coded URL, token, or entity ID
    - _Requirements: 25.1, 25.2, 25.3, 25.4, 25.5, 25.6, 25.7, 25.8, 25.9, 25.10, 25.11, 26.6_

  - [ ]* 25.6 Write property test for request building
    - **Property 33: Home Assistant request building**
    - **Validates: Requirements 25.2, 25.3, 25.4, 25.5, 25.6, 25.7**

  - [ ]* 25.7 Write property test for the timeout boundary
    - **Property 35: Home Assistant timeout boundary**
    - **Validates: Requirements 25.11**

  - [ ]* 25.8 Write the shared backend contract test suite
    - Run one suite against `MockHome` and `HaClient` (mocked `fetch`), and against `MockAgent` and `LiveHermesAdapter` (fake transports)
    - _Requirements: 23.8_

  - [x] 25.9 Build the full Setup_Page
    - Update `index.html` and `src/ui/setup-page/`: Home Assistant URL, masked long-lived token, Hermes URL, masked Hermes key, Live mode switch, Remember switch, paste support, Quest on-screen keyboard compatibility, Enter AR, Test connections, Forget credentials, the Mic_Setup_Step from task 3.3 ("Enable microphone", granted, denied, or not requested shown on the page, releasing the stream at once), and the Model_Preload progress indicator from task 13.21 (load and cache the Vosk model before Enter AR)
    - Keep Enter AR enabled without the microphone or the model, and show a hint when the microphone is not granted (Quick_Actions and Hand_Keyboard are the fallback). Never prompt for the microphone inside AR
    - Show errors that name the setting and never print its value
    - _Requirements: 15.15, 15.16, 15.19, 15.20, 24.1, 24.2, 24.3, 24.4, 24.8, 24.11, 24.14, 26.7, 27.4, 27.6_

  - [x] 25.10 Wire Live Mode
    - Resolve the mode from stored credentials, construct `HaClient` for `home: 'live'`, feed `connection:changed` to the chips, build the teach list from live `listLights()`, run connection tests, and deliver in-character failure lines with the CORS troubleshooting hint
    - Confirm credentials go only to their own configured origin
    - _Requirements: 24.6, 24.7, 25.1, 25.8, 26.6, 27.1, 27.2, 27.4, 27.5, 27.6_

  - [ ]* 25.11 Write property test for network egress rules
    - **Property 37: Network egress rules**
    - **Validates: Requirements 17.1, 23.6, 24.6, 24.7**

  - [x] 25.12 Write the Live Mode sections of the README
    - Create `README.md` with: a plain statement that credentials are stored only on the device, sent only to the endpoints the user configured, and never logged; Home Assistant HTTPS via Nabu Casa, Tailscale HTTPS, and a reverse proxy; the Home Assistant CORS setup with both the UI path (HTTP server, "CORS allowed origins", Home Assistant 2026.8 and later) and the exact `http:` `cors_allowed_origins` YAML snippet for older versions, each using the custom subdomain origin (`https://<custom-subdomain>`) and never another host; the Hermes CORS configuration taken from `docs/hermes-integration.md` (or a clear note that live Hermes was not confirmed); the option of serving the built app from Home Assistant's `/config/www` directory (served at `/local/`) for same-origin use; a one-line note that the dedicated custom subdomain keeps `localStorage` isolated to this app (leaving Remember off is still an option); and how to configure Live Mode
    - _Requirements: 24.13, 26.2, 26.3, 26.4, 26.5, 30.13, 31.8_

- [ ] 26. Hand-off note: Setup and live Home Assistant
  - **What to test:** enter your Home Assistant URL and long-lived token on the setup page, tap Test connections, register a real light, and say "turn off that". Then tap Forget credentials
  - **What you should see:** masked token fields, a connected Home Assistant chip, your real light switching off after the hacking effect, an in-character failure with a CORS hint if CORS is not yet configured, and a return to Mock Mode after Forget credentials
  - **Open on Quest:** run `npm run dev`, then open `https://<LAN-IP>:<port>/` in Quest Browser, or use `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/`. Home Assistant must be reachable over HTTPS and must allow this origin (see the README CORS section)
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 27. Step 11 [POST-MVD]: polish and submission readiness
  - [x] 27.1 Add the loading screen
    - Create `src/ui/loading.ts` in-scene panel shown while the VRM, voice index, and Vosk model load, with a failure message if loading fails
    - _Requirements: 28.1_

  - [x] 27.2 Add pause and resume
    - Create `src/ui/pause.ts`: pause freezes the animator clock, stops the mic, and suspends audio contexts. Resume restores them and announces expired timers. React to session `visibilitychange`
    - _Requirements: 28.2_

  - [x] 27.3 Tune the audio mix
    - Add per-bus gain constants for speech, SFX, and chirp in `config/constants.ts`, route each through its own `GainNode`, and keep the defaults unless the user comments on the balance in a hand-off reply
    - _Requirements: 28.4_

  - [x] 27.4 Add the smoke checks and the check script
    - Create `tools/checks/*` and `npm run check`: no `three` or DOM import in `domain/`, no `EffectComposer`, material allow-list, no `http://` in `dist`, no hard-coded Home Assistant or Hermes host, no `.env` value in `dist`, a single `.vrm` path in `config/`, valid voice manifest, README required sections present, `.env.example` present, third-party file fields present, `tools/` absent from the bundle, and no controller-only input code
    - _Requirements: 8.2, 8.3, 10.5, 16.7, 18.10, 19.3, 24.12, 30.8_

  - [x] 27.5 Add the smoke checks to the Vercel build
    - Extend the `build:vercel` script in `package.json` (created in task 19.5) so `npm run check` runs after `vite build`, and re-check that `vercel.json` still points at `dist`. A failing check fails the Vercel build, so the previous production deployment stays live
    - _Requirements: 30.3, 30.4, 30.9_

  - [x] 27.6 Write the performance note and comfort check
    - Create `docs/performance-note.md` with the frame-time values shown by the `?perf=1` overlay (idle, during VFX, over a 10-minute session) and any levers applied, and `docs/comfort-check.md` covering Avatar distance range, panel placement, and seated reach. Also measure the frame time once with `featureFlags.depthOcclusion` on, and leave the flag on only if the Frame_Budget holds. If a value is needed that the developer cannot see, ask the user once for the overlay reading (a performance measurement required by Requirement 29.5, not a time log)
    - _Requirements: 28.3, 29.3, 29.5_

  - [x] 27.7 Write the Demo_Path script
    - Create `docs/demo-path.md`: a 2-minute sequence showing passthrough presence, pointing, a voice command, the Hacking_VFX, a quip, and one Hermes task, with the exact words to say and hand actions
    - _Requirements: 8.6, 28.5, 28.6, 28.8_

  - [x] 27.8 Complete the README
    - Add to `README.md`: running Mock Mode from the hosted custom-subdomain link with no setup, deploying with the Vercel Git integration or CLI and attaching the custom subdomain with the `CNAME` record Vercel displays, loading the dev server in Quest Browser over the local network and through `adb reverse`, Cloudflare Tunnel or ngrok as a last resort only, the Demo_Path summary, and a third-party assets list with licenses including the placeholder VRM
    - _Requirements: 10.6, 28.8, 30.3, 30.5, 30.6, 30.7, 31.7, 31.9_

  - [ ]* 27.9 Write unit tests for loading and pause
    - Test that pause stops the mic and suspends audio, resume restores them, and a load failure shows its message
    - _Requirements: 28.1, 28.2_

- [ ] 28. Hand-off note: polish
  - **What to test:** the loading screen, pause and resume, a 10-minute session with `?perf=1`, the Demo_Path from `docs/demo-path.md`, and the hosted custom-subdomain link in Mock Mode
  - **What you should see:** a loading screen, a clean pause and resume, steady 72 fps, balanced speech and effect volume, and the full Mock Mode loop working from the hosted link
  - **Open on Quest:** open `https://<custom-subdomain>/` in Quest Browser. For local checks use `npm run dev` with `https://<LAN-IP>:<port>/?perf=1` or `adb reverse tcp:<port> tcp:<port>`
  - The audio mix keeps the defaults from task 27.3 unless the user comments on the balance. Frame-time values for `docs/performance-note.md` are collected in task 27.6
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 29. Submission deliverables [POST-MVD]
  - [x] 29.1 Write the submission text
    - Create `docs/submission-text.md` describing the Avatar, her spatial awareness, and her Persona as the product with Home Assistant and Hermes as plug-in backends
    - _Requirements: 31.3, 31.5, 31.6_

  - [x] 29.2 Write the demo video plan
    - Create `docs/demo-video-plan.md`: a shot list for a video shorter than 3 minutes showing Mock Mode from the hosted link, hands-only interaction, the signature moment (point, "turn that off", hacking effect, quip), and one Hermes task, ordered so the final video stays under 3 minutes, with a recording method for Quest
    - _Requirements: 31.2, 31.4_

  - [x] 29.3 Add the submission checklist and finalise links
    - Create `docs/submission-checklist.md` listing the hosted playable link, the demo video, the submission text, the README and `vercel.json`, and the Demo_Path, with a placeholder the user fills with the hosted URL
    - Add the hosted link to `README.md` and `docs/submission-text.md` once the user supplies it
    - _Requirements: 28.7, 28.8, 31.1, 31.10_

- [ ] 30. Hand-off note: final submission
  - **What to test:** open the hosted link on the Quest with no setup and run the Demo_Path once with controllers set down. Record the demo video following `docs/demo-video-plan.md`
  - **What you should see:** Mock Mode working from the hosted link, hands-only control, the signature moment, one Hermes task, and a recording under 3 minutes
  - **Open on Quest:** `https://<custom-subdomain>/` in Quest Browser, then tap Enter AR
  - Remind the user to submit the link, video, and text as listed in `docs/submission-checklist.md`
  - Run `npm run typecheck` and `npm test -- --run`, fix any failures, then continue to the next task without waiting for a reply
  - _Requirements: 7.6, 7.12_

- [x] 32. Demo fixes [POST-MVD] (run before task 31)
  - [x] 32.1 Play a spoken greeting on arrival
    - When Capri spawns and plays the wave at session start (`src/avatar/avatar-presence.ts`, `src/avatar/gestures/wave.ts`), have Persona pick one line from the Voice_Library `greeting` category (files already in `public/voice/`, pinned by the `preloadCategories: ['greeting', 'confirm']` preload in `src/audio/voice-player.ts`) and play it through Speech_Output, starting within the wave gesture so the line and the wave overlap. Use the existing variant picker so the variant differs from the last one played
    - Play the greeting once per session: keep a session-scoped `greeted` flag that is set on first play and is not reset by pause and resume (`src/ui/pause.ts`, `src/app/resume-hand-guard.ts`). A resume never replays it
    - If the playback `AudioContext` is not `running` when the greeting is due (the `audio-engine.ts` resume result is false), fall back to tier 3: show the greeting text in a Speech_Bubble and play the chirp, with no mouth flap
    - Avoid collisions: wait until the loading card (`src/ui/loading.ts`) has closed before speaking, treat the greeting as activity start so the 60 s ignored-reaction timer (`src/domain/idle-scheduler.ts`, `src/app/personality.ts`) starts from the end of the greeting and does not fire over it, and skip or defer the greeting while the hand-lost panel (`src/domain/hand-lost.ts`) is showing, so the two never speak or display at once
    - Add unit tests in `tests/unit/` for the once-per-session flag across pause and resume, the tier 3 fallback when the context is not running, and the deferral while the loading card or hand-lost panel is up
    - Update `docs/demo-path.md` (the "Known limits" line saying Capri waves but says nothing) and `docs/demo-video-plan.md` (the "no spoken greeting" note and the arrival shot's "Spoken: none" line) to describe the greeting
    - Run `npm run --if-present typecheck` and `npm test -- --run`, and confirm the greeting in the runtime with `browser_get_console_logs` and a `browser_screenshot` of the bubble fallback
    - _Requirements: 10.10, 10.14, 16.8, 16.10, 16.12, 21.3, 22.2_

  - [x] 32.2 Stop the teach orb catching stray pinches in Mock Mode
    - In Mock Mode the three virtual bulbs are already registered (Requirement 12.9), so hide the "Teach me your lights" orb (`src/ui/teach-orb.ts`) by default while in Mock_Mode. Keep teach reachable in Mock Mode from the dev panel (`src/ui/dev-panel.ts`) or an explicit "Teach a light" entry in Quick_Actions (`src/ui/panels/quick-actions.ts`), and name the chosen route in the task completion note. Live Mode keeps the orb visible
    - In all modes, open the teach flow only on a deliberate press: a fingertip poke of the orb, or a ray-pinch whose ray hits the orb's own hit volume and stays on it for a short dwell (add the dwell time as a named constant in `src/config/constants.ts`). A pinch whose ray only passes near the orb, or that is aimed at a bulb or another panel, must not open the flow. Wire the change in `src/ui/teach-controller.ts` and `src/app/device-registration.ts`
    - While the teach flow is open, keep push-to-talk working: let the non-dominant pinch and the mic orb poke (`src/app/talk-gesture.ts`, `src/ui/panels/mic-orb.ts`) start Push_To_Talk during teach. If a teach step needs the non-dominant pinch, show a visible hint on the teach panel naming how to talk and keep the **Cancel** button visible instead of silently dropping the pinch
    - Add unit tests in `tests/unit/` for the orb visibility rule per mode, the poke and dwell press rule (near-miss rays and too-short dwells do not open), and push-to-talk starting while the teach flow is open
    - Update the `docs/demo-path.md` "Known limits" and troubleshooting lines about the orb catching a pinch and about push-to-talk not working while the teach panel is open, and the table row that describes the orb in Mock Mode
    - Run `npm run --if-present typecheck` and `npm test -- --run`, and confirm in the runtime with `browser_screenshot` that the orb is absent in Mock Mode and the chosen teach route opens the flow
    - _Requirements: 12.1, 12.9, 12.13, 15.6, 15.7, 23.9, 23.12_

  - [x] 32.3 Make the spoken form "turn that off" / "turn that on" work
    - Extend `src/domain/speech-lang/phrases.ts`, `grammar-builder.ts`, and `intent-parser.ts` (and `lexicon.ts` if a word is missing) so the `fragments` grammar lets Vosk emit the split verb order "turn that off", "turn that on", "turn it off", "turn it on", "turn this off", "turn this on", "switch that off", and "switch that on" (for example by adding the particle fragments "on" and "off" and the verb fragments "turn" and "switch" alongside the existing joined verbs). Parse each split form to the same intent as its joined form ("turn off that" and so on), resolved to the Pointed_Device as today
    - Keep every existing phrase recognised and parsed as before, keep `[unk]` in the grammar, and keep the low-confidence rule: contradictory or repeated verbs and multi-fragment garble for a short command still return `{ type: 'repeat' }`. A bare "on" or "off", or "turn" with no particle, must not run a device action
    - Add unit tests in `tests/unit/` for each new split form, each existing joined form, and the existing low-confidence cases ("turn on turn off", repeated verbs), and keep the existing parser and grammar tests passing
    - Verify recognition with synthetic speech as the earlier Vosk tasks did: render a WAV for each new split form and each existing joined form with macOS `say` plus `ffmpeg` (16 kHz mono), feed each through vosk-browser in headless Chromium with the grammar the app builds for Mock Mode, and record the recognised text and parsed intent. Report per-phrase accuracy (correct intent out of attempts) in the task completion note
    - If the split forms recognise reliably, update `docs/demo-path.md` (the "turn that off is not recognised by voice" lines, the phrase table, and the Demo_Path step) and `docs/demo-video-plan.md` (the word-order warning and the spoken lines in the signature shot and the Live Mode shot) to use "turn that off". If they do not, leave the docs on "turn off that" and state the measured accuracy in "Known limits"
    - Run `npm run --if-present typecheck` and `npm test -- --run`
    - _Requirements: 14.2, 14.3, 15.2, 15.3, 15.23, 15.24, 15.25_

  - [x] 32.4 Accept the ONNX runtime install flag in the Vercel config test
    - The user intentionally set `vercel.json` `installCommand` to `ONNXRUNTIME_NODE_INSTALL_CUDA=skip npm ci`. Keep that value unchanged
    - Update `tests/unit/vercel-config.test.ts` so it accepts that `installCommand`: assert the command ends with `npm ci`, and assert that any prefix before `npm ci` consists only of environment-variable assignments (`NAME=value` tokens separated by spaces)
    - Add one sentence to `docs/hosting.md` explaining that `ONNXRUNTIME_NODE_INSTALL_CUDA=skip` skips the CUDA download of a transitive `onnxruntime-node` dependency during install
    - Run `npm test` and confirm the full suite passes
    - _Requirements: 30.3, 30.9_

- [x] 31. OPTIONAL: retargeted animation clips (cut first, only after the MVD cut-line and submission readiness)
  - [x]* 31.1 Select clips and record licenses
    - Choose permissively licensed clips for idle, wave, point, snap/flick, celebrate, and tease/shrug, and add a license and attribution entry for each to `docs/THIRD_PARTY.md`
    - _Requirements: 32.1, 32.2, 32.5_

  - [x]* 31.2 Implement the clip animator
    - Create `src/avatar/clips/index.ts` using `@pixiv/three-vrm-animation` to retarget each clip to the Avatar's VRM humanoid bones, with graceful handling of load failures
    - If retargeting takes longer than the schedule allows, stop and keep the Procedural_Animator gesture
    - _Requirements: 32.2, 32.3, 32.7_

  - [x]* 31.3 Implement the gesture router
    - Create `src/avatar/gesture-router.ts` discovering the clip module through `import.meta.glob('./clips/index.ts')` (empty when absent), and use a clip only when it is loaded, otherwise the procedural gesture
    - _Requirements: 32.4, 32.6_

  - [x]* 31.4 Write property test for gesture fallback
    - **Property 45: Gesture fallback without clips**
    - **Validates: Requirements 32.4, 32.6**

  - [x]* 31.5 Write the clip hand-off note
    - **What to test:** trigger wave, point, flick, celebrate, and shrug, then delete `src/avatar/clips/` and rebuild
    - **What you should see:** smoother motion with clips, and identical behaviour from the procedural gestures with the folder removed
    - **Open on Quest:** `npm run dev`, then `https://<LAN-IP>:<port>/` in Quest Browser, or `adb reverse tcp:<port> tcp:<port>` and `https://localhost:<port>/`
    - _Requirements: 32.4, 32.6_

- [x] 33. Headset feedback fixes and HUD declutter [POST-MVD]
  - [x] 33.1 Run the MR session without the Quest boundary
    - The user reports that anchors and positions jump when stepping in and out of the Quest room-scale boundary. Passthrough MR does not need the boundary
    - Research from primary sources how to run `immersive-ar` without the boundary: Meta Quest Browser WebXR documentation for the reference space it documents as boundaryless in passthrough (expected `unbounded`, verify), and the IWSDK 1.1.0 typings for the reference-space option (`ProjectReferenceSpaceType` in `@iwsdk/core/dist/project/types.d.ts` already lists `'unbounded'`; confirm how `fallbackOrder` is applied by `World.create`). Cite the sources in the follow-up note
    - Set `iwsdk.config.json` `world.xr.referenceSpace` to `{ "type": "unbounded", "fallbackOrder": ["local-floor", "local", "viewer"] }` if the research confirms it, and log the granted reference space type once at session start in `src/xr/session.ts`
    - Handle the `XRReferenceSpace` `reset` event in `src/xr/session.ts` and forward it as a `space:reset` event on `AppEvents` (`src/app/events.ts`). Within 0.5 s: re-resolve anchored device positions from their anchors (`src/persistence/anchor-store.ts`, `src/domain/devices/restore.ts`), re-place the mock bulbs from the current head pose (`src/domain/devices/mock-bulb-layout.ts`, `src/ui/mock-bulbs.ts`), and recompute the idle home (`src/domain/placement.ts`)
    - Never let a localStorage-only position drift silently: on a reset, mark records without an anchor as approximate and list them under "Re-teach lights" (surfaced in the Lights tile in task 33.8; until then, log it and keep the existing re-teach action)
    - Keep the standing height from the floor-labelled plane (`src/xr/floor-tracker.ts`, Requirement 11.11) under every reference space type
    - Add unit tests in `tests/unit/` for the fallback to `local-floor` when `unbounded` is refused (fake session), and for the reset handler re-reading anchors, re-placing bulbs, recomputing the idle home, and flagging unanchored records
    - Append a dated follow-up note to `docs/spike-report.md`: what the documentation says, which reference space the headset granted, whether the boundary still appears, and whether positions stay stable when crossing the old boundary line
    - Run `npm run --if-present typecheck` and `npm test -- --run`
    - _Requirements: 33.1, 33.2, 33.3, 33.4, 33.5, 11.11, 12.10_

  - [x] 33.2 Hide the hand joint dots and gate the dev panels behind explicit queries
    - Add a pure `parseDevQuery(search)` in `src/domain/dev-query.ts` returning `{ hands, dev, handtest }`, each true only when the parameter equals `1`, with no dependence on `import.meta.env.DEV`
    - Render `src/xr/hand-skeleton.ts` only with `?hands=1`. Show `src/ui/dev-panel.ts` only with `?dev=1` and `src/ui/hand-test-panel.ts` only with `?handtest=1`, in DEV and production builds alike, so the dev server looks like production by default. Wire the flags in `src/main.ts` or `src/app/app.ts`. Keep `?fakehands` and `?perf=1` unchanged
    - Write the property test for Property 52 in `tests/property/` (fast-check, at least 100 runs, tagged **Feature: capri-spatial-companion, Property 52: Dev query flags are explicit**), and update any existing test that assumed the panels appear in DEV builds
    - Run `npm run --if-present typecheck` and `npm test -- --run`, and confirm with `browser_screenshot` that no joint dots or dev panels show without the queries
    - _Requirements: 33.6, 33.7, 33.8, 33.9, 33.10, 9.12_

  - [x] 33.3 Add a visible teach pointer and fix point capture landing at the hand
    - Root cause to fix in `src/domain/pointing/capture.ts`: `capturePoint` treats every Surface as a world-axis-aligned box and treats a ray that starts inside a box as a hit at the ray origin, and the global room mesh's box contains the user, so captures land at the hand
    - Change `capturePoint` to the order in the design (Headset feedback revisions, Teach pointer and capture): environment hit-test against the real room mesh first (`src/xr/hit-capture.ts`), then the nearest labelled plane box, then the 2.0 m fallback. Exclude the global or unlabelled room mesh and any box containing the head from box intersection, and never return a hit at or within `POINT_CAPTURE.minAlongRayM` (0.05 m, new constant in `src/config/constants.ts`) of the ray origin
    - Create `src/ui/teach-pointer.ts`: a thin ray from the dominant index fingertip (`indexTipSpaces`) and a reticle at the capture point, both with low-cost `MeshBasicMaterial`, updated in place every frame while the teach flow waits for a point, with no per-frame allocation. Show the reticle at the 2.0 m fallback together with the existing Nearer/Farther controls when nothing is hit
    - A dominant pinch places the anchor at the reticle position, not at the hand. Wire it in `src/ui/teach-controller.ts` and `src/app/device-registration.ts`
    - Write the property test for Property 48 in `tests/property/` (at least 100 runs, tagged **Feature: capri-spatial-companion, Property 48: Point capture never lands at the hand**), with generators that include a global mesh box and boxes containing the ray origin and the head. Update the existing capture tests for the new order
    - Run `npm run --if-present typecheck` and `npm test -- --run`, and confirm the ray and reticle in the runtime with `browser_screenshot`
    - _Requirements: 33.11, 33.12, 33.13, 33.14, 33.15, 33.16, 12.2, 12.3_

  - [x] 33.4 Remove the scripted Hermes workflow from Mock Mode
    - Remove the MockAgent from Mock Mode: `src/backends/select-backend.ts` returns no agent in Mock Mode, `src/backends/agent-slot.ts` reports `not_configured`, and the Hermes chip reads "Not configured" (`src/domain/settings/status.ts`, `src/domain/status-chips-model.ts`)
    - In `src/domain/contract/tier-router.ts` and `src/app/agent-wiring.ts`, answer Tier 2 requests (task phrases, typed chat) while Hermes is not connected with one short in-character line saying Hermes isn't connected and can be added on the setup page. Add the line to the Persona templates (`src/domain/persona/templates.ts`) within the 2-sentence limit
    - Remove the "Run my evening routine" entry from Quick_Actions (`src/domain/speech-lang/phrases.ts` quick-action table, `src/ui/panels/quick-actions.ts`). Keep the task phrases in the grammar so live Hermes still receives them
    - Delete `src/backends/mock/mock-agent.ts` and update or remove its tests (`tests/unit/tier2-wiring.test.ts`, `tests/unit/tier-router.test.ts`) and references (`src/domain/task-panel-view.ts`) cleanly. Keep the `AgentBackend` interface, `src/app/task-flow.ts`, and the Task_Panel for live Hermes
    - Update the Property 42 test for the not-connected line and add unit tests that Mock Mode has no agent and makes no Hermes request
    - Run `npm run --if-present typecheck` and `npm test -- --run`
    - _Requirements: 33.17, 33.18, 33.19, 33.20, 20.8, 20.9, 23.6, 23.8_

  - [x] 33.5 Fix Capri's floating hair
    - Investigate why the VRM spring-bone hair floats: spring bones initialised before the 0.6 m scale is applied (`src/avatar/avatar-fit.ts`), joints reset in the wrong order, gravity and stiffness interacting with the scaled root, `VRMUtils.combineSkeletons` or `removeUnnecessaryJoints` effects (`src/avatar/avatar-loader.ts`), the spring update order relative to `vrm.update(dt)` (`src/avatar/procedural-animator.ts`), and `dt` spikes
    - Fix the cause so the hair hangs naturally and settles (for example re-initialise the spring bone state after scaling and clamp the spring `dt`). If a proper fix is not quick, add `AVATAR_HAIR.freezeSpringBones` in `src/config/constants.ts` and hold the spring bones in the rest pose (hair static) as the fallback, and name the chosen route in the task completion note
    - Add a unit test with `tests/fixtures/test-vrm.ts` for the chosen route (spring state initialised after scaling, or no spring update while frozen)
    - Run `npm run --if-present typecheck` and `npm test -- --run`, and verify with IWER `browser_screenshot` captures before and after a head turn that the hair hangs down and settles
    - _Requirements: 33.21, 33.22, 29.3_

  - [x] 33.6 Combine the listening indicator and transcript into one bubble on Capri
    - Remove the floating mic orb (`src/ui/panels/mic-orb.ts` and its wiring in `src/app/talk-gesture.ts` and `src/ui/voice-ui.ts`). Push-to-talk stays the non-dominant hold-pinch gesture only
    - Replace the large transcript panel (`src/ui/panels/transcript.ts`) with `src/ui/transcript-bubble.ts`: one small bubble attached above Capri, visually distinct from her Speech_Bubble (`src/ui/speech-bubble.ts`). It shows a listening state (pulsing dots or waveform driven by the mic level) while the pinch is held, then the live partial and final transcript, then hides within 3 s after the result
    - Extend `src/domain/voice-ui-model.ts` with the bubble states and add a pure `src/domain/bubble-stack.ts` so the two bubbles stack or replace and never overlap. Both face the user
    - Show failure states (mic not allowed, voice loading) in the same bubble for 2.5 s
    - Write the property test for Property 53 in `tests/property/` (at least 100 runs, tagged **Feature: capri-spatial-companion, Property 53: Transcript_Bubble states and stacking**), and update the push-to-talk tests that referenced the mic orb
    - Run `npm run --if-present typecheck` and `npm test -- --run`, and confirm the bubble in the runtime with `browser_screenshot`
    - _Requirements: 33.23, 33.24, 33.25, 33.26, 33.27, 33.28, 15.6, 15.17_

  - [x] 33.7 Give Capri personal space and keep her inside the walls
    - Remove the outward push: replace `constrainIdlePosition` (annulus 1.0 to 1.5 m) in `src/domain/placement.ts` with `personalSpace`. When the user approaches she holds her spot, and only inside a comfort radius of about 0.5 m (`COMFORT_RADIUS_M` in `src/config/constants.ts`) does she step aside rather than back. Keep the gentle re-home only after she has been out of view for the existing timeout (`src/domain/follow.ts`)
    - Add `src/domain/room-bounds.ts` with `insideRoom` and `pullIntoRoom`: a candidate is accepted only when the ray from the head to it crosses no detected wall plane before reaching it and it lies inside the room mesh bounds; otherwise pull it in toward the head. Apply it to the idle home and every move, sit, and perch destination (`src/domain/destination-visibility.ts`, `src/domain/surfaces.ts`, `src/avatar/locomotion.ts`)
    - Keep the 0.9 m/s glide speed cap (`src/domain/glide.ts`)
    - Write the property tests for Property 47 and Property 49 in `tests/property/` (at least 100 runs each, tagged **Feature: capri-spatial-companion, Property 47: Personal space holds position and steps aside** and **Property 49: Destinations stay inside the room**), and retire the Property 4 annulus test
    - Run `npm run --if-present typecheck` and `npm test -- --run`
    - _Requirements: 33.29, 33.30, 33.31, 33.32, 33.33, 33.34, 11.8_

  - [x] 33.8 Add the wrist-summoned HUD menu and declutter the view
    - Remove from the always-visible view: the status chips (`src/ui/panels/status-chips-panel.ts`, `src/ui/status-chips.ts`), the Quick_Actions panel and its header (`src/ui/panels/quick-actions.ts`), the keyboard button, the "Teach me your lights" orb beside Capri (delete `src/ui/teach-orb.ts` and `src/domain/devices/teach-orb.ts` and their tests, in all modes), and the always-open My lights / device list panel (`src/ui/panels/device-list.ts` opens only from the Lights tile or the teach flow)
    - Add the wrist button: `src/domain/hud/palm-facing.ts` (palm normal within 45° of the head direction) and `src/ui/hud/wrist-button.ts`. When the non-dominant palm faces the user, a small glowing button appears on that wrist. Poking it with the dominant index fingertip opens or closes the HUD menu. Do not use a palm-up pinch, which Quest reserves for its system menu
    - Add `src/domain/hud/hud-model.ts` (pure state machine) and `src/ui/hud/hud-menu.ts`. The HUD is placed once in front of the user in the comfortable seated zone (new `hud` kind in `src/domain/ui-placement.ts`, not head-locked), registered as a pinch-aim UI rect (`src/domain/pointing/ui-aim.ts`), hand-operable by poke and ray-pinch, and auto-hides after 30 s without interaction or when a tile starts a flow
    - Tiles: Status (mode, Home Assistant, Hermes, voice chips), Lights (teach a light, re-teach, list of registered lights, including lights flagged approximate by task 33.1), Commands (filled in task 33.9), Ask Hermes and Give Hermes a task (filled in task 33.9), Close
    - Live Hermes Task_Panel and approval buttons still appear on their own when a task runs. The loading card and hand-lost panel are unchanged
    - Write the property test for Property 51 in `tests/property/` (at least 100 runs, tagged **Feature: capri-spatial-companion, Property 51: HUD toggling, fixed placement, and auto-hide**), extend the Property 46 test to the `hud` kind, and add unit tests for the palm-facing threshold
    - Run `npm run --if-present typecheck` and `npm test -- --run`, and confirm in the runtime with `browser_screenshot` that the default view is clear and the HUD opens from the wrist button
    - _Requirements: 33.35, 33.36, 33.37, 33.38, 33.39, 33.40, 33.41, 33.42, 33.43, 33.44, 33.45, 33.46, 33.47, 33.48, 8.1, 8.4, 8.5, 27.2, 27.3_

  - [x] 33.9 Build the Commands tile, switch to the system keyboard, and add Hermes access
    - (a) Rebuild Quick_Actions as the "Commands" tile in the HUD. Add a pure `buildCommandCatalog` in `src/domain/commands/command-catalog.ts` generated from `src/domain/speech-lang/phrases.ts` so it stays in sync, listing every command type the grammar supports, grouped: Lights (turn on/off, dim, brighten, set to <colour>, with deictic and named forms), Capri (come here, go away, sit on the desk/table/couch, perch, look at me, point at that, remember this as <name>, set a timer for <n> minutes), Hermes (ask, task). Each row shows the exact phrase to say and, where it needs no parameter, is tappable to run through `processQuickAction` / `processText` (`src/domain/speech-lang/process-text.ts`)
    - (b) Remove the custom Hand_Keyboard (`src/ui/hand-keyboard.ts`, `src/domain/keyboard-model.ts`, and their tests) and use the Meta Quest system keyboard. Research from Meta's Quest Browser WebXR docs how to show the system keyboard during an immersive session (for example focusing a DOM input element and `XRSession.isSystemKeyboardSupported`; verify) and record the finding as a follow-up note in `docs/spike-report.md`. Create `src/ui/system-keyboard.ts`, open it only on demand from the HUD, and route submitted text through `processText` exactly as typed text did. If the system keyboard is unsupported, hide the text-entry tiles and say so in the HUD
    - (c) Hermes access: the "Ask Hermes" tile (chat; reply shown as Capri's speech bubble) and the "Give Hermes a task" tile (long-running run through `src/app/task-flow.ts`; Task_Panel with steps and approvals) open the system keyboard. Add the spoken phrase "ask hermes" to the grammar (`phrases.ts`, `intent-parser.ts`, and `lexicon.ts` if a word is missing) so it opens the Ask Hermes prompt. When Hermes isn't connected the tiles show "Set up Hermes on the 2D page" and Capri says so in character
    - Update the setup page Hermes section (`src/ui/setup-page/`) with one plain sentence on what Hermes does in Capri
    - Write the property test for Property 50 in `tests/property/` (at least 100 runs, tagged **Feature: capri-spatial-companion, Property 50: Commands catalog matches the grammar**), update the Property 18 test to cover system keyboard text, and extend the grammar and parser tests (Properties 14 and 16) for "ask hermes"
    - Run `npm run --if-present typecheck` and `npm test -- --run`
    - _Requirements: 33.49, 33.50, 33.51, 33.52, 33.53, 33.54, 33.55, 33.56, 33.57, 33.58, 33.59, 15.2, 15.3, 20.1_

  - [x] 33.10 Update the docs for the new behaviour
    - Update `docs/demo-path.md`, `docs/demo-video-plan.md`, `docs/description.md`, `docs/submission-checklist.md`, `README.md`, and `docs/animation-clips.md` where affected: no mic orb, no teach orb, wrist HUD menu, Commands tile, system keyboard, no scripted Hermes routine in Mock Mode, Ask Hermes / Give Hermes a task, teach pointer, boundaryless session, and personal space
    - The Mock Mode demo path must no longer use "run my evening routine". Replace that beat with a Commands-tile or spatial beat
    - Run `npm run build` and `npm run check` so README links still resolve, and fix any broken link
    - _Requirements: 33.60, 33.61, 33.62, 28.5, 31.7_

- [x] 34. Headset round 2 fixes [POST-MVD]
  - [x] 34.1 Fix push-to-talk activating when the left hand leaves view
    - Bug: push-to-talk starts automatically when the non-dominant (left) hand disappears from sight and stays on until the hand returns. Find the root cause with evidence before changing code, and write the evidence (logged joint values, state transitions, frame counts) in the task completion note. Candidates to check: untracked joints read as zeros so the thumb-index distance is 0 and falls below the pinch threshold; `PinchTracker` or `HandState.pinching` staying true on tracking loss; the talk gesture (`src/app/talk-gesture.ts`) treating an untracked hand as pinching; the resume hand guard; the hand-lost monitor; the wrist-button palm gate (`src/domain/hud/palm-facing.ts`)
    - Fix it so that an untracked hand never counts as pinching, loss of tracking ends any active push-to-talk within 0.1 s (stop the microphone capture, discard the unfinished utterance, execute no command from it, hide the Transcript_Bubble), and regaining tracking does not start push-to-talk until a new pinch begins
    - Require a pinch to be held for at least 2 consecutive frames with the hand tracked and with plausible joint positions. Reject all-zero, NaN, and identical joint positions as untracked (a pure `isPlausibleHand` helper in `src/domain/` beside the pinch detector). Apply the same rule to the dominant hand
    - Add regression tests in `tests/unit/`: the exact left-hand-disappears sequence from the bug, tracking loss mid-push-to-talk, tracking return while the fingers are still close, all-zero joints, NaN joints, and identical joints
    - Write the property test for Property 54 in `tests/property/` (fast-check, at least 100 runs, tagged **Feature: capri-spatial-companion, Property 54: Untracked hands never pinch**) over generated tracking-loss and return sequences with random joint values: the hand never reports pinching while untracked, push-to-talk is inactive within 0.1 s of tracking loss, and no push-to-talk starts on return without a fresh pinch of at least 2 tracked frames
    - Verify in IWER by toggling the left-hand visibility with the IWER hand tools (`xr_set_device_state` or the matching `npx @iwsdk/cli xr` action), reading the push-to-talk state after the hand hides and after it returns, and confirming with `browser_screenshot` that no listening bubble appears
    - Run `npm run --if-present typecheck` and `npm test -- --run`
    - _Requirements: 34.1, 34.2, 34.3, 34.4, 34.5, 15.6_
  - [x] 34.2 Make voice lines relevant to the situation
    - Problem: library voice lines are picked from broad categories at random, so greetings, idle lines, and Hermes acknowledgements sometimes say things about lights or Hermes that do not fit
    - Audit `voice/voice-manifest.txt` and the Persona (`src/domain/persona/*`, `src/domain/speech/voice-manifest.ts`, the variant picker, `src/app/greeting.ts`, `src/app/personality.ts` for idle and ignored requests). Give every line one Situation_Tag, or split the categories by situation. Closed set: greeting, idle, ignored, light_ack, light_success, light_fail, toggle_tease, hermes_thinking, hermes_done, hermes_fail, timer, generic_error, plus one tag for any other Persona request kind that plays a library line (found by the audit, for example a spatial acknowledgement or a "repeat that" request)
    - Make each Persona request kind pick only from lines whose Situation_Tag matches. A line is self-contained and mentions a device, a light, or Hermes only in a situation about that subject. Remove or rewrite ambiguous lines. Keep 5 to 10 variants per used situation, at most 2 short sentences per line, playful, and never claiming an action before the result (the claims tags stay)
    - Update the manifest format, parser, and validator (`src/domain/speech/voice-manifest.ts`): reject a missing or unknown tag, a count outside 5 to 10, more than 2 sentences, and an off-subject mention. Keep the no-immediate-repeat rule, now per Situation_Tag
    - Add a unit test that scans every Persona request kind against the manifest: each kind maps to exactly one Situation_Tag with 5 to 10 lines, the greeting request selects only greeting lines, and the idle and ignored requests select only idle and ignored lines. Update Properties 23 and 25 in `tests/property/`, and write the property test for Property 55 (at least 100 runs, tagged **Feature: capri-spatial-companion, Property 55: Voice lines match their situation**)
    - Regenerate the audio with the existing dev script (`npm run voice`, Piper `en_US-kristin-medium`, see `docs/voice-engine.md`) including the loudness gain index, so the files under `public/voice/` are commit-ready. Delete files of removed lines, and list the new, changed, and deleted files in the completion note
    - Run `npm run --if-present typecheck` and `npm test -- --run`
    - _Requirements: 34.6, 34.7, 34.8, 34.9, 34.10, 34.11, 34.12, 34.13, 16.2, 16.3, 16.5, 16.12, 22.2, 22.7_
  - [x] 34.3 Polish the pre-AR web page, make the loading screen visible, and auto-switch to Live Mode
    - (a) Redesign `index.html` and the setup-page UI (`src/ui/setup-page/`) as a minimal, clean, modern dark page with no frameworks: the Capri title, a one-line pitch, a clear primary Enter AR button, a compact status row (voice model, microphone, mode), and the optional "Connect your own home" section tidy and collapsed by default. Use good spacing, typography, and contrast (at least 4.5:1), large touch and keyboard friendly inputs (at least 44 px), and a layout that works from 360 px to 1280 px for the Quest Browser 2D window and a phone
    - (b) Loading screen: the user does not see one. Find out why (the entry-page loading section and the in-session loading card from task 27.1: element hidden by CSS, shown after the work is done, covered by another element, removed before first paint, or never receiving progress) and record the cause in the completion note. Build the Loading_Screen: a full-page loading state with a progress bar that shows the combined fraction of the application, the avatar (VRM, about 11 MB), and the Voice_Library, with in-character copy, visible from first paint and faded out within 0.5 s at Minimum_Ready. Enable Enter AR at Minimum_Ready, never waiting for the Vosk model. Show the failure reason and a retry action when a load fails. The in-session loading card stays until Capri appears
    - Put the progress model in a pure module under `src/domain/` (weights, combined fraction, Minimum_Ready, failure), with unit tests
    - Verify with a throttled-network headless run (for example Playwright with Chromium network throttling, or the IWER browser tools with throttling) and screenshots at the start, mid-load, and after the fade, at 360 px and 1280 px widths. Attach the screenshot paths to the completion note
    - (c) Entering credentials auto-switches to Live Mode: saving a complete Home Assistant and/or Hermes credential set sets `liveRequested` automatically (remove the separate Live Mode switch, or make it derived from the saved credentials). Forget credentials returns to Mock Mode. The mode badge updates within 0.5 s. An incomplete credential set stays in Mock Mode and names the missing credential (`src/domain/settings/`, `src/persistence/`)
    - Write the property test for Property 56 in `tests/property/` (at least 100 runs, tagged **Feature: capri-spatial-companion, Property 56: Live mode follows credentials**), update the Property 38 test and the setup-page tests for the removed switch, and add unit tests for the badge update and the Loading_Screen states
    - Run `npm run --if-present typecheck` and `npm test -- --run`
    - _Requirements: 34.14, 34.15, 34.16, 34.17, 34.18, 34.19, 34.20, 34.21, 34.22, 34.23, 34.24, 24.9, 27.4, 23.11_
  - [x] 34.4 Fix and trim the spatial commands
    - (a) Bug: "sit on the desk" or "sit on the table" makes Capri say she can't hold the user or "pick a table or floor", and works only the first time in a session. Reproduce it in IWER with a fixed sequence (sit, come here, sit) and find the root cause with evidence. Check the surface store, `pickTable` and `pickSurface`, `sitTarget` and `perchTarget`, the `AvatarController` state after the first sit, the `planNavigation` 'unsuitable' reason, the walkable-top normal test, the room-bounds check added by task 33.7 (`src/domain/room-bounds.ts`), and posture release. Fix the root cause so repeated sit and come-here sequences keep working, and write the evidence in the completion note
    - (b) Remove redundant commands: "sit on the desk", "sit on the table", and "perch on the table" do the same thing. Keep one form for sitting on a table-class surface ("sit on the table", with "sit on the desk" accepted as an alias in the parser only if it adds nothing to the Vosk grammar fragments), so the Commands list shows one entry. Keep "sit on the couch" only if it works as a distinct surface. Drop "perch" as a separate command
    - (c) Audit every command in `src/domain/speech-lang/phrases.ts` and `src/domain/commands/command-catalog.ts` and remove commands with no real value, using these rules. Keep: lights (turn on or off that, named, dim, brighten, set to a colour), come here, go away, sit on the table, sit on the couch, look at me, point at that, remember this as a name, set a timer for N minutes, ask hermes. Remove anything duplicate or redundant, including built-in "remember this as" names that are not useful. Report the final command list in the completion note
    - Update the grammar, parser, resolver, catalog, dev panel buttons (`src/ui/dev-panel.ts`), and tests. Keep the low-confidence garble rule from Requirement 15.24 and its tests
    - Write the property test for Property 57 in `tests/property/` (at least 100 runs, tagged **Feature: capri-spatial-companion, Property 57: Repeated sit and come-here sequences succeed**) over generated command sequences and surface sets with at least one valid table-class surface. Update the Property 14, 16, 50, and 8 tests for the trimmed set
    - Run `npm run --if-present typecheck` and `npm test -- --run`, and confirm in IWER that sit, come here, sit works three times in a row
    - _Requirements: 34.25, 34.26, 34.27, 34.28, 34.29, 34.30, 34.31, 34.32, 34.33, 34.34, 11.2, 11.3, 11.7, 15.24_
  - [x] 34.5 Hermes backend: one path, one session, no timeout, reconnect, smaller context
    - (a) Single Ask Hermes path: free-form text sent to Hermes goes through one route that lets Hermes decide how to answer, with no separate chat and task modes. Use the runs endpoint (`POST /v1/runs` with the SSE event stream) for every request so Hermes can use tools and ask for approvals. Show the Task_Panel only when the run reports steps or an approval, not for a plain quick answer. When the run completes, Capri shows the final text in her Speech_Bubble (plain text trimmed at a word boundary to at most 280 characters, never chain of thought or `reasoning_content`). If the output is valid Response_Contract JSON, it still drives emotion, animation, and the gated action. Verify against `docs/hermes-integration.md` and the upstream source (cloned at `/tmp/hermes` if present, otherwise re-clone read-only) what the runs endpoint returns for a plain question, and note the finding. Keep the Persona override in the instructions
    - (b) Session continuity: keep all conversation in one Hermes session so context carries across messages. Generate one session id per page load and per AR launch with `crypto.randomUUID`, hold it in memory only, and send it on every request through the mechanism the upstream source verifies (the `X-Hermes-Session-Id` header and/or the run's `session_id` field; CORS allows `X-Hermes-Session-Id`). Never persist it. A refresh or a new AR launch starts a new session. Verify from the source that the server then continues the conversation instead of creating a new session per request, and send only the new user message if the server keeps the history
    - (c) No timeouts on Hermes replies: remove the chat and stream idle timeouts for Hermes runs (`src/backends/hermes/`). Keep a connect timeout for opening the request (15 s, a named constant in `src/config/constants.ts`) and the user-visible cancel. Keep reconnect-with-`last_seq` on dropped streams
    - (d) Connection state and reconnect: a slow or long reply never flips the Hermes connection to failed. Only authentication, network, or CORS failures at the health check or the connection test do. Re-test the connection automatically on session start, before each send when the state is failed, and every 30 s while the state is failed and the page is visible, so a Hermes that comes back up reconnects without a page reload. The 2D page status and the HUD chip reflect each change within 0.5 s. Put the connection state machine in a pure module under `src/domain/` with an injectable clock
    - (e) Smaller context: drop raw positions, Surfaces, and the avatar block from what is sent. Send only a short text note (at most 1024 characters): the pointed device name, when there is one, and the registered device names with their on or off state. Update the spatial-context builder (`src/domain/contract/`), the prompt, the tests, and the design property for the Spatial_Context (now: bounded, no coordinates, no secrets)
    - Do not touch the HUD tiles or the voice-loop UI wiring beyond what is needed (task 34.6 does that)
    - Write the property tests in `tests/property/` (at least 100 runs each): Property 58 (**Feature: capri-spatial-companion, Property 58: One Hermes session per page load**: every request of a page load carries the same id, the id is absent from storage and URL, a new page load yields a different id, and only the new user message is sent), Property 59 (**Property 59: Slow replies never fail the connection**: over generated timelines of slow replies, dropped streams, health results, and ticks, the state becomes failed only after an auth, network, or CORS failure, and re-tests follow the 30 s schedule), and Property 60 (**Property 60: Spatial context is bounded text without coordinates**), and update the Property 40, 42, and 43 tests
    - Run `npm run --if-present typecheck` and `npm test -- --run`
    - _Requirements: 34.35, 34.36, 34.37, 34.38, 34.39, 34.40, 34.41, 34.42, 34.43, 34.44, 34.45, 34.46, 34.47, 34.48, 34.49, 34.50, 34.51, 34.52, 34.53, 34.54, 20.2, 20.5, 20.6, 20.7, 19.7_
  - [x] 34.6 HUD simplification, single Hermes entry, thinking indicator
    - (a) HUD tiles become Status, Lights, Commands, Ask Hermes, and Close (`src/domain/hud/hud-model.ts`, `src/ui/hud/hud-menu.ts`). Remove "Give Hermes a task", the Commands tile's Type button, and the Hermes section and sample commands from the Commands list, which keeps the Lights and Capri commands only
    - (b) Ask Hermes (the tile or the spoken "ask hermes") is the only way to reach Hermes. It opens the Quest system keyboard (`src/ui/system-keyboard.ts`) and sends the text through the task 34.5 path. Free-form chat phrases, typed text elsewhere, and task phrases no longer route to Hermes: remove chat and task routing to Hermes from the tier router (`src/domain/contract/tier-router.ts`) and the grammar, except "ask hermes", and answer them with the Tier_1 fallback line. When Hermes is not connected, the tile shows "Set up Hermes on the 2D page" and Capri says the not-connected line. Remove the now-unused text entry for Capri commands
    - (c) "hi", "hello", "hey capri", and similar greetings must not go to Hermes. Handle them locally with a greeting-situation voice line (task 34.2) and a wave animation, and add the phrases to the grammar and the parser
    - (d) Thinking indicator: while a Hermes request is pending, show a small subtle indicator above Capri (`src/ui/thinking-indicator.ts`: three pulsing dots, unlit `MeshBasicMaterial`, updated in place with no per-frame allocation). It stacks with the transcript and speech bubbles through `src/domain/bubble-stack.ts` without overlap. The HUD Ask Hermes tile shows Cancel while a request is pending, and Cancel aborts the request. The indicator disappears within 0.5 s on a reply, a failure, or a cancel
    - Write the property tests in `tests/property/` (at least 100 runs each): Property 61 (**Feature: capri-spatial-companion, Property 61: Hermes is reached only through Ask Hermes**: over generated phrases, greetings, task phrases, and chat text, Hermes receives a request only from the Ask Hermes entry, and greetings play a greeting-situation line and send nothing) and Property 62 (**Property 62: HUD tiles and thinking indicator**: the tile set is exactly Status, Lights, Commands, Ask Hermes, and Close, the indicator shows exactly while a request is pending, and its rectangle never overlaps the other bubbles). Update the Property 42, 50, 51, and 53 tests and the grammar tests for the removed chat and task phrases
    - Run `npm run --if-present typecheck` and `npm test -- --run`, and confirm the indicator and the tiles in the runtime with `browser_screenshot`
    - _Requirements: 34.55, 34.56, 34.57, 34.58, 34.59, 34.60, 34.61, 34.62, 34.63, 34.64, 34.65, 33.57_
  - [x] 34.7 Update docs for round 2
    - Update `README.md`, `docs/demo-path.md`, `docs/demo-video-plan.md`, `docs/submission.md`, `docs/submission-checklist.md`, `docs/hermes-integration.md`, `docs/voice-engine.md`, `docs/comfort-check.md`, and `docs/animation-clips.md` where affected: the single Ask Hermes entry, one session per page load, no reply timeout, reconnect, the reduced context, the HUD tiles, the command list changes, situational voice lines, the pre-AR page and the Live Mode auto-switch, and the push-to-talk fix
    - Run `npm run build` and `npm run check` so every smoke check passes and the README links resolve
    - Update the commit list in `docs/submission-checklist.md` with the new, modified, and deleted files and the `git add -A` commands
    - _Requirements: 34.66, 34.67, 34.68_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVD. The OPTIONAL group (task 31) contains only optional sub-tasks and is cut first.
- The repository scaffold in task 1.2 is spike preparation. Step 1 (task 3) builds on it, and the Spike items themselves finish before Step 1 begins (Requirement 1.1).
- Tasks 1 to 20 are the MVD. Task 20 marks the MVD cut-line. Tasks 21 to 30 are Post-MVD. Task 32 (demo fixes) is Post-MVD, runs after task 29.3, and finishes before any task 31 sub-task starts. Tasks 32.1, 32.2, and 32.3 share one wave but all edit `docs/demo-path.md`, and 32.1 and 32.3 both edit `docs/demo-video-plan.md`. Each sub-task edits only the lines it names in those files, re-reads the file just before editing, and leaves the other sub-tasks' lines untouched.
- Task 33 (headset feedback fixes and HUD declutter) is Post-MVD and runs after every earlier wave, including the OPTIONAL task 31 waves. Its five waves are fixed: 33.1 to 33.5, then 33.6 and 33.7, then 33.8, then 33.9, then 33.10. Sub-tasks in one wave may touch the same shared files (`src/config/constants.ts`, `src/app/app.ts`, `src/main.ts`, `docs/spike-report.md`). Each sub-task edits only the lines it needs, re-reads the file just before editing, and leaves the other sub-tasks' lines untouched. Superseded criteria are kept in `requirements.md` and marked with the Requirement 33 criteria that replace them.
- Task 34 (headset round 2 fixes) is Post-MVD and runs after every earlier wave, including task 33. Its three waves are fixed: 34.1 to 34.4, then 34.5 and 34.6, then 34.7. Sub-tasks in one wave may touch the same shared files (`src/config/constants.ts`, `src/app/app.ts`, `src/main.ts`, `src/domain/persona/templates.ts`, `src/domain/speech-lang/phrases.ts`). Each sub-task edits only the lines it needs, re-reads the file just before editing, and leaves the other sub-tasks' lines untouched. Task 34.6 uses the greeting lines from task 34.2 and the Hermes path from task 34.5. Superseded criteria are kept in `requirements.md` and marked with the Requirement 34 criteria that replace them. All task 34 sub-tasks are required.
- Mock Mode (task 17) is built right after Step 7 (task 15), per Requirement 7.1. The mock home reducer is created earlier in task 9.1 so the teach flow and voice loop have a backend, and it is reused unchanged.
- Gate H (tasks 21.1 to 21.3) must finish before any live Hermes client code (task 21.10). The scripted Hermes task in task 19 uses no real Hermes surface.
- Each hand-off note tells the user what to test, what they should see, and how to open the build on the Quest. It never blocks the next task. The dev server is started with `npm run dev` outside the agent's foreground shell.
- The agent stops and waits only for a Milestone 0 failure confirmation (tasks 1.5 to 1.9), Gate H (task 21.2), or a specific missing input (voice engine in 13.1, custom subdomain and Vercel domain verification in 19.6, Home Assistant details in 25.10, Hermes details in 21.2).
- Property tests validate universal correctness properties from the design. Unit tests validate specific examples and edge cases.
- Each task references specific requirements for traceability.

## Task Dependency Graph

```json
{
  "waves": [
    {"id": 0, "tasks": ["1.1"]},
    {"id": 1, "tasks": ["1.2"]},
    {"id": 2, "tasks": ["1.3"]},
    {"id": 3, "tasks": ["1.4", "1.5"]},
    {"id": 4, "tasks": ["1.6"]},
    {"id": 5, "tasks": ["1.7"]},
    {"id": 6, "tasks": ["1.8"]},
    {"id": 7, "tasks": ["1.9"]},
    {"id": 8, "tasks": ["1.10"]},
    {"id": 9, "tasks": ["3.1"]},
    {"id": 10, "tasks": ["3.2"]},
    {"id": 11, "tasks": ["3.3", "3.4"]},
    {"id": 12, "tasks": ["3.5"]},
    {"id": 13, "tasks": ["3.6"]},
    {"id": 14, "tasks": ["3.7"]},
    {"id": 15, "tasks": ["5.1", "5.2"]},
    {"id": 16, "tasks": ["5.3", "5.6", "5.7", "5.8", "5.10"]},
    {"id": 17, "tasks": ["5.4", "5.5", "5.9"]},
    {"id": 18, "tasks": ["5.11"]},
    {"id": 19, "tasks": ["7.1", "7.2"]},
    {"id": 20, "tasks": ["7.3", "7.4", "7.5", "7.6", "7.7", "7.8"]},
    {"id": 21, "tasks": ["7.9"]},
    {"id": 22, "tasks": ["7.10"]},
    {"id": 23, "tasks": ["9.1", "9.2"]},
    {"id": 24, "tasks": ["9.3", "9.5"]},
    {"id": 25, "tasks": ["9.4", "9.6", "9.7"]},
    {"id": 26, "tasks": ["9.8", "9.9"]},
    {"id": 27, "tasks": ["11.1", "11.6"]},
    {"id": 28, "tasks": ["11.2", "11.3"]},
    {"id": 29, "tasks": ["11.4", "11.5", "11.7"]},
    {"id": 30, "tasks": ["13.1"]},
    {"id": 31, "tasks": ["13.2", "13.11", "13.14"]},
    {"id": 32, "tasks": ["13.3", "13.4", "13.5", "13.6", "13.7", "13.12", "13.13", "13.15", "13.16", "13.17", "13.18", "13.19", "13.20", "13.21"]},
    {"id": 33, "tasks": ["13.8", "13.9", "13.10", "13.22", "13.23"]},
    {"id": 34, "tasks": ["13.24", "13.25"]},
    {"id": 35, "tasks": ["13.26"]},
    {"id": 36, "tasks": ["15.1", "15.3", "15.6", "15.7"]},
    {"id": 37, "tasks": ["15.2", "15.4", "15.5"]},
    {"id": 38, "tasks": ["15.8"]},
    {"id": 39, "tasks": ["17.1"]},
    {"id": 40, "tasks": ["17.2", "17.3", "17.4", "17.5"]},
    {"id": 41, "tasks": ["17.6"]},
    {"id": 42, "tasks": ["17.7"]},
    {"id": 43, "tasks": ["19.1", "19.2"]},
    {"id": 44, "tasks": ["19.3", "19.4", "19.5"]},
    {"id": 45, "tasks": ["19.6"]},
    {"id": 46, "tasks": ["21.1"]},
    {"id": 47, "tasks": ["21.2"]},
    {"id": 48, "tasks": ["21.3"]},
    {"id": 49, "tasks": ["21.4", "21.8"]},
    {"id": 50, "tasks": ["21.5", "21.6", "21.7", "21.9", "21.10"]},
    {"id": 51, "tasks": ["21.11", "21.12"]},
    {"id": 52, "tasks": ["23.1", "23.3"]},
    {"id": 53, "tasks": ["23.2", "23.4"]},
    {"id": 54, "tasks": ["25.1"]},
    {"id": 55, "tasks": ["25.2", "25.5"]},
    {"id": 56, "tasks": ["25.3", "25.4", "25.6", "25.7", "25.8", "25.9"]},
    {"id": 57, "tasks": ["25.10", "25.12"]},
    {"id": 58, "tasks": ["25.11"]},
    {"id": 59, "tasks": ["27.1", "27.7"]},
    {"id": 60, "tasks": ["27.2"]},
    {"id": 61, "tasks": ["27.3", "27.9"]},
    {"id": 62, "tasks": ["27.6", "27.8"]},
    {"id": 63, "tasks": ["27.4"]},
    {"id": 64, "tasks": ["27.5", "29.1", "29.2"]},
    {"id": 65, "tasks": ["29.3"]},
    {"id": 66, "tasks": ["32.1", "32.2", "32.3"]},
    {"id": 67, "tasks": ["32.4"]},
    {"id": 68, "tasks": ["31.1"]},
    {"id": 69, "tasks": ["31.2"]},
    {"id": 70, "tasks": ["31.3"]},
    {"id": 71, "tasks": ["31.4", "31.5"]},
    {"id": 72, "tasks": ["33.1", "33.2", "33.3", "33.4", "33.5"]},
    {"id": 73, "tasks": ["33.6", "33.7"]},
    {"id": 74, "tasks": ["33.8"]},
    {"id": 75, "tasks": ["33.9"]},
    {"id": 76, "tasks": ["33.10"]},
    {"id": 77, "tasks": ["34.1", "34.2", "34.3", "34.4"]},
    {"id": 78, "tasks": ["34.5", "34.6"]},
    {"id": 79, "tasks": ["34.7"]}
  ]
}
```

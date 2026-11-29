# Shot Cam / Ludo Arc — working notes

Notes from the planning conversation, so a new session can pick up where this
one left off. Written 2026-11-26, updated 2026-11-29. Figures marked "estimate" were not measured;
prices should be re-checked before relying on them.

## What exists today (web, branch `shot-cam`)

Shot Cam is a screen at `/shot-cam` in this app. A player props up a phone,
the app finds the rim and the court, and the camera tracks a shooting drill.
Updated 2026-11-29.

- **Drills:** Baylor Shooting (5-minute countdown), 20 Free Throws (ends after
  20 shots), 90 Seconds (countdown). A ball in the air at the buzzer counts.
- **Rim:** found automatically (`rimfind.ts`): orange-red flat blobs, ranked by
  the net detail under them, centre and width tightened from the net. Falls
  back to "touch near the hoop", then to marking two edges by hand under a
  magnifier. A close-up with nudge buttons confirms it.
- **Make/miss** (`detector.ts`): background subtraction in a small crop around
  the rim. A falling ball arms a shot. Make rule A: the net box under the rim
  fills and stays filled. Make rule B (for nets with no contrast, e.g. white
  net on a white curtain): the ball drops into the rim at speed, is seen
  inside the net, and comes out underneath. Otherwise a miss.
- **Shot arcs and release** (`flight.ts`): low-res whole-frame motion blobs are
  remembered for ~3.5 s; when a shot reaches the rim the ball is traced
  backwards to the release and trimmed to the part that fits one arc. If the
  trace stops short, the arc is extended back until it reaches a player.
- **Shot location:** MediaPipe Pose finds the shooter's feet near the release
  (`pose.ts`); a fitted camera maps feet to court feet (`geometry.ts`).
- **Court** (`geometry.ts`): the app fits a real camera (focal length, position,
  tilt) with soft expectations: phone level, 2-9 ft high, phone-lens focal
  length. Inputs are the rim (10 ft above the basket spot), four lane corners
  and spots along the 3-point line. `findCourt` makes an automatic first guess
  by trying thousands of believable cameras and keeping the one whose drawn
  arc and lane land on painted lines; the player confirms, drags dots, or
  marks by hand (press-slide-release under a magnifier).
- **Live view:** full screen, 5-second countdown, X to stop (top left), drill
  name + start date/time (top left), shot chart with O/X (top right), Ludo Arc
  badge (bottom left), makes/attempts/clock (bottom right), shot arcs.
- **Review:** flip wrong calls, section percentages drawn on the court and
  coloured blue (cold) to hot orange against `ZONE_BENCHMARK`, O/X chart,
  video playback, and a Diagnostics block with what the tracker saw.
- **Video:** recorded on the device with overlays burned in; never uploaded.
  The player taps "Save video to this device" (share sheet on phones).
- **Data:** table `shot_cam_sessions` (migration 014, already applied to the
  Ludolytics Supabase project). Per-shot data, including court x/y, is in the
  `shots` JSON column. Practice Stats tables are not touched.
- **Test scripts:** `scripts/testShotCam.ts` (make/miss on a video) and
  `scripts/testShotLoc.ts` (release tracing). Add `?debug` to the page address
  for tracking logs in the browser console.

### What real-phone testing showed (iPhone, Safari, school gym)

- Attempts register on the iPhone; recording with overlays works.
- Makes were not counted in the school gym (white net against a white
  curtain); rule B was added for this but is untested there.
- Marking a rim or lane corners by finger on a phone is too imprecise; this
  drove automatic rim finding, the magnifier, and the camera-model court fit.
- From a camera nearly behind the shooter, drawn arcs were wrong (the ball's
  path is almost vertical in the picture), though shots were still placed.
- A recorded video run through the app tracked well, but the rim finder missed
  on it (cause unknown; possibly washed-out HDR colour).
- The automatic court guess is approximate: close in one test gym, wrong on
  the only frame available from the school gym (a screenshot with overlays).

### Known limits

- No plain (overlay-free) footage from the school gym has been available, so
  nothing has been tuned on it.
- Shot placement is good to roughly 2-3 feet with careful court marking; shots
  near a section boundary can land in the neighbouring section.
- iPhone Safari cannot be forced to landscape or true full screen.
- The Vercel preview has no Supabase keys, so it cannot save workouts until
  the branch is merged to `main` or keys are added to the Preview environment.
- The existing `shooting_workouts` table (hand-entered HomeCourt numbers) is
  used by a different app, not this repository; Shot Cam does not write to it.

## Decisions made

- Web first; test with real players before deciding anything else.
- Stats are saved centrally; videos stay on the player's device.
- Own branding ("Ludo Arc"), not a copy of HomeCourt's look or drills.
- Section colours are judged per section against its benchmark, not on one
  fixed scale (coach may ask for fixed cut-offs later).

## What to learn from the first real tests

1. Makes/misses counted vs. what really happened.
2. How many shots could not be placed, and whether placed ones look right.
3. The "camera speed" number on the rim-marking screen.
4. Whether the saved video plays and saves to Photos on an iPhone.
5. Anything confusing or slow for a player working alone.

Record the same sessions on a second phone with the plain camera: footage
without overlays is the test set and, later, training data.

## Native iPhone app (started 2026-11-29)

Goal: best possible accuracy, plus release time, arc angle and form feedback.
The coach has a Mac, Xcode and an Apple Developer account. The project lives
on the Mac at `~/Desktop/ludo-arc-ios` (Desktop is local, not iCloud) and is
worked on from a Claude Code session on that Mac, because cloud sessions
cannot run Xcode.

### Brief for the session building it

- **App:** "Ludo Arc", iPhone only, iOS 17+, SwiftUI.
- **Sign-in:** the same email/password accounts as this web app, same Supabase
  project. Roles and the player link come from `profiles` (`role`,
  `player_id`); see `src/lib/auth.tsx`.
- **Saving:** insert into `shot_cam_sessions` exactly as
  `src/lib/shotcam/store.ts` does (columns in migration 014). A player saves
  for their own `player_id`; staff choose a player. Row-level security already
  enforces this.
- **Drills:** as in `src/lib/shotcam/drills.ts`.
- **Live screen:** landscape, full screen; overlays as listed above (X top
  left, drill + start date/time, shot chart top right, Ludo Arc badge bottom
  left, makes/attempts/clock bottom right, shot arcs, 5-second countdown).
  Marks are O for a make, X for a miss.
- **Review screen:** flip wrong calls; court coloured by section (blue cold to
  hot orange) with percentage and makes-attempts; In the paint / Mid range /
  3 point totals. Sections and benchmarks are in `src/lib/court.ts`.
- **Video:** recorded with overlays, saved to the player's Photos; not
  uploaded.
- **Branding:** Ludo Arc logo is `public/ludo-arc.png`. Do not copy HomeCourt's
  look. School (VES) branding stays out of the native app.
- **Tracking:** port the design, not the code. Prefer Apple's tools where they
  are better: Vision body pose for the shooter's feet, Vision trajectory
  detection or a Core ML ball/rim detector for the ball, AVFoundation at 60 fps
  with locked focus/exposure. The web logic worth keeping: the rim-relative
  make/miss state machine (both make rules), tracing the flight backwards from
  the rim, and the camera-model court fit in `geometry.ts`.
- **Wanted next:** release time (catch to release), arc angle, form feedback,
  and court/3-point-line detection with no marking by the player.

### Why native

Apple's Vision / Core ML run far faster than a browser (trained ball detector
at 60 fps, built-in trajectory and body-pose detection), camera control
(focus, exposure, lens, 60-120 fps), cheap overlay recording saved straight to
Photos, forced landscape and full screen.

### Stages (effort is working sessions; elapsed time depends on gym testing)

1. App shell: sign-in, drill picker, landscape camera, overlays, save to
   Photos, stats to Supabase. 1-2 sessions.
2. Tracking rebuilt on Vision: rim, make/miss, arcs, shooter location, court
   setup. 2-3 sessions plus testing.
3. Trained ball/rim detector (Core ML, Create ML on the Mac) from labelled
   footage of the school gym. 1-2 sessions; a week or two elapsed.
4. Release time, arc angle, then form feedback. 1-2 sessions each.
5. TestFlight for the team.

Rough timeline (estimate): first build players can try in 1-2 weeks; accurate
in 4-8 weeks if builds are tested every day or two.

Constraints: the phone camera cannot be seen remotely, so every accuracy fix
is a loop of gym test -> clip -> adjust. The simulator has no camera; the
camera screen needs a real iPhone. The one Android player needs the web
version kept alive. Source should live in a private repository.

## Costs (as discussed)

- Apple Developer: $99/year (already held). Mac and Xcode: already held.
- Supabase: free plan is enough while only stats are stored.
- Central video storage was considered and set aside. It would need Supabase
  Pro, about $25/month plus roughly $10/month for a second active project
  (from memory, unverified); 100 GB storage and 250 GB downloads included,
  about $0.021/GB storage beyond that (from search results).
- Video size: a 27-second test recording was 2.9 MB at 1280x720, suggesting
  about 30-35 MB per 5-minute drill (estimate).
- Tripods or phone mounts: about $15-30 each.
- The main cost is the coach's time testing in the gym and labelling footage.

## Before charging other teams

Not legal advice — a list of things to have checked.

- **Patents:** companies in this space, including HomeCourt's maker, hold
  patents on camera-based shot tracking. Have a patent attorney look first.
- **School policy:** check whether the employment agreement gives the school
  a claim on work done with school time, equipment or accounts.
- **Student privacy:** users are minors — privacy policy, parental consent
  for under-13s, school data agreements. On-device video helps.
- **Name:** check "Ludo Arc" is free to trademark.
- **Apple:** in-app subscriptions pay Apple 15% (small developers) or 30%;
  direct school invoicing has its own rules. Public listing means full review.
- **App changes:** multi-team accounts (a `teams` table with join codes
  exists; Shot Cam access rules assume one team), remove VES branding, add
  sign-up, billing and support, and train on footage from many gyms.

Suggested order: get it right for the home team; let two or three other
coaches use it free; settle the legal questions; then add accounts and billing.

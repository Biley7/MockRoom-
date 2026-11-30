# MockRoom AI — Hybrid Pitch & Interview Studio

**Hackathon:** #BuildHybridAI 2026

**Prepare privately. Pitch live. Improve intelligently.**

MockRoom AI is a desktop-first pitch preparation and interview practice studio for founders, hackathon participants, and students. It combines a private prep vault, a Gemini Live voice and camera practice room, and a structured debrief studio. Judge personas, slide analysis, live feedback, answer drills, and pitch history support realistic rehearsal and actionable improvement.

## The Problem

Pitch preparation can expose private business ideas and personal information when drafts and critiques are sent to a cloud service. Cloud-only workflows also add network latency and fail when connectivity is unavailable. Generic script feedback misses the live judgment, visual delivery, follow-up questions, and structured scoring needed for effective practice.

## The Solution

MockRoom AI uses a browser-first hybrid architecture:

- Chrome built-in AI supports private, on-device preparation where available.
- Firebase AI Logic provides cloud fallback and deep analysis.
- Gemini Live provides real-time voice, camera, and function-calling coaching.
- Guest sessions use browser localStorage; authenticated sessions use owner-scoped Firestore documents.

The UI reports actual inference source and latency rather than labeling cloud responses as local.

## Why Hybrid AI?

### On-device AI

MockRoom AI detects Chrome's `LanguageModel` Prompt API and attempts Gemini Nano 4 where supported. It is used for local pitch critique and for supported local-first drill evaluation.

Browser support, hardware, model availability, and the initial model download affect whether this path works. A browser may report `available`, `downloadable`, `downloading`, or `unavailable`. Downloadable or downloading states can require a network connection before local inference is ready.

### Cloud AI

Firebase AI Logic uses the `GoogleAIBackend` configured in `src/lib/firebase.ts`.

- **Gemini 3.5 Flash-Lite** is the Remote Config default for cloud fallback critique and drill operations.
- **Gemini 3.8 Flash** is the Remote Config default for the deep debrief audit.
- **Gemini 3.1 Flash Live Preview** is used by the separate Live API module for real-time voice and optional webcam sessions.

Model values are fetched through Remote Config when available and fall back to the defaults above. Gemini Live is always cloud-based and is blocked when strict local-only or offline mode is active.

### Trade-offs

| Requirement | On-device AI | Cloud AI |
|---|---|---|
| Local privacy | Strong when the SDK confirms `ON_DEVICE` execution | Sends permitted input to the configured cloud service |
| Offline resilience | Available only when the browser model is ready | Requires network connectivity |
| Live bidirectional voice | Not implemented locally | Gemini Live API |
| Webcam frames | Not implemented locally | Optional JPEG streaming in Live Pitch Room |
| Cloud usage | Avoids eligible cloud calls | Uses Firebase AI Logic cloud inference |
| Hardware dependency | Browser and device dependent | Network and Firebase service dependent |

## Three-Stage Workflow

### Stage 1 — Private Prep Vault

- Edit a pitch script and select a YC Partner, Hackathon Judge, or FAANG Interviewer.
- Upload or drag in a PNG or JPEG slide (up to 8 MB).
- Run a structured critique with clarity, hook strength, pacing, strengths, weaknesses, jargon flags, and a 15-second hook.
- Select strict local-only mode or local-first inference.
- View execution source, latency, and model metadata in the Telemetry HUD.

### Stage 2 — Live Pitch Room

- Start a Gemini Live voice conversation with the selected judge persona.
- Provide the pitch script and improved hook as context.
- Enable the webcam to send JPEG frames approximately every two seconds.
- Accept real-time feedback through `log_pitch_feedback`.
- Receive live clarity, confidence, technical depth, and persuasion scores through `update_live_scores`.
- Live Pitch Room requires network connectivity and does not run in strict local-only mode.

### Stage 3 — Debrief Studio

- Generate a grounded deep audit from the script, prep critique, live events, live scores, and session notes.
- Review tough questions with hints and ideal answer structures.
- Drill with generated and starter questions using single-turn local-first inference.
- Save pitch history as an authenticated Firestore session or a guest localStorage session.
- View `synced`, `pending_sync`, or `cached_offline` status.

## Architecture

```text
                         MOCKROOM AI
                  Hybrid Pitch & Interview Studio
                               |
              +----------------+----------------+
              |                |                |
          PREP VAULT       LIVE PITCH ROOM    DEBRIEF STUDIO
              |                |                |
       Script + Slides     Voice + Webcam    Audit + Drills
              |                |                |
              +----------------+----------------+
                               |
                      HYBRID AI ROUTER
                               |
                 +-------------+-------------+
                 |                           |
          ON-DEVICE AI                  CLOUD AI
          Chrome LanguageModel          Firebase AI Logic
          Gemini Nano 4                 Google AI backend
                 |                           |
          Local Critique                Cloud Fallback
          Local-first Drills            Deep Audit
                                        Gemini Live API
                 |                           |
                 +-------------+-------------+
                               |
                       SESSION PERSISTENCE
                               |
                   +-----------+-----------+
                   |                       |
              Guest Storage           Firestore
              localStorage            Persistent Cache
                                      Cloud Sync
```

The Live API is called directly by `src/lib/liveCoach.ts`; it is separate from the single-turn hybrid router in `src/lib/hybridAI.ts`.

## Technology Stack

| Technology | Role |
|---|---|
| React 19 | Browser UI and stage navigation |
| TypeScript | Shared contracts and application type safety |
| Vite 8 | Development server and production build |
| Tailwind CSS v4 | Utility-first application styling |
| Firebase JavaScript SDK 13 | App, AI Logic, Auth, App Check, Firestore, and Remote Config |
| Firebase Authentication | Google and anonymous sign-in |
| Cloud Firestore | Authenticated pitch-session persistence and pending-write cache |
| Chrome LanguageModel Prompt API | Supported on-device critique and local-first operations |
| Gemini Live API | Real-time voice, webcam, feedback functions, and live score updates |
| Lucide React | Interface icons |
| Oxlint | Repository lint checks |

There is no custom Node.js or Python application backend. Firebase services are the serverless infrastructure.

## Prerequisites

- Node.js compatible with Vite 8 and the installed dependencies
- npm
- Google Chrome desktop with built-in AI support for on-device inference
- A Firebase project configured for Authentication, Firestore, App Check, AI Logic, and optional Remote Config
- A Firebase web app and Gemini Developer API access through Firebase AI Logic

### Chrome Built-in AI

Chrome's built-in AI model may require a supported desktop Chrome build, compatible hardware, and an initial model download. These flags may be present or required depending on the installed Chrome build:

- `chrome://flags/#optimization-guide-on-device-model`
- `chrome://flags/#prompt-api-for-gemini-nano`
- `chrome://flags/#prompt-api-multimodal-input`

They are not universal requirements for every Chrome release. Check availability in DevTools:

```javascript
await LanguageModel.availability();
```

Interpret `available`, `downloadable`, `downloading`, and `unavailable` according to the browser API. An initial model download requires network connectivity.

Official references:

- [Chrome built-in AI getting started](https://developer.chrome.com/docs/ai/get-started)
- [Prompt API documentation](https://developer.chrome.com/docs/ai/prompt-api)

## Local Setup

### 1. Clone the repository

```bash
git clone https://github.com/Biley7/MockRoom-
cd MockRoom-
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

```bash
cp .env.example .env.local
```

Set placeholders in `.env.local` using values from your Firebase web app configuration:

```text
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_APPCHECK_DEBUG_TOKEN=
```

The first six variables are required by `src/lib/firebase.ts`. The App Check debug-token variable is optional and development-only. Obtain Firebase web app settings from the Firebase Console. A Firebase client configuration is not a server secret, but it must not be mistaken for administrative credentials.

Never commit `.env.local` or publish a live App Check debug token.

### 4. Configure Firebase

Provision these services and settings in the Firebase Console:

- Google sign-in and anonymous authentication under Firebase Authentication
- A Firestore database
- Firebase AI Logic and Gemini Developer API access
- App Check provider configuration appropriate to your environment
- Remote Config parameters `cloud_fallback_model` and `deep_audit_model` (repository defaults are used if fetches fail)

The repository declares:

- Hosting and Firestore configuration in `firebase.json`
- Owner-only Firestore access in `firestore.rules`
- Default project ID `mockroom-hybrid-ai` in `.firebaserc`

Environment variables, Firebase Console provisioning, and repository deployment files are separate requirements. Adding `.env.local` does not provision Firebase services.

### 5. Run locally

```bash
npm run dev
```

Vite prints the authoritative local URL, normally `http://localhost:5173`.

### 6. Run checks

```bash
npm run lint
npm run build
```

The build generates `dist/index.html` and the assets used by Firebase Hosting.

## Hybrid Execution Modes

The single-turn router uses these modes:

- `ONLY_ON_DEVICE` — no cloud fallback. Used for pitch critique when strict local-only or offline mode is active.
- `PREFER_ON_DEVICE` — attempts on-device inference first, with cloud fallback only when eligible.
- `PREFER_IN_CLOUD` — prefers cloud inference for deep audit and can allow local fallback where supported.
- `ONLY_IN_CLOUD` — cloud-only execution, exposed by the audit API for explicit use.

Strict local-only mode must not silently fall back to cloud. The UI blocks Gemini Live in this mode. Cloud fallback and Live sessions require network access.

The requested mode is distinct from the actual response source. The app records `ON_DEVICE`, `IN_CLOUD`, or `UNKNOWN` from the SDK's `inferenceSource` metadata. Text or session content should be called local only when this metadata confirms on-device execution.

## Telemetry and Offline Behavior

The Telemetry HUD displays:

- Browser online/offline status
- Simulated offline mode
- Gemini Nano readiness
- Authentication status
- Requested execution mode and actual inference source
- Last inference latency
- Verified on-device and cloud call counters
- Recent inference activity

Firestore uses persistent local cache with multiple-tab support where available. If persistent cache initialization fails, the app falls back to normal Firestore initialization. Guest sessions are stored in `localStorage` at `mockroom_guest_sessions_v1`.

Firestore offline cache does not make every operation available offline. Live voice and deep audit require connectivity. Pending Firestore writes are surfaced as `pending_sync` and may synchronize when connectivity returns.

## Cost and Free-Tier Positioning

MockRoom AI is designed to be demonstrable with a $0-cost development setup where Firebase, browser, AI Logic, and Gemini free tiers or quotas permit. The repository does not add a paid third-party API or custom backend.

On-device operations can avoid eligible per-request cloud inference only after the browser model is ready and the SDK confirms local execution. Gemini Developer API availability, quota, Firebase plan limits, and provider terms can change. Live sessions and cloud audits consume cloud resources. Do not assume unlimited or permanently free cloud usage.

## Project Structure

```text
mockroom-ai/
├── public/
├── src/
│   ├── components/
│   │   ├── DebriefStudio.tsx
│   │   ├── LivePitchRoom.tsx
│   │   ├── PrepVault.tsx
│   │   └── TelemetryHUD.tsx
│   ├── lib/
│   │   ├── firebase.ts
│   │   ├── hybridAI.ts
│   │   ├── liveCoach.ts
│   │   └── sessions.ts
│   ├── types/
│   │   └── mockroom.ts
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
├── .env.example
├── .firebaserc
├── .gitignore
├── ARCHITECTURE.md
├── firebase.json
├── firestore.rules
├── LICENSE
├── package.json
├── README.md
├── vite.config.ts
└── index.html
```

## Firebase Hosting Deployment (Prepared, Not Yet Deployed)

This repository is prepared for Firebase Hosting:

- `firebase.json` serves Vite's `dist` directory.
- The SPA rewrite sends unmatched routes to `/index.html`.
- `firestore.rules` declares owner-only session access.
- `.firebaserc` selects `mockroom-hybrid-ai` as the default project.

When Firebase CLI access and project permissions are ready, a developer can run:

```bash
npm run build
firebase login
firebase deploy
```

Both commands that authenticate or deploy require Firebase CLI login and appropriate project permissions. Firebase deployment has not been performed as part of this repository preparation.

## Firestore Security

Authenticated pitch sessions are stored at:

```text
users/{uid}/sessions/{sessionId}
```

The current rules allow read and write only when `request.auth.uid == userId`. Unauthenticated users, users acting across another UID path, and direct access outside the owner path are not granted access. Guest sessions never use this Firestore path and remain in localStorage. No additional Firestore data path is intentionally granted public access.

## License

MockRoom AI is licensed under Apache-2.0. Copyright 2026 Binayak Roy. See [LICENSE](LICENSE) for the complete terms.

Contributions should preserve existing hybrid behavior and privacy boundaries, follow the repository's TypeScript and React patterns, and pass `npm run lint` and `npm run build` before submission. Third-party dependencies and assets retain their own licenses; they are not automatically covered by this project's Apache-2.0 license.

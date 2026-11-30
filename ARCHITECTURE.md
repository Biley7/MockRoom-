# MockRoom AI — Architecture Lock

**Project:** MockRoom AI | #BuildHybridAI 2026

**Status:** Phase 0 architecture established. Application implementation is intentionally not included in this phase.

## 1. Project Overview

MockRoom AI is a desktop-first pitch practice and interview simulation platform for students, founders, job candidates, and professional presenters. It provides a private place to prepare, practice live with an AI judge, and receive a detailed debrief after the session.

### Three-Stage Product Experience

1. **Prep Vault — private preparation**
   - Upload or paste pitch material.
   - Analyze slides and scripts.
   - Prepare flashcards and practice prompts.
   - Keep preparation private through on-device inference where supported.

2. **Live Pitch Room — interactive practice**
   - Select a judge persona.
   - Practice with microphone and optional webcam.
   - Receive low-latency coaching.
   - Log actionable feedback and update simulated scores.

3. **Debrief Studio — post-session analysis**
   - Review the transcript and score breakdown.
   - Receive detailed cloud-assisted recommendations.
   - Save and synchronize the session.
   - Continue from locally cached data while offline.

### Hybrid AI Rationale

MockRoom AI uses a hybrid local-and-cloud architecture to balance privacy, availability, latency, quality, and cost:

- **Local AI:** Chrome's built-in Gemini Nano 4 is used for private, offline-capable preparation and practice through Firebase AI Logic when the browser runtime exposes on-device support.
- **Cloud AI:** Firebase AI Logic uses the GoogleAIBackend for advanced cloud inference, live coaching, and deeper post-session analysis.
- **Privacy:** Local-only operations must not send content to the cloud.
- **Offline functionality:** Supported practice and cached session data remain usable without connectivity.
- **Low latency:** On-device inference and live interactions avoid unnecessary round trips where supported.
- **Zero-cost operation:** The application must use free-tier or client-side capabilities and must not introduce paid APIs, paid Firebase products, reCAPTCHA Enterprise, or third-party paid infrastructure.

No custom Node.js or Python backend is part of the architecture. Firebase services are the serverless infrastructure.

## 2. Target Platform and Technology Stack

| Layer | Technology |
|---|---|
| Platform | Desktop Chrome / PWA |
| Frontend | React 19 |
| Language | TypeScript |
| Build tool | Vite |
| Styling | Tailwind CSS v4 |
| Tailwind integration | `@tailwindcss/vite` |
| Icons | Lucide React |
| AI infrastructure | Firebase AI Logic |
| AI backend | `GoogleAIBackend` |
| Authentication | Firebase Auth |
| App protection | Firebase App Check |
| Database | Cloud Firestore |
| Configuration | Firebase Remote Config |
| Hosting | Firebase Hosting |

The implementation will use Firebase JS SDK v12+ modular imports.

Expected modules:

- `firebase/app`
- `firebase/ai`
- `firebase/app-check`
- `firebase/auth`
- `firebase/firestore`
- `firebase/remote-config`

The actual installed SDK version and API signatures must be verified before implementation. Do not rely on names or signatures until confirmed against the installed package and official Firebase skill documentation.

## 3. Locked Directory Blueprint

```text
mockroom-ai/
├── .env.local
├── .gitignore
├── ARCHITECTURE.md
├── firebase.json
├── package.json
├── vite.config.ts
├── index.html
│
└── src/
    ├── main.tsx
    ├── index.css
    ├── App.tsx
    │
    ├── types/
    │   └── mockroom.ts
    │
    ├── lib/
    │   ├── firebase.ts
    │   ├── hybridAI.ts
    │   └── liveCoach.ts
    │
    └── components/
        ├── TelemetryHUD.tsx
        ├── PrepVault.tsx
        ├── LivePitchRoom.tsx
        └── DebriefStudio.tsx
```

### File Responsibilities

- `src/types/mockroom.ts`: Shared strict TypeScript interfaces for stages, sessions, messages, inference results, telemetry, scores, and feedback.
- `src/lib/firebase.ts`: Centralized Firebase app initialization and exports for App Check, Auth, Firestore, Remote Config, and AI services.
- `src/lib/hybridAI.ts`: Single-turn local/cloud inference orchestration and actual inference-source telemetry.
- `src/lib/liveCoach.ts`: Live voice, webcam, function-calling, and real-time coaching orchestration.
- `src/components/TelemetryHUD.tsx`: Connectivity, inference, authentication, latency, and offline-state presentation.
- `src/components/PrepVault.tsx`: Stage 1 private preparation experience.
- `src/components/LivePitchRoom.tsx`: Stage 2 live pitch practice experience.
- `src/components/DebriefStudio.tsx`: Stage 3 post-session analysis and synchronization experience.
- `src/App.tsx`: Main application shell and stage navigation.
- `src/main.tsx`: React application entry point.
- `src/index.css`: Global styles and Tailwind integration.

### Architectural Boundaries

- Components own presentation and user interaction, not service initialization or inference policy.
- Shared contracts live in `types/mockroom.ts`.
- Firebase initialization is centralized in `lib/firebase.ts`.
- All single-turn inference decisions are centralized in `lib/hybridAI.ts`.
- Live media and function-calling behavior is centralized in `lib/liveCoach.ts`.
- Application logic must remain browser-only; no custom backend is allowed.

## 4. Hybrid AI Architecture

AI configuration names below are project configuration, not independently verified SDK compatibility. Model availability and API signatures must be checked in the installed Firebase SDK and official Firebase documentation during the relevant implementation phase.

### 4.1 Strict Local-Only

**Enum:** `InferenceMode.ONLY_ON_DEVICE`

**Purpose:**

- Private pitch preparation.
- Slide analysis.
- Offline practice.
- Flashcard drills.

**Expected local engine:** Chrome Gemini Nano 4.

No cloud fallback is permitted in this mode. If on-device inference is unavailable or fails, return an explicit local-unavailable state rather than silently calling the cloud.

### 4.2 Hybrid Local-First

**Enum:** `InferenceMode.PREFER_ON_DEVICE`

**Purpose:**

- Pitch script critique.
- Resume feedback.
- Multimodal slide analysis.

**Expected behavior:**

1. Attempt on-device inference first.
2. Fall back to the configured cloud model only when the operation is appropriate and on-device inference cannot satisfy it.
3. Capture the actual inference source from `result.response.inferenceSource` when exposed by the SDK.
4. Never falsely present a cloud response as on-device or an on-device response as cloud.

**Remote Config parameter:**

- `cloud_fallback_model = gemini-3.5-flash-lite`

### 4.3 Cloud-Preferred Deep Audit

**Enum:** `InferenceMode.PREFER_IN_CLOUD`

**Purpose:**

- Detailed post-pitch transcript analysis.
- Comprehensive evaluation.
- Final scoring and recommendations.

**Remote Config parameter:**

- `deep_audit_model = gemini-3.8-flash`

Where the installed runtime supports it, offline fallback may use Gemini Nano 4 for operations that the local runtime supports.

### 4.4 Expected Hybrid Behavior

- Local-only and hybrid calls must use single-turn generation; do not use `startChat` for local Gemini Nano inference.
- Text and JPEG/PNG inline image inputs may be used where the runtime supports them.
- Structured JSON output may be requested where supported and must be validated at the application boundary.
- Generation configuration must not pass `temperature`, `topK`, or `topP` for Gemini 3.x models.
- Browser user activation requirements must be respected before initializing or starting inference that depends on media or model access.
- Every hybrid inference call must be measured with `performance.now()`.
- The active engine, actual source, latency, and verified local execution count must be recorded in telemetry.

## 5. Firebase Architecture

### 5.1 Initialization Order

The intended initialization sequence is:

1. Load environment configuration names only; never place secret values in source control.
2. Initialize the Firebase App.
3. Configure App Check before making protected service calls.
4. Initialize Firebase AI.
5. Initialize Authentication.
6. Initialize Remote Config and apply safe defaults.
7. Fetch and activate Remote Config values.
8. Initialize Firestore with persistent local cache support where available.
9. Subscribe to authentication and connectivity state.

This sequence is an architectural contract. Exact function signatures remain subject to installed-SDK verification.

### 5.2 Firebase App Check

- Use a registered development debug token for local development.
- Set `(self as any).FIREBASE_APPCHECK_DEBUG_TOKEN` strictly before calling `initializeAppCheck()`.
- Use appropriate development attestation configuration.
- Never expose the debug token in source control or terminal output.
- Never introduce paid reCAPTCHA Enterprise or other paid attestation requirements.
- Production attestation and token handling must remain separate from debug configuration.

The installed Firebase SDK includes App Check providers and supports `initializeAppCheck`; provider availability and the exact implementation must still be verified.

### 5.3 Firebase Authentication

Authentication is designed to support:

- Google Sign-In.
- Anonymous Authentication.
- Guest access for frictionless judging.

Authentication state is exposed in the Telemetry HUD. Anonymous or guest sessions must be handled according to Firestore ownership rules and must not be confused with a verified account.

### 5.4 Cloud Firestore

- Use `persistentLocalCache()` where supported by the installed SDK.
- Enable offline-first session persistence.
- Store sessions under:
  `users/{uid}/sessions/{sessionId}`
- Writes must be ownership-scoped to the authenticated UID.
- Anonymous users may own temporary session data, but account linking and data continuity rules must be explicit.
- Server synchronization is provided by Firebase; the UI must surface cached, pending, or synchronized state.
- Firestore security rules are mandatory and must be provisioned and deployed during the implementation phase that introduces Firestore.

The installed SDK exposes persistent local cache APIs, but instance edition and database selection remain to be provisioned and verified.

### 5.5 Firebase Remote Config

- Fetch and activate model configuration.
- Provide safe defaults for all model parameters.
- Support dynamic cloud model selection without redeployment.
- Safe defaults must keep the application functional when fetches fail or the backend is offline.
- Configuration changes must not override explicit local-only restrictions.

### 5.6 Firebase AI Logic

- Use `GoogleAIBackend`.
- Centralize AI initialization in `lib/firebase.ts`.
- Centralize inference strategy in `lib/hybridAI.ts`.
- Separate local-only, local-first, and cloud-preferred paths.
- Verify service provisioning, SDK APIs, browser support, model availability, and billing posture before implementation.

## 6. Live Coaching Architecture

The live room is intended to provide:

- Live voice conversation.
- Webcam preview.
- JPEG frame streaming approximately every two seconds when webcam streaming is enabled.
- Judge persona selection.
- Microphone and camera controls.
- Real-time AI feedback.
- Function calling for structured coach actions.

### Required Tools

#### `log_pitch_feedback`

Expected fields:

- Timestamp.
- Feedback category.
- Actionable recommendation.

#### `update_live_scores`

Expected fields:

- Clarity.
- Confidence.
- Technical depth.

### Target Live Model

- Target model from project configuration: `gemini-3.1-flash-live-preview`

### Compatibility Decision

**OPEN ARCHITECTURAL DECISION:** The installed Firebase SDK has declarations for `getLiveGenerativeModel` and `LiveGenerativeModel` marked beta, so Live API classes are present in the current package. However, browser support, model availability, media APIs, tool signatures, session behavior, and Firebase service provisioning are not yet verified at runtime.

Before Phase 4 implementation:

1. Verify the installed SDK reference for the Live API.
2. Verify the target model with the current Firebase AI Logic model documentation.
3. Verify browser compatibility and user-activation behavior.
4. Confirm Function Calling signatures and media streaming behavior.
5. Mark unsupported behavior as `UNVERIFIED` or `REQUIRES VALIDATION`; do not assume it works.

## 7. Strict Technical Guardrails

1. App Check debug token assignment must happen before `initializeAppCheck()`.
2. Never pass `temperature`, `topK`, or `topP` into Gemini 3.x generation configurations.
3. Local Gemini Nano inference must use single-turn generation, not `startChat`.
4. AI model initialization and inference must respect browser user-activation requirements.
5. Support text and JPEG/PNG inline image inputs where the runtime supports them.
6. Use structured JSON output where supported.
7. Measure every hybrid inference call using `performance.now()`.
8. Capture the actual `result.response.inferenceSource` where exposed by the SDK.
9. Never falsely label a cloud call as on-device or vice versa.
10. Preserve offline functionality wherever the product architecture requires it.
11. Never silently introduce paid services.
12. Run `npm run build` after every implementation phase.
13. Do not modify source or configuration outside a phase's approved scope.
14. Do not expose environment values or secrets in logs, source, or reports.

## 8. Telemetry Architecture

The Telemetry HUD will expose:

- Browser connectivity: `ONLINE / OFFLINE`.
- Active inference engine.
- Inference source.
- Last inference latency in milliseconds.
- Running cloud calls saved counter.
- Authentication state.
- Offline simulation state.

The cloud-savings counter must count only verified on-device executions. Failed attempts, estimated savings, and unverified inference paths must not increment it.

Telemetry must distinguish:

- Requested mode.
- Actual inferred source.
- Verified source.
- Latency.
- Fallback reason.

## 9. Complete Development Roadmap

| Phase | Responsibility |
|---|---|
| 0 | Architecture Lock & Workspace Audit |
| 1 | Codebase Cleanup, Tailwind v4 & Shared Types |
| 2 | Firebase Foundation |
| 3 | Hybrid Text & Multimodal AI Engine |
| 4 | Live Voice & Camera Coach |
| 5 | Application Shell & Telemetry HUD |
| 6 | Stage 1 — Private Prep Vault |
| 7 | Stage 2 — Live Pitch Room |
| 8 | Stage 3 — Debrief & Firestore Sync |
| 9 | End-to-End QA, Deployment & Open-Source Release |
| 10 | Demo Video & Devpost Submission |

### Phase Deliverables

- **Phase 0:** Architectural contract, workspace audit, and this source-of-truth document.
- **Phase 1:** Clean codebase, Tailwind v4 integration, lint configuration, and shared types.
- **Phase 2:** Firebase App, App Check, Auth, Firestore, Remote Config, AI initialization, and environment setup.
- **Phase 3:** Verified local/cloud inference, multimodal inputs, fallback policy, and telemetry.
- **Phase 4:** Live voice, camera, real-time coaching, and Function Calling implementation.
- **Phase 5:** Application shell, navigation, stage layout, and Telemetry HUD.
- **Phase 6:** Private preparation features and local-first workflows.
- **Phase 7:** Full live pitch room and judge persona experience.
- **Phase 8:** Final audit, session persistence, synchronization, and debrief experience.
- **Phase 9:** End-to-end QA, Firebase Hosting deployment, release documentation, and open-source cleanup.
- **Phase 10:** Demo recording and hackathon submission artifacts.

Phases must be completed sequentially. Each implementation phase must be independently tested and built before the next phase begins.

## 10. Hackathon Judging Alignment

- **Technological implementation:** Firebase AI Logic, Auth, App Check, Firestore, Remote Config, and verified local/cloud inference form an integrated technical system.
- **Intentional hybrid AI usage:** Local-only, local-first, and cloud-preferred strategies are assigned to concrete user experiences based on privacy and capability needs.
- **Firebase ecosystem integration:** Firebase is the serverless backend for identity, protection, data, configuration, hosting, and AI.
- **Offline-first engineering:** Persistent Firestore cache and supported on-device inference reduce reliance on network connectivity.
- **Privacy-conscious design:** Private preparation remains on-device in strict local-only mode, and cloud fallback is explicit.
- **Professional UI/UX:** Desktop Chrome and PWA conventions, clear stage navigation, accessible controls, and consistent telemetry are central requirements.
- **Practical user impact:** The product supports repeatable pitch and interview practice for users who need immediate, private feedback.
- **Transparent local versus cloud execution:** Telemetry shows active engine, actual inference source, latency, connectivity, and verified local execution savings.

## 11. Workspace Audit Snapshot

This section records Phase 0 findings without changing the workspace:

- React 19, TypeScript, and Vite are configured.
- Vite currently has the React plugin enabled, but the Tailwind v4 Vite integration plugin is not present in `vite.config.ts`.
- Tailwind CSS v4 and `@tailwindcss/vite` are installed.
- Lucide React is installed.
- Oxlint is configured in `.oxlintrc.json` and `lint` is available.
- Firebase JS SDK 13.4.0 is installed, including AI, App Check, Auth, Firestore, and Remote Config modules.
- The current project is a Vite starter structure and does not yet match the locked application architecture.
- No `.env.local`, Firebase configuration file, or existing `ARCHITECTURE.md` was present at Phase 0 start.
- `*.local` in `.gitignore` protects `.env.local` if it is created with the conventional filename.
- No Firebase project has yet been selected or provisioned through this phase.

## 12. Open Compatibility and Setup Questions

Before implementation begins:

1. Create and populate `.env.local` only when Firebase project configuration is available.
2. Verify the exact Firebase project and selected Firestore edition.
3. Provision Firebase AI Logic with `npx -y firebase-tools@latest init ailogic`.
4. Register App Check provider configuration and a development-only debug token.
5. Confirm whether Chrome Gemini Nano 4 is available in the target desktop Chrome runtime.
6. Confirm the installed SDK model APIs and current supported cloud model names.
7. Verify Live API support and confirm `gemini-3.1-flash-live-preview`.
8. Confirm security-rule and account-linking behavior for Google, anonymous, and guest users.
9. Verify whether PWA/service-worker configuration is needed without weakening Firebase or AI behavior.

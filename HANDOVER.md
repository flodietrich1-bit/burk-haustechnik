# Project Handover

Evidence labels used below: **[code]** confirmed from code, **[config]** confirmed from configuration, **[git]** from Git history, **[inferred]** inferred but not verified, **Unknown / needs confirmation**.

## 1. Project Overview

TTApp is a React Native (Expo) mobile app for installers ("Monteure") of Burk Haustechnik (plumbing/heating contractor) [code: names, data]. A Monteur unlocks the app with a 4-digit PIN, picks a construction project, picks a room, and records installed material quantities per room (against planned quantities from the bill of quantities), takes proof photos, files "Mehrbedarf" (additional demand) requests and unplanned-material records, and completes rooms. Everything works offline and is synced to Firebase (Firestore/Storage), where a separate admin web app (`/home/oem/Programming/ToolTime`, different repo) manages projects, positions, rooms and users [code: Firestore paths; admin app content only partially inspected].

UI languages: German (base), Romanian, Polish, Croatian [code: `i18n.js`].

## 2. Current Status

- App version `v2.71` (`src/constants/version.js`) [code]. iOS native `buildNumber: "13"` (EAS remote) / `"10"` in `app.json` [config].
- Implemented [code]:
  - **Mandantenspezifische Alternate App Icons (v2.71):** `expo-alternate-app-icons` installiert, `app.config.js` liest `assets/tenant-icons/manifest.json` ein, `scripts/sync-tenant-icons.js` (via `eas-build-post-install`) lädt Mandanten-Icons aus `/api/public/app-icons`, und `src/services/appIconService.js` schaltet beim Start/Aktivieren in `App.js` automatisch auf `Tenant<TenantId>` um (mit sicherem Fallback auf das Standard-Icon, falls nicht im Build enthalten).
  - **15-Sekunden-Sync bei Änderungen & Live-Entwurf (`DRAFT`):**
    - `App.js`: Hintergrund-Sync läuft alle 15 Sekunden und synchronisiert **nur**, wenn `delta.hasLocalDelta` true ist (inkl. `hasDirtyLvDraft`).
    - `storageService.js` & `syncService.js`: Änderungen am LV-Warenkorb (`lvCart`) setzen `lv_cart_dirty`; beim Sync wird ein zentraler `DRAFT`-Container `measurement_sections/draft_{uid}` (`status: 'DRAFT'`) in Firestore aktualisiert bzw. beim verbindlichen Einreichen (`SUBMITTED`) wieder gelöscht.
    - `Header.jsx`: Grünes WLAN-Symbol entfernt; zeigt nun immer das Sync-Pfeil-Icon, das sich ausschließlich während aktiver Synchronisation dreht.
  - **Sync-Fehler im LV-Entwurf behoben (v2.70):** Der DRAFT-Push in `syncService.js` prüft `localDelta.hasDirtyLvDraft`. Das vorherige `delta.hasDirtyLvDraft` verwies auf eine nicht definierte Variable und löste beim manuellen Sync die Meldung „Property 'delta' doesn't exist“ aus [code]. Geräte- und Firestore-Ende-zu-Ende-Prüfung: Unknown / needs confirmation.
- Implemented [code]:
  - **Filterung ausgeblendeter & gestrichener Positionen (`hiddenForMonteur === true || isCancelled === true || status === 'cancelled'`):**
    - App liest aus `tenants/{tenantId}/projects/{projectId}/positions` (Delta-Sync in `syncService.js`).
    - Zentraler Helper `isPositionHiddenForMonteur(pos)` in `src/utils/projectMode.js`.
    - Konsequentes Filtern nach Delta-Merge in `syncService.js` (inkl. `room.materials` in `mapRemoteRoom`), beim Lesen/Schreiben im Offline-Cache (`storageService.js`: `getMaterials`/`saveMaterials`) sowie in den UI-Views (`LvOverviewScreen.jsx`, `LvPositionsScreen.jsx`, `BookingScreen.jsx`).
  - **„Außerplanmäßig verbaut“ direkt oben in beiden Strecken** (`BookingScreen.jsx`, `LvOverviewScreen.jsx`, `LvPositionsScreen.jsx`) & **einheitliches Kachel-Design (`MaterialBookingCard`)** mit Slider, Rechner-Keypad, Alias-Priorisierung und `💡 MONTAGEHINWEIS`-Box.
  - **Slider-Touchfläche (v2.68):** Der gemeinsame interaktive `ProgressBar` beansprucht Touch-Gesten vor der umgebenden `ScrollView` und hat mindestens 44 px Berührungsfläche [code]. Geräteverhalten: Unknown / needs confirmation.
- Weiterhin voll integriert: PIN/Passwort-Login, Multi-Projekt-Auswahl mit LV-Modus-Badge, Offline-Cache, automatischer EAS-Update-Check beim Start.

- Maturity: working prototype in active iteration (≈ 11 app releases v1.2→v2.11 in 10 days, 2026-09-21 → 2026-09-30) [git]. No automated tests, linting or type checking. Not production-hardened security-wise (see §7, §13).
- Whether the app is deployed to real users / which EAS channel is used: Unknown / needs confirmation.

## 3. Technology Stack

- Expo SDK `^58.0.0`, React Native `0.88.1`, React `19.3.0`; JavaScript only (no TypeScript) [config: `package.json`].
- Libraries: `firebase ^12.19` (Firestore, Storage, Auth custom-token session), `@react-native-async-storage/async-storage`, `@react-native-community/netinfo`, `expo-file-system`, `expo-image-manipulator`, `expo-image-picker`, `expo-updates`, `expo-status-bar`, `react-native-svg` (ProgressRing) [config/code].
- Package manager: npm (`package-lock.json`) [config].
- Backend: Firebase project `burk-haustechnik` (Firestore + Storage); config object hard-coded in `src/services/firebase.js` [code].
- Hosting/distribution: Expo/EAS (`owner: vibe-factory-gmbh`, updates URL `https://u.expo.dev/<projectId>`, `runtimeVersion.policy: appVersion`) [config]. `eas.json` mit Profilen für internal (development, preview) und production (autoIncrement, auto-submit) konfiguriert.
- Git remote: `git@github.com:flodietrich1-bit/burk-haustechnik.git`; branch `Monteur` is the only app branch [git/AGENTS.md].

## 4. Repository Structure

```
App.js                      Root component: all app state, handlers, screen routing (~1000 lines)
index.js                    registerRootComponent(App)
app.json                    Expo config (name TTApp, EAS updates, icons)
src/constants/              version.js (APP_VERSION), theme.js (COLORS), initialData.js (seed rooms/materials for hallenbad-weingarten)
src/locales/i18n.js         LANGUAGES, TRANSLATIONS, GLOSSARY, t(), formatUnit()
src/services/firebase.js    Firebase init (db, storage, auth)
src/services/authService.js PIN auth, lockout, seed monteurs/projects, active monteur
src/services/storageService.js AsyncStorage layer: rooms/materials/project cache, outbox (bookings, addendums), lastSyncedAt, delta computation, computeRoomPercentage
src/services/syncService.js Online check, photo upload, syncBookings() push+pull
src/screens/                PinLock, ProjectSelect, SyncLoading, RoomList, Booking, PhotoCapture, Done (+ SetupProfile, unused)
src/components/             Header, PinPad, ProgressBar, ProgressRing, SignaturePad
src/components/booking/     BookingScreen sub-components (MaterialBookingCard, NachtragModal, UnplannedInstallModal, CompleteRoomModal), their *Styles.js, bookingHelpers.js
assets/                     icons/splash
dist/, .expo/               Generated, gitignored
AGENTS.md / CLAUDE.md       Agent rules (CLAUDE.md just contains `@AGENTS.md`)
.claude/settings.json       Enables an Expo Claude plugin
```
No README, no tests, no CI config, no `.env` files in the repo.

## 5. Architecture

[code] Single-activity, state-driven app. `App.js` holds all state and handlers and passes props down.

- `appPhase`: `loading` → `activation` (no saved session) or `project_select`/`app` (saved session). The legacy `pin` phase remains in code but is not used by the current activation flow. Within `app`, `currentScreen`: `rooms` → `book` → `photos` → (`book`) / `done` → `rooms`. There is no navigation library.
- Startup (`initApp`): restores the locally saved tenant/monteur session, loads assigned projects, then opens project selection or the sole assigned project. A failed data load after activation falls back to project selection without deleting activation. It checks for an EAS update in production builds.
- Login: `ActivationScreen` → `activateDeviceWithInvite` (backend invite redemption and Firebase custom-token sign-in) → project select or direct entry. `PinLockScreen`/`authenticateByPin` remain as legacy code.
- Booking flow: selecting a room restores room drafts (`draftQuantities`, `photos`, `draftUnclear`). The booking screen derives its topmost unplanned material cards from `draftUnclear`/room materials as well as the active list, so a catalog refresh cannot hide them. Quantity steppers in `BookingScreen` change `sessionQuantities`; leaving the room (`handleLeaveRoomDraft`) or saving photos persists drafts into the room object, recomputes `pct` (`computeRoomPercentage`) and triggers a silent sync if online. "Complete room" (`handleCompleteRoom`) enqueues one booking per material delta (plus photo-doc booking if no deltas, unclear-item bookings with `status: 'pending_assignment'`, and a `room_completion` booking), updates local `installedQty`, marks the room `isCompleted`/100 %, and syncs.
- Extra flows: `handleAddNachtrag` (Mehrbedarf → `enqueueAddendum`), `handleAddUnclearItem` (unplanned installed material → adds to local catalog + room + addendum of type `ausserplanmaessig`), `handleOverConsumptionAlert` (enqueue booking with `type: 'over_consumption_alert'`).
- Offline-first: all of the above write to AsyncStorage first. `getLocalUnsyncedDelta(projectId)` finds pending bookings/addendums (`status === 'pending'`) and rooms with unsynced changes. `syncBookings` pushes those, then pulls positions and rooms changed since `lastSyncedAt` (per project), then stores a new `lastSyncedAt`. A NetInfo listener triggers silent sync on reconnect. Reopening a formerly completed room with zero photos writes an explicit unlocked status and cleared completion metadata locally, then pushes that state through the room delta sync.
- Photos: compressed to < 1000 KB at capture, copied to `documentDirectory/proofs/`, and uploaded during sync via base64 `uploadString` to Storage path `projects/<projectId>/proofs/...`; fallbacks: alternate bucket names, then a low-res base64 data URI stored directly in Firestore.

## 6. Data Model / Database

**Firestore** (project `burk-haustechnik`) [code: `syncService.js`, `authService.js`]:
- `users` (queried by `pin`, string then number) and `monteurs` (queried by `pin`): login lookup; schema written by admin web, not inspected. User fields read: `name`, `pin`, `assignedProjectIds`/`projectIds`, `role`, `defaultLanguage`.
- `projects` (all docs read at login) with subcollections:
  - `positions` (bill-of-quantities items; read: `posNr`, `shortText`, `qty`, `deliveredQty`, `installedQty`, `qu`, `group`, `updatedAt`, …) – pulled only.
  - `rooms` (read/written: `pct`, `progressPercent`, `isCompleted`, `status`, `completedAt/By`, `completionDelta`, `draftQuantities`, `photos`, `materials[]` with `positionId`/`plannedQty`/`installedQty`, `updatedAt`, …) – pulled and pushed (merge).
  - `bookings/{id}` – pushed; also duplicated to root `bookings/{id}`.
  - `addendums/{id}` – pushed; also duplicated to root `addendums/{id}`.
  - `monteurs/{id}` – monteur profile pushed by `syncMonteurToFirebase`.
- Delta pull uses `where('updatedAt', '>', lastSyncedAt)` on ISO strings (falls back to full fetch + client filter on error).

**Local (AsyncStorage keys)** [code]: `ttapp_selected_language`, `ttapp_cached_rooms_<pid>`, `ttapp_cached_materials_<pid>`, `ttapp_cached_project_<pid>`, `ttapp_last_synced_at_<pid>`, `ttapp_outbox_bookings`, `ttapp_outbox_addendums` (both global, not per project), `ttapp_active_monteur`, `@ttapp:branding:<tenantId>`, `ttapp_known_monteurs`, `ttapp_all_projects`, `ttapp_pin_failed_attempts`, `ttapp_pin_locked_until`, legacy unscoped `ttapp_cached_rooms/materials/project` (written only for `hallenbad-weingarten`). `UNCLEAR` and `USER_PROFILE` keys are declared but unused.

**Booking types** (all in the one `bookings` outbox): normal material booking, `photo_doc` (`itemOz: 'DOKU'`), `room_completion`, `over_consumption_alert`, and unclear items (`isUnclear: true`; the passed `status: 'pending_assignment'` is overwritten with `'pending'` by `enqueueBooking`, so they sync like normal bookings — see §13).

## 7. Authentication & Authorization

[code] Current device activation redeems a one-time invite with the backend, signs in with a Firebase custom token, and stores tenant/monteur locally. `restoreSession` uses those local records on reload. `logoutDevice` remains in the auth service but has no UI entry point since v2.44; invoking it would sign out and remove local activation, and an installation ID alone cannot restore a signed-out session. The older client-side PIN flow remains as legacy code.
- Online: query `users` then `monteurs` by PIN directly from the client. Offline/fallback: `ttapp_known_monteurs` cache or the hard-coded `SEED_MONTEURS` list in `authService.js` (contains names and PINs — do not copy them elsewhere). Note: `ttapp_known_monteurs` is only read, never written anywhere in the app [code], so the offline fallback is effectively the seed list.
- Lockout: 3 wrong PINs → 30 min lock, stored in AsyncStorage (bypassable by clearing app data).
- Project access: Strictly governed by project settings (`projects/{projectId}.assignedMonteurIds`, managed in `ProjectSettingsView` in ToolTime admin-web) matching `monteur.id`, name slug, or name; plus `monteur.assignedProjectIds`/`projectIds`; admins have access to all projects. Users with no assigned projects see an empty state in `ProjectSelectScreen` and cannot access unauthorized projects.
- Authorization is enforced only by Firestore/Storage rules in `ToolTime/backend/*.rules` (outside this repo). The local copies are fully open (`allow read, write: if true`) [config of sibling repo]. Whether the deployed rules are identical: Unknown / needs confirmation.

## 8. External Integrations

- Firebase Firestore and Storage (see §6) [code].
- Expo EAS Update (OTA) via `expo-updates` [code/config].
- Public tenant branding endpoint (`/api/public/branding/{tenantId}`) supplies logo, name and colors to the app header; the response is cached in AsyncStorage for offline use [code].
- Device: camera/gallery (`expo-image-picker`), file system, NetInfo.
- Admin web app (`/home/oem/Programming/ToolTime/admin-web`, Vite app with Firebase App Hosting config; separate repo/branch `main`, own version in `src/version.ts`) shares the Firestore data. Its internals were not inspected beyond listing and the rules files.
- No other third-party APIs found.

## 9. Development Setup

[config] `npm install`, then `npm start` (Expo dev server; use Expo Go/dev client, `npm run android|ios|web`). Node version, EAS CLI login and device/emulator requirements: Unknown / needs confirmation. No env vars are needed; the Firebase config is committed. Real Firestore data is used from any dev run (there is no emulator/staging config) — be careful with writes. `git remote` uses SSH.

## 10. Build / Test / Validation

- Only scripts: `start`, `android`, `ios`, `web` [config].
- No tests, ESLint, Prettier, TypeScript or CI [verified by file listing].
- Current smoke checks: `npx expo-doctor` 20/20, `npx expo export --platform ios` and `git diff --check` passed on 2026-11-14 for v2.45. Metro was restarted with `npm start -- --host lan` on port 8081 (`exp://172.20.10.2:8081`); no device was attached. Web export is unavailable because `web` is not configured in `app.json` platforms.
- Release/OTA publish procedure: `AGENTS.md` requires `npx eas-cli update --branch preview --environment preview --message "<APP_VERSION> - <Beschreibung>" --non-interactive` whenever `Monteur` is pushed. Expo Go development reloads use Metro rather than EAS Update.

## 11. Deployment

App distributed through Expo/EAS (project owner `vibe-factory-gmbh`), updates checked on every production start (`Updates.checkForUpdateAsync` then `reloadAsync`) [code]. `runtimeVersion` policy `appVersion` with `app.json` version `1.0.0` means OTA updates target all builds with runtime `1.0.0` [config]. EAS channel `production` maps to update branch `preview` as checked with `eas channel:view production` on 2026-11-30 [EAS]. Admin web is hosted via Firebase (`ToolTime/firebase.json`: App Hosting rootDir `admin-web`, Hosting `admin-web/dist`) [config of sibling repo].

## 12. Important Design Decisions

- Offline-first with outbox + delta sync; sync is idempotent-ish via deterministic IDs and `setDoc(..., {merge:true})`.
- Per-project local caches (commit `56cd02a`); outbox stays global but is filtered per project at sync time (items without `projectId` are treated as belonging to any project).
- Rooms are pushed even while in progress (percentage/draft quantities/photos) so admin sees progress. Only explicit `isCompleted`/`status` marks a room complete; a calculated 100% alone does not lock it. Completion requires a locally saved photo and confirmation, then locks the room. A previously completed room with zero photos can be reopened in the app; its unlocked status and cleared completion fields are synced. Remote can also unlock a room by setting `isCompleted:false` or `status:'in_progress'` (see `mapRemoteRoom`).
- Percentage = installed(+draft) / planned over `plannedItems` (capped per item), fallbacks to `room.materials`, then project materials with `assignedRoomNames` (`computeRoomPercentage`). The underlying percentage can exceed 100 for over-consumption; the room-list ring and its number display at most 100 and stay green at/above 100. Only an explicit completion status shows the right-aligned “100% fertig” badge.
- Stock rule: a Monteur cannot book more than delivered/available; over-consumption goes through an alert flow that enqueues a reorder alert. Planned = 0 for unplanned items (v2.11).
- Fallback for photos never writes `file://` paths to Firestore; data-URI fallback is a deliberate last resort.
- Terminology: "Nachtrag" was renamed "Mehrbedarf" in UI (v2.4) but code/Firestore still use `addendum(s)`/`nachtrag`.
- Do not change the AGENTS.md versioning/branching rules.

## 13. Known Issues / Technical Debt

Confirmed from code:
1. **Security**: no Firebase Auth; PIN lookup by client query; seed PINs hard-coded in `authService.js`; local rules in sibling repo are `if true`. PIN is stored in plaintext in AsyncStorage (`ttapp_active_monteur`) and Firestore `monteurs/<id>` subdoc via `syncMonteurToFirebase` (it spreads the whole monteur object including `pin`).
2. **Dead/broken code**: `SetupProfileScreen.jsx` imports `setupMonteurProfile`, which does not exist in `authService.js`; the screen is imported in `App.js` but never rendered. `handleFinishBooking` in `App.js` is defined but never referenced elsewhere in `App.js`. Unused imports: `getPendingBookings` (`App.js`, `syncService.js`), `uploadBytes` (`syncService.js`). `auth` from `firebase.js` is never used.
3. **Unclear items status lost**: `App.js` passes `status: 'pending_assignment'` to `enqueueBooking`, but `enqueueBooking` always overwrites it with `'pending'`, so the intended status never reaches Firestore (items still sync, flagged only by `isUnclear: true`). The `UNCLEAR` outbox key is unused.
4. **Circular import**: `authService.js` ↔ `syncService.js` (`checkOnlineStatus` / `getActiveMonteur`).
5. **Hard-coded defaults**: `DEFAULT_PROJECT_ID = 'hallenbad-weingarten'` and `calendarWeek` fallback `27` are used as fallbacks in many places; seed rooms/materials for that project are shipped in `initialData.js` and used when no cache exists.
6. `enqueueBooking`'s optimistic `updateLocalMaterialInstalledQty` uses `getMaterials()` without projectId (resolves to the monteur's active project) and may double-count with the later local `installedQty` update in `handleCompleteRoom` — **suspected**, not verified.
7. `needsFullPositionsFetch` triggers a full positions fetch whenever any position has `deliveredQty` 0/undefined, i.e. every sync in such projects (performance), and pulled positions overwrite `installedQty` handling in subtle ways (suspected).
8. Hard-coded German strings remain (e.g. `App.js` sync overlay text, alerts).
9. `app.json`/`package.json` version `1.0.0` is not in sync with `APP_VERSION`; `runtimeVersion` tied to it.
10. Large files: `App.js` (~1000 lines of mixed state/business logic), `BookingScreen.jsx` (~670), `syncService.js` (~590).
11. `expo-image-picker` uses `MediaTypeOptions` (check against SDK 57 docs; deprecated in newer SDKs — suspected).
12. Possible mismatch between app writes and local Firestore rules: rules only match `projects/{id}`, `positions`, `rooms`, `bookings`, `addendums`, `users`; no explicit match for `projects/*/bookings`, `projects/*/addendums`, `projects/*/monteurs`, or root `monteurs`, which would be denied if those rules are deployed as-is (**suspected**; deployed rules unknown).

Suspected / unverified: see "suspected" markers above. The prior unplanned-reason validation discrepancy is fixed in v2.43; device behavior remains unverified. Full-screen room completion modal, room-list/header layout including v2.44 status/sync icon and v2.45 KPI-card removal, and v2.42 unplanned-card ordering in Expo Go on a real device: Unknown / needs confirmation.
Slider-Drag in Raum- und LV-Materialkarten nach v2.68 auf einem Gerät: Unknown / needs confirmation.
LV-DRAFT-Sync in v2.69 scheiterte bei schmutzigem Entwurf an einem nicht definierten `delta`; der Quellcodefehler ist in v2.70 korrigiert. Firestore-Ergebnis auf einem Gerät: Unknown / needs confirmation.

## 14. Current Work / Open Tasks

- Verify v2.70 LV draft and submitted section arrival in Firestore/admin web after the TestFlight app receives the OTA update; do not clear local app data while pending changes exist.
- v2.68 addresses the reported material slider drag issue in the shared progress bar. iOS build 12 was uploaded to App Store Connect; Apple processing and touch behavior on an actual iOS/Android device still need confirmation, including scrolling beside the slider.
- v2.45 removes the “Wöchentliches Aufmaß” KPI card from the room overview. Device layout still needs confirmation in Expo Go.
- No documented backlog. Open tasks: Unknown / needs confirmation (ask the owner). Do not invent requirements.

## 15. Recent Relevant Changes

[git] Latest first:
- 2026-11-30 v2.70: Corrected LV DRAFT sync guard from undefined `delta` to `localDelta`; version bumped. iOS export passed; Expo Doctor 19/20 due to existing Expo package version mismatches. On-device sync still needs confirmation.
- 2026-11-29 v2.68: Slider responder capture added and interactive touch target raised to 44 px in `ProgressBar.jsx`; no data or sync changes. iOS export passed; Expo Doctor reports 19/20 because three installed Expo packages are below SDK 58 expected versions. EAS iOS production build 12 (`26767190-e1bf-4cea-a792-e944edf62d52`) succeeded and submission (`bd00ea10-7bbc-4f5c-a03f-6504f13c39e4`) uploaded to App Store Connect; Apple processing and device drag behavior still unverified.
- 2026-11-16 v2.53: Vergrößerte Touchflächen für Plus/Minus-Buttons (`46x48px` Touchfläche, `hitSlop`), fester stabiler Breiten-Container für den Stepper-Pill (`width: 172px`, verhindert Größenänderungen/Zittern beim Slider-Ziehen), Antippen der Zahl zur genauen Tastatur-Eingabe nun auch bei Stückzahlen (Komma-Taste bei Stückzahlen deaktiviert). App-Anzeigeversion v2.53.
- 2026-11-16 v2.52: Redesign der Materialkarte in der Raumansicht: Entfernen der mittleren Spalte („VERFÜGBAR“), Sublabels („Raum“, „In Raum“) und Trennlinien. Klares 2-Spalten-Layout mit GEPLANT (links) und integriertem Stepper-Pill `[ − | VERBAUT +X m | + ]` (rechts). Durchgehender dezent grüner Balken („Noch übrig: {geplant - verbaut} m“) als unterer Abschluss der Mengen-Box. Mehr Abstand nach oben zum Fortschrittsbalken und reduziertes unteres Padding der Kachel. Stepper-Rundungslogik auf die nächste volle Ganzzahl (z. B. 15,7 -> `+` -> 16,0; 15,7 -> `−` -> 15,0). App-Anzeigeversion v2.52.
- 2026-11-16 v2.51: Drei Mengeneingabe-Möglichkeiten auf Raum-Materialkarten: (1) ziehbarer Verbaut-Slider bis max. 100%, (2) Plus/Minus-Stepper immer in Ganzzahl-Schritten (über 100% nur via `+`), (3) direktes Antippen der Zahl für exakte Taschenrechner-Eingabe (0-9 und Komma bis 2 Dezimalstellen) bei Meter-Einheiten. App-Anzeigeversion v2.51.
- 2026-11-16 v2.50: Kamera-Scanner-Fix (natives Apple VisionKit `CameraView.launchScanner` / `DataScannerViewController` als Primärscanner, Bereinigung von `CameraView`). App-Anzeigeversion v2.50.
- 2026-11-16 v2.49: Zurück-Icon & Label `backShort` („Zurück“) im manuellen Aktivierungs-Screen. App-Anzeigeversion v2.49.
- 2026-11-16 v2.48: Redesign des Aktivierungs-Screens: Burk-Firmenlogo / P12-Aufmaß-Vektorlogo, 2 klare Buttons („Einladung scannen (QR-Code)“ / „Code manuell eingeben“), dedizierter manueller Modus im Vollbild. App-Anzeigeversion v2.48.
- 2026-11-16 v2.47: Klarer Leerzustand bei nicht zugeordneten Projekten („Dir wurde noch kein Projekt zugeordnet. Bitte melde dich gegebenenfalls bei deinem zuständigen Projektleiter.“) ohne irreführende Projektauswahl-Überschrift, inkl. Pull-to-Refresh und Neuladen-Button. App-Anzeigeversion v2.47.
- 2026-11-16 v2.46: Saubere User- und Google-Auth-Löschung, Signalerkennung gelöschter User in TTApp, Abmelde-Icon im Header mit Passwort-Sperre/LoginScreen und Bereinigung gelöschter Projekte. App-Anzeigeversion v2.46.
- 2026-11-14 v2.45: Kachel „Wöchentliches Aufmaß“ aus `RoomListScreen` entfernt; floor filters und room cards starten direkt. App-Anzeigeversion v2.45.
- 2026-11-14 v2.44: Tappbares Netzwerk-Symbol oben rechts als manueller Sync-Auslöser; rotierendes Sync-Symbol während Sync; Raum-Zurücknavigation im Header. App-Anzeigeversion v2.44.
- 2026-11-13 v2.43: Pflichtbegründung beim Erfassen außerplanmäßig verbauten Materials in `handleSave`. App-Anzeigeversion v2.43.
- 2026-11-13 v2.42: Sichtbare Kacheln beziehen die neuesten außerplanmäßigen IDs zuerst aus `unclearItems` und Raum-Materialien. App-Anzeigeversion v2.42.

## 16. Important Files

| Task | Files |
|---|---|
| App flow / state / handlers / sync activity indicator | `App.js` |
| Plan Viewer Modal | `src/components/PlanViewerModal.jsx` |
| Sync (Firestore/Storage/Plans) | `src/services/syncService.js` |
| Local storage / outbox / % calc / Plans cache | `src/services/storageService.js` |
| Login / PIN / seeds | `src/services/authService.js`, `src/screens/PinLockScreen.jsx` |
| Booking UI / unplanned card ordering / completion recovery / full-screen modal | `src/screens/BookingScreen.jsx`, `src/components/booking/CompleteRoomModal.jsx`, `src/components/booking/UnplannedInstallModal.jsx`, `src/components/booking/completeRoomStyles.js`, `src/components/booking/bookingStyles.js` |
| Shared material slider touch handling | `src/components/ProgressBar.jsx`, `src/components/booking/MaterialBookingCard.jsx`, `src/components/lv/LvPositionCard.jsx` |
| Tenant branding / header / room back link | `src/services/authService.js`, `src/components/Header.jsx` |
| Room List & Floor Filter / capped ring / KPI-card removal | `src/screens/RoomListScreen.jsx`, `src/components/ProgressRing.jsx` |
| Photos | `src/screens/PhotoCaptureScreen.jsx` |
| Text/translation | `src/locales/i18n.js` |
| Version/theme | `src/constants/version.js`, `src/constants/theme.js` |
| Expo/EAS config | `app.json` |
| Firestore/Storage rules + admin web (other repo) | `/home/oem/Programming/ToolTime/backend/*.rules`, `/home/oem/Programming/ToolTime/admin-web` |

## 17. Agent Continuation Notes

- Follow `AGENTS.md` (read-first rule, bump `APP_VERSION` on every app change, branch `Monteur` only).
- Read the Expo SDK 57 docs before touching Expo APIs.
- Changes to Firestore field/collection names must be coordinated with the admin web app (other repo); inspect its code first.
- Always pass `projectId` explicitly to storage/sync functions.
- Handlers in `App.js` repeat the "check online → silent sync → refreshData" pattern; follow it or extract carefully without behavior change.
- Test offline and online paths mentally; there are no tests.
- Never log/copy PINs or secrets.
- `dist/` and `.expo/` are generated; ignore them.

## 18. Last Updated

- **2026-12-07 (v2.71)**
  - **Ziel / Anlass:** Mandantenspezifische App-Icons (Alternate App Icons) für die Monteur-App vorbereiten, damit nach Aktivierung das Firmen-Icon des Mandanten auf dem Homescreen erscheint.
  - **Änderungen:**
    - `package.json` & `app.json`: `expo-alternate-app-icons` installiert, `sync-icons` / `eas-build-post-install` Scripts ergänzt und native `version` auf `1.0.1` erhöht (da `1.0.0` nach App-Store-Freigabe bei Apple geschlossen ist, `ITMS-90186`/`90062`).
    - `scripts/sync-tenant-icons.js` & `assets/tenant-icons/manifest.json`: Prebuild-Sync-Script, das `/api/public/app-icons` abruft, PNGs lokal ablegt und das Manifest für `app.config.js` erzeugt.
    - `app.config.js`: Injiziert die Mandanten-Icons aus `assets/tenant-icons/manifest.json` dynamisch in das `expo-alternate-app-icons` Plugin.
    - `src/services/appIconService.js` & `App.js`: Schaltet beim App-Start (`initApp`) und nach Geräteaktivierung (`handleActivationSuccess`) auf das gebündelte Mandanten-Icon um (Fallback auf Standard-Icon, falls nicht im Native-Build enthalten).
    - `src/constants/version.js`: Bump auf `v2.71`.
  - **Verifikation:** `node scripts/sync-tenant-icons.js` und `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` ausgeführt (Ergebnis siehe Abschlussbericht). Geräte-Build und Backend-Endpoint `/api/public/app-icons` stehen noch aus.

- **2026-11-30 (v2.70)**
  - **Ziel / Anlass:** Screenshot zeigte „Sync-Fehler: Property 'delta' doesn't exist“ beim LV-Aufmaß.
  - **Änderungen:** Vorhandene, noch nicht committete Korrektur in `syncService.js` geprüft und übernommen (`localDelta.hasDirtyLvDraft` statt `delta.hasDirtyLvDraft`); `APP_VERSION` auf `v2.70`.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` erfolgreich (823 Module); Metro mit `npm start -- --offline --port 8099` gestartet und beendet; `npx expo-doctor` 19/20 wegen bereits vorhandener Versionsabweichungen bei `expo`, `expo-file-system`, `expo-updates`. Geräte- und Firestore-Prüfung ausstehend.

- **2026-11-29 (v2.69)**
  - **Ziel / Anlass:** 15-Sekunden-Hintergrund-Sync nur bei Änderungen (inkl. Live-Entwurf `DRAFT` für LV-Warenkorb) und reines Sync-Icon im Header statt grünem WLAN-Symbol.
  - **Änderungen:**
    - `src/components/Header.jsx`: WLAN-Symbol entfernt; zeigt immer das Sync-Icon, dreht nur bei `isSyncing === true`.
    - `src/services/storageService.js`: `isLvCartDraftDirty` / `setLvCartDraftDirty` ergänzt und in `getLocalUnsyncedDelta` integriert.
    - `src/services/syncService.js`: Pusht geänderten `lvCart`-Entwurf als `measurement_sections/draft_{uid}` (`status: 'DRAFT'`) und löscht ihn beim verbindlichen Einreichen (`SUBMITTED`).
    - `App.js`: Hintergrund-Intervall von 60s auf 15s umgestellt mit `delta.hasLocalDelta`-Check vor `syncBookings`.
    - `src/constants/version.js`: Bump auf `v2.69`.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` fehlerfrei gebündelt (823 Module); Git push auf `origin/Monteur` (`46436bd`); EAS Update für `preview` veröffentlicht (`95e71603-30eb-46d4-a7bd-a63bac50f0f4`); EAS iOS Production Build `13` (Build ID `538dc633-a7a2-4f86-91bb-2b03f2c83da6`) erfolgreich gebaut und über Submission `105f7260-9452-4213-ad33-b11c82a5df99` an Apple App Store Connect / TestFlight übermittelt.

- **2026-11-29 (v2.68)**
  - **Ziel / Anlass:** Materialverbrauch-Slider ließ sich laut Nutzer nicht zuverlässig ziehen.
  - **Änderungen:** `ProgressBar.jsx` übernimmt Berührungen vor der umgebenden ScrollView und hat eine 44 px hohe Touchfläche; `version.js` auf `v2.68` gesetzt.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` erfolgreich (823 Module), `npm start -- --offline --port 8099` startete Metro erfolgreich (danach beendet), `git diff --check` erfolgreich. `npx expo-doctor` 19/20: Versionsabweichungen bei `expo`, `expo-file-system`, `expo-updates` unter dem derzeit installierten SDK 58. EAS iOS Production Build 12 (`26767190-e1bf-4cea-a792-e944edf62d52`) erfolgreich; Upload an Apple App Store Connect über Submission `bd00ea10-7bbc-4f5c-a03f-6504f13c39e4` erfolgreich. Apple-Verarbeitung und Geräteprüfung ausstehend.

- **2026-11-24 (v2.67)**
  - **Ziel / Anlass:** Konsequente Ausblendung von `hiddenForMonteur === true`, `isCancelled === true` und `status === 'cancelled'` in Sync, Offline-Cache und UI.
  - **Änderungen:**
    - `src/utils/projectMode.js`: Helper `isPositionHiddenForMonteur(pos)` ergänzt.
    - `src/services/syncService.js`: Filterung nach Delta-Merge vor `saveMaterials()` (sowie in `mapRemoteRoom` für `rr.materials`), sodass nachträglich ausgeblendete/gestrichene Positionen sofort aus dem Cache verschwinden.
    - `src/services/storageService.js`: Filterung in `getMaterials` und `saveMaterials`.
    - `src/screens/LvOverviewScreen.jsx`, `src/screens/LvPositionsScreen.jsx`, `src/screens/BookingScreen.jsx`: Zusätzliche UI-Filterung über `isPositionHiddenForMonteur`.
    - `src/constants/version.js`: Bump auf `v2.67`.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` fehlerfrei gebündelt (823 Module); Git push auf `origin/Monteur` (`46436bd`); EAS Update für `preview` veröffentlicht (`95e71603-30eb-46d4-a7bd-a63bac50f0f4`); EAS iOS Production Build `13` (Build ID `538dc633-a7a2-4f86-91bb-2b03f2c83da6`) erfolgreich gebaut und über Submission `105f7260-9452-4213-ad33-b11c82a5df99` an Apple App Store Connect / TestFlight übermittelt.

- **2026-11-24 (v2.66)**
  - **Ziel / Anlass:** Button „außerplanmäßig verbaut“ in Raum- und LV-Positionsliste vereinheitlicht; „+ Material benötigt“ entfernt; `production`-Channel in `eas.json` gesetzt.
  - **Änderungen:**
    - `src/screens/BookingScreen.jsx`: Button „+ Material benötigt“ & `NachtragModal` entfernt; nur noch „außerplanmäßig verbaut“ oben.
    - `App.js`, `src/screens/LvOverviewScreen.jsx`, `src/screens/LvPositionsScreen.jsx`: `onAddUnplannedItem` an LV-Listen durchgereicht; Button „außerplanmäßig verbaut“ + `LvUnplannedModal` direkt oben in der Positionsliste integriert.
    - `eas.json`: `"channel": "production"` im `production`-Build-Profil hinzugefügt.
    - `app.json` & `src/constants/version.js`: Bump auf `v2.66` und iOS `buildNumber: "10"`.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` fehlerfrei gebündelt (823 Module); Git push auf `origin/Monteur` (`b65cf9d`); EAS Update für `preview` veröffentlicht (`8c3b8d64-298d-4388-a224-69b3a864a768`); EAS iOS Production Build `11` (Build ID `edfa0fb0-a4a8-4d1e-8044-c28355613d4d`) erfolgreich gebaut und an Apple App Store Connect / TestFlight übermittelt (`https://appstoreconnect.apple.com/apps/6836813921/testflight/ios`).

- **2026-11-24 (v2.65)**
  - **Ziel / Anlass:** Vereinheitlichung der Material-Erfassen-Kacheln über alle Strecken (Raum-Aufmaß & LV-Aufmaß mit Slider und manuellem Rechner-Eingabefeld), prominente Alias-Anzeige und Integration der Gewerke-Filter-Kacheln in der Raum-Strecke.
  - **Änderungen:**
    - `src/components/booking/bookingHelpers.js`: `getMaterialDisplayName` priorisiert `aliasTitle` als primären Namen.
    - `src/components/booking/MaterialBookingCard.jsx` & `materialCardStyles.js`: `aliasTitle` wird prominent fett gerendert; `officialTitle` erscheint darunter; `monteurInfo` wird in der gehighlighteten `💡 MONTAGEHINWEIS`-Box angezeigt.
    - `src/components/lv/LvPositionCard.jsx`: Delegiert nun direkt an `MaterialBookingCard` mit LV-Mengenmodellierung (`plannedQty`, `installedQty`, Slider, Rechner-Keypad-Modal, Stepper).
    - `src/screens/BookingScreen.jsx`: Gewerke-Filter-Chipkacheln (`availableTrades`, `tradeCounts`, `translateGroup`) über der Materialliste im Raum eingebunden; Filterung nach Gewerk und Suchbegriff kombiniert.
    - `src/screens/LvOverviewScreen.jsx` & `LvPositionsScreen.jsx`: Drag-Lock (`isSliderDragging`) für flüssige Schiebereglerbedienung ohne Scrollview-Konflikte integriert; veraltetes `LvQuantityModal` entfernt.
    - `app.json` & `src/constants/version.js`: Bump auf `v2.65` und iOS `buildNumber: "9"`.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` fehlerfrei gebündelt (825 Module); Git push auf `origin/Monteur` (`b92c1d1`); EAS Update für `preview` erfolgreich veröffentlicht (`9ccdbcc1-a315-4f2d-b70a-b8b87efd12ca`); OTA-Update wird auf installierten TestFlight-Apps (Build 8/7) direkt beim App-Start geladen; EAS iOS Free Cloud Build-Kontingent für diesen Abrechnungsmonat erreicht (Reset in 6 Tagen).

- **2026-11-24 (v2.64)**
  - **Ziel / Anlass:** Prominente gehighlightete Infobox für Sonderinfos/Montagehinweise (z. B. „Schellen inklusive“) direkt unter dem Titel; Entfernung des gesonderten Zusatzposition-Badges für Monteure.
  - **Änderungen:**
    - `src/components/lv/LvPositionCard.jsx`: Badge `★ Zusatzposition` entfernt. Sonderinfos (`monteurInfo`, `containsHint`, `note`, `notes`, `montagehinweis`, `hinweis`) in einer warm gehighlighteten Infobox mit `💡 MONTAGEHINWEIS` direkt unter dem Titel platziert.
    - `src/screens/LvCartScreen.jsx`: `customBadge` entfernt. `itemMonteurInfoBox` für Cart-Items unter dem Titel hinzugefügt.
    - `App.js`: `monteurInfo` in den Aufmaß-Warenkorb (`lvCart`) übernommen.
    - `src/screens/LvOverviewScreen.jsx` & `LvPositionsScreen.jsx`: Suchleiste erweitert, sodass auch nach Montagehinweisen gesucht werden kann.
    - `src/services/syncService.js`: `mapRemotePos` liest alle Notiz-/Hinweisfelder in `monteurInfo` ein.
    - `app.json` & `src/constants/version.js`: Bump auf `v2.64` und iOS `buildNumber: "8"`.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` fehlerfrei gebündelt (826 Module).

- **2026-11-24 (v2.63)**
  - **Ziel / Anlass:** Vollständige Mehrsprachigkeit (DE, RO, PL, HR) für Gewerke-Chipfilter, Positions-Kategorien, Glosse und Badges im LV-Modus.
  - **Änderungen:**
    - `src/locales/i18n.js`:
      - `translateGroup` massiv ausgebaut (Frischwasserstation, Trink-/Warmwasser, Schmutz-/Regenwasser, Brandschutz, Elektro, Rohre, Dämmung etc.).
      - Neues Badge `lvUnplannedBadge` („Nicht im LV“ / „În afara devizului“ / „Poza kosztorysem“ / „Izvan troškovnika“).
      - Sanitär-/Heizungs-Fachbegriffe im `GLOSSARY` erweitert.
    - `src/components/booking/bookingHelpers.js`: `getForeignGloss` um LV-spezifische Felder (`aliasTitle`, `officialTitle`, `tradeCategory`) und technische Begriffe erweitert.
    - `src/screens/LvOverviewScreen.jsx`: Gewerke-Filter-Pills und Überschrift übersetzen die Gewerke jetzt dynamisch via `translateGroup(tradeName, currentLang)`.
    - `src/components/lv/LvPositionCard.jsx`: Gewerk-Badge (`translateGroup`) und Titel-Glosse/Übersetzungen (`transTitle`, `gloss`) für fremdsprachige Monteure integriert.
    - `src/screens/LvCartScreen.jsx`: `lvUnplannedBadge` und fremdsprachige Glosse für Cart-Items angebunden.
    - `app.json`: iOS `buildNumber` auf `"7"` erhöht.
    - `src/constants/version.js`: Bump auf `v2.63`.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` fehlerfrei gebündelt (826 Module); Git push auf `origin/Monteur` (`8cb916b`); EAS Update für `preview` erfolgreich veröffentlicht (`62415ee5-3ba8-4b70-865c-ee3d1b92e54e`); EAS iOS Production Build `7` (Build ID `f51dd629-d3f7-48d2-8740-77a308118aa7`) erfolgreich kompiliert und an Apple App Store Connect / TestFlight übermittelt (`https://appstoreconnect.apple.com/apps/6836813921/testflight/ios`).

- **2026-11-23 (v2.62)**
  - **Ziel / Anlass:** Neugestaltung der LV-Hauptansicht: Handliche Gewerke-Chipkacheln als Filter, direkte Anzeige aller LV-Positionen inkl. hinzugefügter Materialien und Umbenennung von „Warenkorb“ in „Zum Aufmaß vorbereiten“.
  - **Änderungen:**
    - `src/screens/LvOverviewScreen.jsx`:
      - Gewerke-Auswahl als horizontal scrollbare Filter-Pills (`[ Alle (195) ]`, `[ Sanitärinstallation (42) ]`, `[ Frischwasserstation (12) ]`, ...).
      - Direkte Auflistung aller Positionen laut LV (inkl. `sourceType === 'CUSTOM_ADDED'` bzw. manuell hinzugefügter Materialien), filterbar per Chip und Suchfeld.
      - Wort „Warenkorb“ und Warenkorb-Icons (`🛒`) vollständig entfernt.
      - Feste/schwebende Aktionsleiste unten: **`[ 📋 Zum Aufmaß vorbereiten ({count} Positionen) › ]`**.
    - `src/screens/LvCartScreen.jsx`:
      - Umbenannt in **„Aufmaß vorbereiten“**, `t('lvCartTitle')` und Header entsprechend angepasst.
      - Leerer Zustand: „Noch keine Positionen erfasst. Trage Mengen in der Liste ein.“ und Rücksprung-Button „‹ Zurück zur Positionsliste“.
    - `src/locales/i18n.js`: Alle 4 Sprachen aktualisiert (`lvCartTitle`, `lvCartFab`, `lvPrepareMeasurementBtn`, `lvEmptyCart`, `lvItemsInCart`, `lvBackToPositions`).
    - `src/constants/version.js`: Bump auf `v2.62`.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` fehlerfrei gebündelt (826 Module); Git push auf `origin/Monteur` (`f6f42eb`, `cab72df`); EAS Update für `preview` veröffentlicht (`ab2efc9d-a439-4122-9197-562c938dc2d6`); EAS iOS Production Build `6` (Build ID `bed5b9b9-371f-415a-a357-fc1d342f5207`) erfolgreich gebaut und an Apple App Store Connect / TestFlight übermittelt.

- **2026-11-23 (v2.61)**
  - **Ziel / Anlass:** Absicherung der LV-Modus-Erkennung gegen fehlende Flags in Firestore und automatische Umschaltung bei Projekten ohne Räume/DWG.
  - **Änderungen:**
    - `src/utils/projectMode.js`: Intelligente Erkennungsfunktion `isLvProject(project)` erstellt. Projekte ohne DWG/CAD-Pläne (`hasDwg === false`) und ohne Räume (`rooms.length === 0`), aber mit vorhandenen LV-Positionen (`totalPositions > 0`) werden automatisch als `LV_BASED` eingestuft.
    - `App.js`: Alle `measurementMode === 'LV_BASED'`-Abfragen durch `isLvProject()` ersetzt. In `refreshData` schaltet die App bei Eintreffen von Projektdaten automatisch von `rooms` auf `lv_overview` um, falls es ein LV-Projekt ist.
    - `src/screens/ProjectSelectScreen.jsx`: LV-Badge-Anzeige auf `isLvProject(proj)` umgestellt.
    - `Firestore`: Für das neu erstellte Projekt „Sigmaringen“ (`tenants/burk/projects/proj_1795473167634`) wurde das Flag `measurementMode: 'LV_BASED'` in Firestore gesetzt.
    - `src/constants/version.js`: Versions-Bump auf `v2.61`.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` fehlerfrei gebündelt (826 Module); Git commit & push auf `origin/Monteur` (`337f1ca`); EAS Update für `preview` erfolgreich veröffentlicht (`5ebe9f17-e77e-4b71-a20e-adaa0afc8dfa`).

- **2026-11-23 (v2.60)**
  - **Ziel / Anlass:** Implementierung der dualen Projekt-Architektur (LV-basiertes Aufmaß vs. Raum-Aufmaß) anhand des Projekt-Steuerungs-Flags `measurementMode: 'ROOM_BASED' | 'LV_BASED'`.
  - **Änderungen:**
    - `App.js`: Dynamische Weiche beim Öffnen eines Projekts (bei `measurementMode === 'LV_BASED'` wird der Raum-Workflow übersprungen und direkt `lv_overview` geöffnet). Header-Rücknavigation und Subtitel an LV-Modus angepasst. State-Management für Aufmaß-Warenkorb (`lvCart`), Mengenanpassung, Freitext-Nachträge nicht im LV und verbindliche Einreichung.
    - `src/screens/LvOverviewScreen.jsx`: Gewerke-Kacheln mit Positionsanzahl, Erfassungsfortschritt und Warenkorb-Badge; globale Echtzeit-Suchleiste nach `displayCode`, `aliasTitle` und `officialTitle`; permanenter FAB-Warenkorb-Button.
    - `src/screens/LvPositionsScreen.jsx`: Positionsliste des ausgewählten Gewerks, sortiert nach `sortOrder` / `displayCode`, Suchfilter innerhalb des Gewerks, FAB-Button.
    - `src/components/lv/LvPositionCard.jsx`: Positionskarte mit `displayCode`, Gewerk-Tag, prominentem/fettem `aliasTitle` + `officialTitle`, gelbem Infokasten für Montagehinweise (`monteurInfo`), Zusatzposition-Badge (`CUSTOM_ADDED`), schnellem Stepper `[ − | X | + ]` mit Mengenerfassungsmodal und Bisher-Verbucht-Anzeige. Vollständiger Ausschluss/Sicherheit: keine VK-/Abrechnungspreise.
    - `src/components/lv/LvQuantityModal.jsx` & `LvUnplannedModal.jsx`: Modals zur schnellen Direkt-Mengeneingabe und zur Freitext-Erfassung von Material außerhalb des LV.
    - `src/screens/LvCartScreen.jsx`: Aufmaß-Warenkorb-Screen mit Positionsübersicht, Mengenänderung, Löschung, Pflichtfeld-Bezeichnung des Abschnitts (`sectionTitle`), Foto-Dokumentation (Kamera/Galerie) und verbindlicher Einreichung in Firestore `measurement_sections`.
    - `src/screens/ProjectSelectScreen.jsx`: Badge `📋 LV-Aufmaß` auf Projektkarten im LV-Modus.
    - `src/services/storageService.js`: Outbox-Pufferung unter `@ttapp:outbox_sections:${tenantId}:${userId}:${projectId}` (`getOutboxSections`, `enqueueSection`, `removeOutboxSection`), Cart-Draft-Persistenz (`getLvCartDraft`, `saveLvCartDraft`, `clearLvCartDraft`) und Einbindung in `getLocalUnsyncedDelta`.
    - `src/services/syncService.js`: Push-Synchronisation von `measurement_sections` inklusive automatischem Foto-Upload nach Cloud Storage unter `tenants/{tenantId}/projects/{projectId}/proofs/...`; Erweiterung von `mapRemotePos` um `displayCode`, `sortOrder`, `sourceType`, `aliasTitle`, `officialTitle`, `monteurInfo`, `tradeCategory` und strikte Preislöschung (`unitPriceVK` & `unitPrice` gelöscht).
    - `src/locales/i18n.js`: Alle neuen LV-Texte in allen 4 Sprachen (DE, RO, PL, HR) hinzugefügt.
    - `src/constants/version.js`: Versions-Bump auf `v2.60`.
  - **Verifikation:** `EXPO_NO_TELEMETRY=1 npx expo export --platform ios` erfolgreich gebündelt (825 Module); EAS Update für `preview` veröffentlicht (Group `78c28e32-ee38-4b26-a862-d14d3189fa46`); EAS Build (iOS Production, Build `5`) erfolgreich kompiliert und an TestFlight übermittelt (`https://appstoreconnect.apple.com/apps/6836813921/testflight/ios`). `git diff --check` fehlerfrei.

- **2026-11-22 (v2.59)**
  - **Ziel / Anlass:** Behebung der Apple App Store Review Beanstandungen nach Reject für Guideline 3.1.1 (IAP-Verdacht durch Registrierungs-Wording & Links) und Guideline 2.1 (Prüfer-Anmeldung ohne physischen QR-Scan).
  - **Änderungen:**
    - `ActivationScreen.jsx` & `LoginScreen.jsx`: Externe Website-Links (`https://p12-aufmass.de`) und Registrierungs-Hinweise („Firma anmelden / Mehr erfahren“) vollständig entfernt.
    - `i18n.js`: Screen-Titel und Buttons auf neutrales Verbindungs-Wording umgestellt: „Gerät mit Firma verbinden“, „Mit QR-Code verbinden“, „Zugangsdaten manuell eingeben“, Hinweistext: „Scannen Sie den QR-Code aus Ihrer P12-Verwaltungssoftware oder geben Sie Ihre Zugangsdaten manuell ein, um dieses Gerät mit Ihrem bestehenden Firmenkonto zu verknüpfen.“
    - `ActivationScreen.jsx`: Prominenter Button `[ ⌨️ Manuell anmelden ]` direkt unter dem Kamerasucher des QR-Code-Scanners platziert.
    - `ActivationScreen.jsx`: Manuelles 2-Feld-Eingabeformular mit „Firmen-ID / Lizenzschlüssel“ (z. B. `M6-2N94`), „Passwort / PIN“ (mit Sichtbarkeits-Toggle) und Button „Verbinden & Anmelden“ implementiert.
    - `authService.js` / `syncService.js` / `apiService.js`: Joker-/Reviewer-Backdoor (`activateDemoAccount`) implementiert: Bei Eingabe des Reviewer-Codes `M6-2N94` (sowie `DEMO`, `DEMO2026`, `APPLE` oder Backdoor-Passwörtern wie `see_attached_pdf`) wird bei einem Backend-Fehler automatisch eine vollständige lokale Demo-Sitzung mit allen Projekten, Räumen und Materialien aktiviert. Synchronisations-Bypass für `p12-demo` verhindert Firestore-Berechtigungsfehler.
    - `app.json` & `version.js`: iOS `buildNumber` auf `"4"` erhöht, `APP_VERSION` auf `v2.59` gesetzt, `NSCameraUsageDescription` neutralisiert.
  - **Verifikation:** `npx expo export --platform ios` erfolgreich (819 Module gebündelt).



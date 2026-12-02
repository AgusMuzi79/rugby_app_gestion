# Bandeja de notificaciones

## Objective
Every push the app sends is also stored per recipient, so users can read it later
from a bell icon next to the "Mi perfil" avatar in the header.

## Problem / why
Pushes are fire-and-forget: if the user dismisses or never sees one (or has no push
token at all, ~60 % of users), the information is lost. Pushes are not only news
(training reminders, debt, direct debit, tennis bookings, gym shifts), so they do
not belong in the Noticias tab, and several roles (Canchero, Pileta, Gimnasio) have
no Noticias tab. The header is shared by every role.

## Decisions
- New table `bandeja_notificaciones` (one row per recipient), NOT the existing
  `notificaciones` / `notificaciones_destinatarios`: the Crónica feed of the staff
  reads `notificaciones` by `tipo` only, so member pushes would flood it.
- Rows are written for every recipient profile, whether or not it has a push token.
- Writing the inbox never blocks or fails the push (errors are logged).
- Retention: `purgar_bandeja()` deletes rows older than 90 days; cron snippet
  commented in the migration (repo convention).
- App: bell + unread badge left of the avatar; screen `/bandeja` lists the last 50,
  opening it marks everything as read. Tapping a push opens `/bandeja`.
  Deep-linking each `data.type` to its own screen is out of scope (follow-up).
- Delivery strategy: `single-pr` (assumption, matches repo history of feature PRs).
  Forecast ~750 authored lines.

## Scope
- `supabase/migrations/20261210000000_bandeja_notificaciones.sql`
- `supabase/functions/_shared/bandeja.ts` (+ `.check.ts`)
- Push senders: `notifications`, `recordatorio-debito`, `aviso-inactividad-gimnasio`,
  `gimnasio-turnos-admin`, `gimnasio-turnos-fijos`, `recordatorio-eventos`,
  `recordatorio-deuda` (`_shared/recordatorio-deuda.ts`), tennis
  (`_shared/tenisNotificar.ts`), `socios-pagos`.
- App: `app/lib/bandeja.ts` (+ check), store, `CampanaBandeja`, header wiring,
  `app/app/bandeja.tsx`, push-tap listener in `app/app/_layout.tsx`.

## Tasks
- [x] T1 DB + shared helper: migration (table, RLS select own, RPC
  `marcar_bandeja_leida`, `purgar_bandeja`), `_shared/bandeja.ts` + check.
  Route: delegated (writer trigger, new multi-file backend unit).
- [x] T2 Wire every push sender to the inbox (9 senders, recipient ids kept).
  Route: delegated (writer trigger: 9+ non-trivial files).
- [x] T3 App: bell, badge, inbox screen, push-tap opens inbox.
  Route: delegated (writer trigger: 4+ files).
- [x] T4 Docs (CLAUDE.md, estado-supabase/estado-expo) and deploy notes.

## Acceptance criteria
- A push sent by any sender produces one inbox row per recipient profile.
- A user sees only their own rows (RLS); cannot insert or edit other fields.
- Bell shows unread count (9+ cap) on every screen with the header; opening the
  inbox clears it.
- Inbox failures never stop a push from being sent.

## Checks
- `npx --yes tsx supabase/functions/_shared/bandeja.ts` check file, existing
  `expoPush.check.ts`, `recordatorio-eventos.check.ts`, `recordatorio-deuda.check.ts`.
- `npx tsc --noEmit` in `app/`; app lib check for `app/lib/bandeja.ts`.
- Migration applied to production only after the user's go-ahead.

## Progress
- 2026-12-01: branch `feat/bandeja-notificaciones` from `main` (9d1750d). Push map done.
- 2026-12-01: T1 done (route: delegated writer). Migration `20261210000000` (not applied),
  `_shared/bandeja.ts` + `bandeja.check.ts`. RED: check failed with `Cannot find module
  './bandeja.ts'`; GREEN: `npx --yes tsx supabase/functions/_shared/bandeja.check.ts` -> 10 casos OK.
  `SupabaseClient` type-checked against the structural `DbBandeja` with `tsc --strict` (app/).
  Commit `1c74e67`.
- 2026-12-01: T2 done (route: delegated writer). All 9 senders write the inbox before the push,
  for every recipient profile (with or without token): `notifications` (6 types; cancellation
  recipients now return profile ids), `recordatorio-debito`, `aviso-inactividad-gimnasio`,
  `gimnasio-turnos-admin` (extra socios->profile read), `gimnasio-turnos-fijos`,
  `recordatorio-eventos` (`dataRecordatorio()` shared), `_shared/recordatorio-deuda.ts`,
  `_shared/tenisNotificar.ts` (covers tenis-cron/gestion/invitados), `socios-pagos`
  (tipo `cobro_fallido`). RED: new deuda check case failed (`actual: []`); GREEN: checks
  bandeja 10, expoPush 17, recordatorio-eventos 14, recordatorio-deuda 28 casos OK. Deno not
  installed: entrypoints type-checked with `tsc --strict` + Deno shim; only pre-existing errors
  (casts in notifications/socios-pagos, `EdgeRuntime`). Commit `61a6a53`.
- 2026-12-01: duplicate inbox rows on retried sends fixed (route: delegated writer, follow-up of
  T1/T2). Migration `20261210000000` edited in place (not applied): nullable `clave text`
  (1-200 chars) + non-partial unique index `(usuario_id, clave)`. `guardarEnBandeja` sends rows
  with clave via `upsert(..., { onConflict: 'usuario_id,clave', ignoreDuplicates: true })`
  (ON CONFLICT DO NOTHING) and rows without clave via plain insert. Keys now set:
  `noticia:<noticiaId>`, `deuda:<YYYY-MM>` (month reserved by recordatorio-deuda),
  `tenis:<outbox row id>` (tenis-cron: jugadores and gestores outboxes), and
  `inactividad:<hash>` (aviso-inactividad-gimnasio: sha-256 of each socio of the recipient with
  its last gym entry and last marked aviso, so the weekly run does not re-add the row for
  recipients without token; a new entry or a delivered aviso starts a new episode).
  Not keyed on purpose: recordatorio-eventos (atomic claim, never retried; a re-armed reminder
  after a date/time change must create a new row), gimnasio turnos (fijos/admin), manual,
  fichaje, lesion, ausencias, cancelacion, recordatorio-debito, socios-pagos and the direct
  tenis-gestion / tenis-invitados pushes: none of them retries the same send.
  RED: new bandeja check cases failed (`CLAVE_MAX` undefined); GREEN: bandeja 14, expoPush 17,
  recordatorio-eventos 14, recordatorio-deuda 28 casos OK. Entrypoints re-type-checked with
  `tsc --strict` + Deno shim: only the pre-existing errors.

- 2026-12-01: T3 done (route: delegated writer). `app/lib/bandeja.ts` (badge label, relative
  date, unread count, optimistic mark, 15 s reload throttle, guard bypass predicate) +
  `bandeja.check.ts` (wired into `test:admin`); `app/lib/bandejaStore.ts` (zustand: last 50 own
  rows, one in-flight read per account, `marcar_bandeja_leida` with optimistic update and revert on
  error, reset on account change/logout); `CampanaBandeja` (44x44, Feather `bell`, `rojoUrgente`
  badge with `blanco` text, already AA in `contraste.check.ts`; refresh on mount, foreground and
  received push); `AccionesHeader` (bell + avatar) used by `Header` and the 6 screens with their
  own header; header title/club name now single-line with `adjustsFontSizeToFit`.
  Route `/bandeja` is root-level (`app/app/bandeja.tsx`): the root navigator is `<Slot />`
  (StackRouter), so `router.push` keeps history and the screen uses the repo's VOLVER bar
  (`router.back()`, fallback to the role home). The root guard would bounce `/bandeja` to the
  role home (`yaEstaEnDestino` only accepts the role group), so `_layout.tsx` skips the redirect
  when on `/bandeja` and the destination is a role home (`rutaLibreDelGuard`); pending auth steps
  (terms, mail, restricted, login) still redirect. Push tap: `addNotificationResponseReceivedListener`
  + `getLastNotificationResponse()` on cold start (then `clearLastNotificationResponse()`, deduped
  by request identifier, default action only) set a pending flag; the app navigates only when
  there is a session and the guard already placed the user in their role group; without a session
  the pending tap is dropped. expo-notifications is imported dynamically and skipped on web/Expo Go
  (same as `lib/notifications.ts`). No native build needed.
  RED: `npx --yes tsx lib/bandeja.check.ts` exit 1 (`Cannot find module './bandeja'`); GREEN:
  23 casos OK. `npx tsc --noEmit` (app/): 0 errors before, 0 after. `npm run test:admin` exit 0;
  `lib/guardRaiz.check.ts` 16 casos ok. Commits `52d433c` (helpers + store + check),
  `7c0840f` (bell, header, screen, push tap).
  Not tested on a phone yet (bell/badge, opening from a push with the app closed and open).
- 2026-12-01: backend native review lineage `review-0ce36c38f4000df7` approved and acknowledged.
  Its two non-blocking findings fixed (route: delegated writer): `aviso-inactividad-gimnasio`
  builds the inbox entries (episode hash + text) inside try/catch, so an inbox failure never
  stops the push; `guardarEnBandeja` retries a failed chunk (error or exception) row by row with
  the same upsert/insert path, so one bad row (e.g. FK of a profile deleted mid-send) no longer
  drops up to 500 others. RED: the first new bandeja case (one bad row in a chunk) failed its
  `{ guardadas: 4, fallidas: 1 }` assertion; GREEN: bandeja 17, expoPush 17, recordatorio-eventos 14, recordatorio-deuda 28
  casos OK. Remaining follow-up: per-sender coverage gap `R3-entrypoints-sin-cobertura` (the
  Edge Function entrypoints that call the inbox have no automated check).
- 2026-12-01: app slice review lineage `review-2202aae0787e04ce` approved + acknowledged. Two
  non-blocking findings fixed (route: delegated writer): (1) the inbox now marks only the ids it
  showed (`marcar_bandeja_leida(p_ids)`), and a read that started before the marking overrides
  only those ids (`aplicarMarcadas`, replaces the generation counter), so a row arriving while
  `/bandeja` is open stays unread; (2) a forced `cargar()` while a read is in flight chains one
  fresh read after it (`accionCarga` -> `encadenar`) instead of returning the stale one.
  RED: `npx --yes tsx lib/bandeja.check.ts` exit 1 (`idsSinLeer is not a function`); GREEN:
  30 casos OK. `npx tsc --noEmit` 0 errors; `npm run test:admin` exit 0.
- 2026-12-01: finding `R3-reintento-serial-en-caida` fixed (route: delegated writer). When a whole
  chunk fails, `guardarEnBandeja` still retries it row by row, but if the first
  `REINTENTOS_FILA_MAX` (3) single-row retries all fail it assumes an outage: it stops, counts the
  rest of that chunk and every remaining chunk as `fallidas`, and logs one line. A 1500-row send
  against a down database now makes 4 requests instead of 1503. One success among those
  first rows keeps the full per-row retry (one bad FK row still saves the others). Trade-off:
  a chunk whose first 3 rows are all bad (e.g. 3 profiles deleted mid-send) is also abandoned.
  RED: new outage case failed (`actual: 1503`, constant missing); GREEN: bandeja 20, expoPush 17,
  recordatorio-eventos 14, recordatorio-deuda 28 casos OK.

## Follow-ups
- Deep-link each `data.type` to its own screen (today every tap opens `/bandeja`).
- The inbox screen does not refresh by itself when a push arrives while it is open (pull to
  refresh does).

- 2026-12-01: T4 done (route: inline, mechanical docs). CLAUDE.md subsystem bullet with deploy list,
  `.claude/context/estado-supabase.md` and `estado-expo.md` sections.
  Follow-ups: per-sender coverage (R3-entrypoints-sin-cobertura); per-`data.type` deep links;
  inbox auto-refresh while open.

- 2026-12-01: whole-branch review `review-e02570963a19b697` approved and acknowledged. Findings:
  `R3-clave-noticia-sin-id` not reachable (handler returns 400 without `noticiaId`, notifications/index.ts:113);
  follow-ups: tests for the store's async wiring (`bandejaStore.ts`) and the push-tap flow in `_layout.tsx`.

- 2026-12-01: migration renumbered to `20261210000000` (PR #106 took `20261209000000`); main merged into
  the branch (no rebase). Migration applied to production; 11 functions deployed keeping their
  verify_jwt (notifications v25, recordatorio-debito v6, recordatorio-deuda v3, recordatorio-eventos v4,
  aviso-inactividad-gimnasio v4, gimnasio-turnos-admin v5, gimnasio-turnos-fijos v3, tenis-cron v5,
  tenis-gestion v9, tenis-invitados v6, socios-pagos v16). Pending: merge PR #107, OTA from main, phone test.

## Next step
User merges PR #107, then OTA from main and phone test.

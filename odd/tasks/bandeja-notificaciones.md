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
- `supabase/migrations/20261209000000_bandeja_notificaciones.sql`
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
- [ ] T3 App: bell, badge, inbox screen, push-tap opens inbox.
  Route: delegated (writer trigger: 4+ files).
- [ ] T4 Docs (CLAUDE.md, estado-supabase/estado-expo) and deploy notes.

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
- 2026-12-01: T1 done (route: delegated writer). Migration `20261209000000` (not applied),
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
  Known duplicates: retries of a failed send re-insert inbox rows (noticia re-publish after a
  total push failure, deuda month retry after 'error', tenis 'error' retries) and
  `aviso-inactividad-gimnasio` re-adds a weekly row for recipients without token (they are
  never marked as notified).

## Next step
T3.

# Lector: ficha completa

## Objective

Every scanner (Pileta, Gimnasio, Canchero, Buffet) always shows the member's full card after a scan: photo, name, member number, category, debt traffic light (semáforo) and the list of active services, including when the scan is denied.

## Problem / why

Agus (2026-12-10): "que los lectores muestren todo, no solo lo de pileta, el estado de morosidad y todo". Today, when `socios-qr` denies a scan because the member lacks the required service (Pileta, Gimnasio) or has no gym reservation, it returns only `{ valido: false, motivo }` (`supabase/functions/socios-qr/index.ts` ~l.468/476). The scanner then shows only the red band, with no photo, name or debt status.

## Scope

- `socios-qr`: include the member card (same fields as `socioResponse`) plus `servicios: string[]` (names of active services) in valid responses and in denials where the member was identified (missing service, missing reservation, one-time code already used, and status denials if the row is known).
- Mobile scanner (`app/app/(porteria)/scanner.tsx` + `app/lib/veredictoScan.ts` + `app/hooks/useScanner.ts`): show the card on denials too, with the reason band, and show the services line.
- The service gate is unchanged: a member without Pileta still does not get in at the pool (assumption, stated to Agus).

## Out of scope

- Offline mode (`registrar-offline`): no card there.
- Web accesos panel.
- Recording who scanned.

## Constraints

- No deploy/OTA without Agus's go-ahead. `socios-qr` must be deployed before the OTA (the app must tolerate responses without the new fields).

## Tasks

- [x] T1 — `socios-qr`: card + services in valid and identified-denial responses, with a pure helper + check. Route: delegated (writer, 2+ non-trivial files). Commit `9a9a07b`.
- [x] T2 — App: scanner shows the card on denials and the services line; `veredictoScan` checks. Route: delegated. Commit `bc836f0`.
- [x] T3 — Docs: `CLAUDE.md` note. Route: delegated. Commit: see Progress.

## Acceptance criteria

- Scanning a member without Pileta at the pool: red verdict, reason, and the full card (photo, name, number, category, semáforo, services).
- Valid scans show the services line too.
- Older app builds keep working with the new response (fields only added).

## Checks

- `*.check.ts` touched (`veredictoScan.check.ts`, new socios-qr helper check) with RED → GREEN.
- `npx tsc --noEmit` in `app/`.

## Progress

- 2026-12-10: exploration done, document created.
- 2026-12-10: T1–T3 implemented by one delegated writer.
  - T1: new pure helper `supabase/functions/socios-qr/ficha.ts` (`fichaSocio`, `nombresServicios`, `respuestaValida`, `respuestaDenegada`). `decidirIngreso` loads the services with one extra query (`cargarServicios`) in parallel with the service gate, turno and photo signing (no extra latency on the hot path; on error it logs and returns `[]`). The status denial (dado de baja) now also carries the card: it signs the photo and loads services in parallel before answering. Gate decisions, `accesos` logging, TOTP consumption, turnero and guests unchanged; response fields only added (`valido`/`motivo` always win over extras).
  - T2: `ScanResult.servicios`, `tieneFicha()` and `textoServicios()` in `veredictoScan.ts`. The scanner shows the card whenever the member was identified (valid or denied), the reason in the band for denials, a SERVICIOS row ("Sin servicios" when empty, hidden when an older `socios-qr` omits the field), ESTADO in red for moroso/inactivo, and the turno line only when the member passes. `useScanner` signs the photo for an old server also on denied results.

- 2026-12-10 (parent): the "code already used" denial no longer carries the card. The gym tablet is self-service, so replaying someone else's captured carnet would show the owner's photo, name and debt. It keeps `{ valido: false, motivo, codigo_ya_usado: true }` as before. T3 docs commit: `5e3e324`.

- 2026-12-10 (parent): native review (medium, consent granted, lens `review-reliability`) **approved** and acknowledged (lineage `review-943c861cfc2fc197`). Follow-up `4eb2f0a`: a pass always shows the card as before (`pasa || tieneFicha`), and the comments in `index.ts`/`ficha.ts` no longer say the used-code denial carries the card. Gate/list divergence finding checked: not a bug (both read `socio_servicios` with active services; Cliente Gimnasio passes by category, visible in the category row). Follow-up assessed `medium`, `review_due=false` (`under_budget`, 12 lines). Pending: no behavioral test of `decidirIngreso`; `deno check` unavailable.

- 2026-12-10 (parent): second native review over the whole branch (lineage `review-bcce3a025dc189c1`) **approved** and acknowledged. Follow-ups, not done: (1) if the services query fails, show no SERVICIOS row instead of "Sin servicios" (return `null`/omit the field); (2) a behavioral test of `decidirIngreso`, including that the used-code denial never carries the card.

- 2026-12-11: PR #114 merged (`dccba69`); `socios-qr` v24 deployed 2026-12-10; OTA `5afa012c` (1.0.9, android + ios) published by Agus from `main`, verified with `eas update:list`. Pending: phone test at the pool.

## Verification evidence

- `npx --yes tsx@4.20.6 supabase/functions/socios-qr/ficha.check.ts`: RED against a stub (`AssertionError` expected `['Gimnasio','Pileta']`, got `[]`), then GREEN 7 casos ok.
- `npx --yes tsx@4.20.6 supabase/functions/socios-qr/servicio-por-rol.check.ts`: 6 casos ok.
- `npx --yes tsx@4.20.6 app/lib/veredictoScan.check.ts`: RED (`tieneFicha is not a function`), then GREEN 17 casos ok.
- `npx tsc --noEmit` in `app/`: exit 0.
- `tsc --strict` over `ficha.ts` + `ficha.check.ts`: exit 0.
- `deno check supabase/functions/socios-qr/index.ts`: unavailable (deno not installed).

## Next step

Agus: review, deploy `socios-qr` (then the OTA), and test on a phone at the pool with a member with and without "Pileta". Pending: `deno check` on a machine with Deno.

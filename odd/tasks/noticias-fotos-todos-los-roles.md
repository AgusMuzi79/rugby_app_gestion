# Noticias: fotos para todos los roles que publican

Locator: `odd/tasks/noticias-fotos-todos-los-roles.md` · Branch: `feat/noticias-fotos-todos-los-roles`

## Objective

Every role that publishes noticias can attach photos (up to 6, same as Subcomisión since `odd/tasks/noticias-imagenes.md`), in the app and in the web panels.

## Problem / why

Agus (2026-12-12): "agregar para subir fotos desde la publicación de noticias en la app para todos los roles". Before this branch:

| Role | App | Web |
|---|---|---|
| Subcomisión | up to 6 | up to 6 |
| Admin | comunicados: none | uses the Subcomisión panel: up to 6 |
| Secretaría | none | none |
| Buffet (promos) | 1, cropped 4:3 | 1 |

## Scope and constraints

- Secretaría (app + web, drafts) and admin comunicados (app) get the same picker as Subcomisión: up to `MAX_IMAGENES_NOTICIA` (6), multi-select, no cropping, QUITAR per image.
- Buffet promos stay as they are (one image, cropped 4:3). Assumption: they already have a photo; moving them to 6 loses the crop. Follow-up if wanted.
- No migration, no RLS or Storage change: `noticias.imagenes` exists (20261129000000), the `noticias` insert/update/delete policies already cover secretaria/subcomision/admin, and the `noticias-imagenes` bucket policies already let those three write and delete anywhere in the bucket (20260601000002_socios_storage.sql). Nothing to deploy server side.
- The socio/tutor feed already shows 1..N images with the full-screen viewer, so a Secretaría or admin noticia with photos shows the same way.
- No new native dependency (OTA-safe): same `expo-image-picker` options as before.

## Tasks

- [x] T1 — Pure helpers `agregarImagenes` (append + cap at 6, count left out) and `mensajeFalloSubida` in `app/lib/noticiaSubcomision.ts` and the web copy; `comunicadoTieneContenido` takes the image count (an admin form with only photos asks before discarding). Checks first.
  - Evidence: RED `cd app && npx tsx lib/noticiaSubcomision.check.ts`: `TypeError: agregarImagenes is not a function`; `npx tsx lib/comunicadosAdmin.check.ts`: AssertionError on the new image case. GREEN: app noticiaSubcomision 15 casos ok, ordenNoticias 6 casos ok, comunicadosAdmin 10 casos ok, web noticiaSubcomision 15 casos ok.
- [x] T2 — Shared upload/cleanup: `app/lib/imagenesNoticia.ts` and `web/lib/imagenesNoticia.ts` (`subirImagenesNoticia`, `borrarImagenesNoticia`, `urlImagenNoticia`), same contract as the Subcomisión code they replace: upload in order to `{uid}/{timestamp}-{i}.{ext}`, a failed upload removes the ones already up. Web shrinks each file with `prepararImagen` first.
- [x] T3 — Shared pickers: `app/components/shared/SelectorImagenesNoticia.tsx` and `web/components/SelectorImagenesNoticia.tsx` (moved out of the Subcomisión forms, same texts and behaviour). Subcomisión app and web now use them (no visible change there).
- [x] T4 — Secretaría app (`(secretaria)/noticias.tsx`, `useNoticias.crear`) and web (`secretaria/noticias`): picker in the draft form, upload before the insert, `imagenes` + `imagen_path` in the insert, cleanup if the insert fails, image cleanup on delete only when the row was really deleted, "· N imágenes" in the list. The app form now also clears itself after saving.
- [x] T5 — Admin comunicados app (`(admin)/comunicados.tsx`, `useComunicadosAdmin`): picker, upload, insert, cleanup on failure and on delete, "· N IMÁGENES" in the list.

- [x] T6 — PR #117 review fixes (2026-12-14, inline: 3 small edits, already understood):
  - Admin comunicados: the picker shows only for audiencia `todos`; switching to cuerpo técnico drops the chosen photos. Staff have no screen that renders noticia images, so photos there were invisible.
  - Secretaría app (`handleClose`) and admin comunicados (`pedirCerrar`): closing is blocked while saving. Before, closing during a multi-photo upload still created the draft/comunicado.
  - Secretaría web: `closeModal` is blocked while saving and CANCELAR is disabled; the success path uses `cerrarYLimpiar`. Before, closing during the upload and reopening let the finished save wipe the new form.

- [x] T7 — Follow-ups from the branch review (2026-12-14, after PR #117 merged; branch `fix/noticias-fotos-followups`, inline: one-line edits):
  - Admin comunicados (`useComunicadosAdmin.publicar`): `subidas` is cleared right after a successful insert, so a later failure (e.g. reloading the list offline) no longer deletes the photos of a comunicado that is already published.
  - `SelectorImagenesNoticia` (app and web) takes `deshabilitado`; while saving it hides AGREGAR and QUITAR in every form (Subcomisión, Secretaría, admin). Before, photos added during the upload were never uploaded and were dropped silently.
  - Not done (advisory): an executable check for the shared upload/rollback with a stubbed storage client.

## Checks

- `cd app && npm run test:noticias` and `npx tsx lib/comunicadosAdmin.check.ts`; `cd web && npx tsx lib/noticiaSubcomision.check.ts`: green (see T1).
- Syntax of every changed file checked with esbuild.
- `cd app && npx tsc --noEmit`: exit 0 (2026-12-14, before and after T6). `cd web`: the Vercel preview build of the club project passed.
- Phone and browser check pending (Agus): Secretaría saves a draft with 0, 1 and 6 photos and publishes it (the socio sees them and can open them full screen); closing the form during the upload does nothing; admin publishes a comunicado with photos to socios, and the picker is hidden for cuerpo técnico; Subcomisión still publishes with photos as before; deleting a noticia with photos removes the files from the bucket.

## Delivery

No migration or Edge Function. App: OTA from `main` after merge. Web: Vercel deploy after merge.

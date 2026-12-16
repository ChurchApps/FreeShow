# ChurchTools integration – developer guide

This document describes the ChurchTools integration as it exists in the current FreeShow source tree. Keep it aligned with the implementation when changing the IPC contract or import flow.

## Architecture and ownership

The integration is split across three boundaries:

1. **Electron main process** owns credentials, network requests, downloads, and ChurchTools API response handling.
2. **Renderer process** owns event selection, import preview, conversion into FreeShow shows/projects, and calendar presentation.
3. **Typed IPC contracts** in `src/types/IPC/` define the messages crossing the process boundary. Do not pass provider instances, response objects, or secrets through renderer-only state.

### Main-process modules

| File                                                               | Responsibility                                                                                           |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `src/electron/contentProviders/churchtools/ChurchToolsProvider.ts` | Content-provider entry point; exposes typed operations to FreeShow and delegates auth/API work.          |
| `src/electron/contentProviders/churchtools/ChurchToolsPatAuth.ts`  | PAT normalization, HTTPS enforcement, connection diagnostics, and authenticated requests.                |
| `src/electron/contentProviders/churchtools/ChurchToolsImport.ts`   | ChurchTools event/song/service/calendar retrieval, lyrics discovery, and attachment download/conversion. |
| `src/electron/contentProviders/churchtools/types.ts`               | Shared ChurchTools domain and configuration contracts.                                                   |
| `src/electron/contentProviders/ContentProviderRegistry.ts`         | Registers the provider with the application.                                                             |

### Renderer modules

| File                                                                  | Responsibility                                                             |
| --------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `src/frontend/components/main/popups/ChurchToolsConfig.svelte`        | Connection settings, PAT validation, and permission feedback.              |
| `src/frontend/components/main/popups/ChurchToolsImportPreview.svelte` | Event selection and user-controlled import preview/options.                |
| `src/frontend/converters/churchtools.ts`                              | Converts confirmed ChurchTools data into FreeShow shows and project items. |
| `src/frontend/converters/churchtoolsSongMatching.ts`                  | Song matching against the local FreeShow library.                          |
| `src/frontend/converters/churchtoolsSongLyrics.ts`                    | SongBeamer lyric parsing.                                                  |
| `src/frontend/components/drawer/calendar/churchtoolsCalendar.ts`      | Maps imported ChurchTools events into the FreeShow calendar.               |
| `src/frontend/components/settings/tabs/Connection.svelte`             | Entry point for connection-provider settings.                              |

## Import lifecycle

1. The renderer requests events through the ChurchTools IPC handlers.
2. The main process initializes the provider with the configured instance URL and PAT, then retrieves events and related agenda/song/service data.
3. The renderer opens the preview. Selecting or cancelling an event must not create a category, project, or show.
4. The user confirms the selected agenda items, songs, and attachments.
5. `processChurchToolsImport` creates or updates the corresponding FreeShow content and persists it.
6. The imported project is opened after the import completes; calendar synchronization is handled separately.

Keep the preview phase side-effect free. This is important because users can inspect several events or cancel without expecting changes in their library.

## Security and network rules

- PATs are credentials. Never log them, include them in error messages, or forward them to a different origin.
- PAT requests require HTTPS. Plain HTTP is allowed only for loopback development hosts.
- Validate URLs before attaching authorization headers.
- Download-session cookies are scoped to the configured ChurchTools origin and must be cleared when the provider changes host or credentials.
- Bound attachment downloads by the configured size limit and handle failed/unsupported files as explicit per-file errors rather than aborting unrelated imports.
- Do not expose main-process filesystem paths or raw credential-bearing configuration to unrelated renderer components.

## Types and API response handling

- Put reusable API/domain contracts in `churchtools/types.ts`; keep UI-only state types near the component that owns them.
- Prefer `unknown` at untrusted boundaries (API JSON, IPC payloads, caught exceptions). Narrow and validate before reading properties.
- Use generic API response methods when the caller knows the expected response type. A generic type parameter is a compile-time contract, not runtime validation; validate external response shapes before relying on them.
- Avoid `any`, double assertions, and optional-property chains that hide malformed API data. If a ChurchTools endpoint has multiple response shapes, model those shapes explicitly and normalize them once at the API boundary.
- Keep the provider as the public facade. Renderer code should not reach into authentication or download-session internals.

## Comments and maintainability

Add comments for **why** a non-obvious constraint exists, especially around credential handling, response-shape differences, pagination, import idempotency, and preservation of user-edited shows. Do not narrate straightforward assignments or duplicate the function name in a comment. Public functions and cross-process contracts should have concise descriptions where their intent is not obvious.

Keep modules cohesive. API transport/authentication belongs in the main process; view state belongs in Svelte components; data conversion belongs in converter modules. Extract a helper when it has a clear domain responsibility or can be tested independently, not merely to reduce a line count.

## Tests and verification

Relevant tests currently include:

- `src/electron/contentProviders/churchtools/ChurchToolsProvider.test.ts`
- `src/frontend/converters/churchtoolsSongLyrics.test.ts`
- `src/frontend/converters/churchtoolsSongMatching.test.ts`
- `config/testing/churchtools-import-ui.test.ts`
- `config/testing/churchtools-settings-ui.test.ts`

Run the focused checks from the repository root:

```bash
npx vitest run --config config/testing/vitest.config.ts src/electron/contentProviders/churchtools/ChurchToolsProvider.test.ts src/frontend/converters/churchtoolsSongLyrics.test.ts src/frontend/converters/churchtoolsSongMatching.test.ts
npx tsc --noEmit --p config/typescript/tsconfig.electron.json
npm run build:frontend:prod
npx playwright test --config config/testing/playwright.config.ts config/testing/churchtools-import-ui.test.ts config/testing/churchtools-settings-ui.test.ts
 git diff --check
```

The full `npm test` suite also runs unrelated project checks and may report failures outside ChurchTools. Report focused and project-wide results separately. UI automation with mocked API responses does not replace a test against a real ChurchTools instance, multi-page datasets, or Windows/macOS runtime verification.

## Change checklist

- [ ] Update shared domain/IPC types when a payload changes.
- [ ] Keep PATs and session cookies confined to the main process and same-origin requests.
- [ ] Keep event preview free of persistent side effects.
- [ ] Preserve local songs and user-edited shows during re-import.
- [ ] Add tests for new response shapes and failure paths.
- [ ] Run focused tests, type checks, build, and `git diff --check`.
- [ ] Update this guide when responsibilities or data flow change.

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Toolchain (read first)

Requires **Node ≥ 20.12** — WXT's rolldown dependency imports `node:util.styleText`. On older Node you get `SyntaxError: ... does not provide an export named 'styleText'` during `wxt prepare`/build. Use `.nvmrc`:

```bash
nvm use && corepack enable pnpm   # corepack shim must be re-enabled after switching Node
```

pnpm is the package manager (pinned via `packageManager` field). On this machine pnpm v11 crashes; use **9.x**.

## Commands

```bash
pnpm install          # installs deps; postinstall runs `wxt prepare` to generate .wxt/ types
pnpm dev              # Chrome dev with HMR (auto-opens a browser instance)
pnpm dev:firefox      # Firefox dev
pnpm compile          # type-check only (tsc --noEmit)
pnpm build            # production build → .output/chrome-mv3
pnpm build:firefox    # → .output/firefox-mv2
pnpm zip              # store-ready zip
```

There is no test suite or linter configured.

## Architecture

WXT-based cross-browser extension (Chrome MV3 + Firefox MV2 from one source). React 19 + Tailwind v4 for UI, **RxJS as the reactive primitive**. WXT auto-derives the manifest from the `entrypoints/` directory; `wxt.config.ts` only adds the React module, the Tailwind Vite plugin, permissions, and host_permissions.

**Data model** (`utils/storage.ts`) — there is no built-in dictionary; all keywords are user-authored. Keywords (`userKeywordsItem`) and `settings` (`{ enabled }`) live in the `sync:` storage area, so they migrate across devices/browsers under the same account. `mergeKeywords()` (keyed by lowercased `term`, later wins) is used when adding/importing so a same-name term overrides. A `Keyword` carries `definition` (the primary explanation), optional `addedAt` (epoch ms), and — for AI-created entries — `tags` (domain names) plus `explanations` (domain → text); `definition` mirrors the first tag's explanation. `matcher`/`highlighter` only ever read `term`/`definition`.

**Reactivity (RxJS)** — everything updates live without reloads, built on one primitive: `item$(item)` in `storage.ts` wraps a WXT storage item as an Observable (emits current value, then every `.watch()` change incl. cross-device sync pushes). From it: `effective$ = combineLatest(settings, userKeywords) → {settings, keywords}` (shareReplay'd). UI components consume `item$` via the `useStorageItem` hook; the content script subscribes to `effective$`. The tooltip is a `BehaviorSubject` (`tooltip-bus.ts`). When adding features, prefer extending these observables over ad-hoc listeners.

**Content script pipeline** (`entrypoints/content/index.tsx`, the orchestrator) — `effective$.pipe(switchMap(...))` drives a "highlight session". Each emission tears down the previous session and, if enabled, starts a fresh inner Observable; the Observable's teardown is what makes cancellation correct (no manual generation counters):
1. `injectHighlightStyles()` adds page-level `<mark>` styles using `!important` (these marks live in the page DOM, not shadow DOM, so they must resist site CSS).
2. `highlighter.ts` walks text nodes (`TreeWalker`, skipping script/style/textarea/contenteditable/already-highlighted) and wraps matches in `<mark class="kh-highlight" data-kh-term>`. `matcher.ts` compiles all terms into one case-insensitive regex sorted longest-first, and enforces word boundaries for ASCII terms (so `API` doesn't match inside `rapidly`).
3. Initial full-page pass: `highlightInChunks()` collects text nodes once, then processes them in idle-scheduled chunks (`requestIdleCallback`) so large pages don't block the main thread; the session teardown cancels any unfinished chunk.
4. Incremental pass: a `MutationObserver` feeds a `Subject`; the stream `buffer(added$.pipe(debounceTime(300)))` accumulates additions during a burst and flushes 300ms after it settles, then `dedupeRoots()` collapses the batch to minimal non-nested roots before re-highlighting (avoids re-walking nested subtrees).
5. The explanation tooltip is a React+Tailwind component (`HighlighterApp.tsx`) mounted in a **Shadow DOM** via WXT's `createShadowRootUi` (Tailwind styles fully isolated). The page-side click listener (`fromEvent`) calls `tooltip.show(...)`; the React app subscribes to `tooltip.state$`.

There is intentionally no `enabled` flag in the click handler: when disabled, the session emits `EMPTY` and `clearHighlights()` removes all marks, so clicks find nothing.

**AI explain flow** (`background.ts` + `utils/ai.ts`) — right-click a selection → context menu (`contextMenus` permission) → background runs two steps: `analyzeDomains()` (asks the model for the domains where the term differs, returns a JSON array → `tags`) then `explainTerm(term, domain)` for the first tag. Both go through a DeepSeek/OpenAI-compatible `/chat/completions` (SW fetch bypasses page CORS). The result is a *candidate* `{tags, explanations:{[first]:def}}` shown in the tooltip — **not** written until the user clicks 添加到词库. In the tooltip, clicking a tag the user hasn't seen sends `kh:explain-domain` (content→bg); 重新生成 sends the same with `force` (current tag). Results cache in `aiCacheItem` (`local:`, capped) under `d:term` (domains) and `e:term:domain` (per-domain text), so revisiting a term/domain skips the API. Messages are typed in `utils/messages.ts` (`ExtMessage` bg→content: `explain-start/done/error` + `domain-done`/`domain-error`; `ContentMessage` content→bg: `domain-request`). The tooltip's `tooltip-bus.ts` holds `activeTag`/`domainLoading` and `mergeDomain()` folds incoming domain explanations into the working keyword. There is a single context menu item (Chrome collapses 2+ items from one extension into a submenu, so one top-level item is intentional). AI config (`aiConfigItem`: baseUrl/model/apiKey, DeepSeek default) is in `sync:`. Note: the session pipeline deliberately does **not** `tooltip.hide()` on re-scan, because confirming an add triggers a re-scan that would otherwise dismiss the result.

**Auto-scan** (opt-in, `settings.autoScan`, default off) — at `document_idle` the content script collects viewport-visible text (`collectVisibleText`, capped ~4000 chars) and sends `kh:scan-request`; the background runs `discoverKeywords()` (AI judges which terms are worth explaining, skips trivial ones) and replies `kh:scan-done` with `Keyword[]`, cached by `disc:<hash>` of the text. These page-local "auto keywords" live in a content-side `BehaviorSubject` and are merged with the user library via `combineLatest([effective$, autoKeywords$])` (user terms override); they highlight like any other keyword and show their AI definition on click, but are **not** persisted.

**Animations** — highlight entrance is a CSS `kh-appear` flash baked into the injected page styles (`injectHighlightStyles`), so it fires whenever a `<mark>` is created (staggered nicely by the chunked initial scan). The tooltip slides between positions when switching keywords: `HighlighterApp` keeps a `canTransition` ref so the first placement is jump (no corner-slide) and only subsequent moves animate `left/top`. Both honor `prefers-reduced-motion`.

**Config import/export** (`utils/config-file.ts`) — options page reads/writes JSON (`{ version, settings?, keywords }`, or a bare array). Import validates entries and merges into user keywords (same `mergeKeywords` override semantics). See `examples/sample-config.json`.

## Conventions

- Tailwind v4 is configless; each entrypoint imports `@import 'tailwindcss';` in its own `style.css`. The content script must use `cssInjectionMode: 'ui'` so WXT injects CSS into the shadow root.
- Import WXT APIs (`storage`, `browser`, `defineContentScript`, `createShadowRootUi`, etc.) from `#imports`; use the `@/` alias for project modules.
- No extension icons are bundled yet — drop `16/32/48/96/128` PNGs into `public/icon/` to have WXT pick them up.

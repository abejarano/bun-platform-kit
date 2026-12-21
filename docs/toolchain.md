# Bun 1.5 Toolchain

This repository targets **Bun 1.5.0 or newer** for both runtime and development. Bun 1.5 provides the type checker, bundler/declaration generator, formatter, and test runner used by the project. `typescript` and `prettier` are no longer direct dependencies.

This migration is a breaking release: Bun 1.5.0 is now required, and the package `exports` map exposes only the public root entry point (`bun-platform-kit`). Deep imports such as `bun-platform-kit/dist/adapters` are intentionally rejected instead of silently breaking against the bundled distribution.

## Requirements

- Bun `>= 1.5.0`.
- Import only from the package root (`bun-platform-kit`); package subpath imports are not exported.
- Legacy TypeScript decorators enabled in the consumer `tsconfig.json`:

```json
{
  "compilerOptions": {
    "experimentalDecorators": true,
    "emitDecoratorMetadata": true
  }
}
```

`reflect-metadata` remains a runtime dependency and is imported by the package entry point.

## Commands

| Task                      | Command                                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Install reproducibly      | `bun install --frozen-lockfile`                                                                               |
| Type check source         | `bun check --project tsconfig.json`                                                                           |
| Type check source + tests | `bun run typecheck` (runs both `tsconfig.json` and `tests/tsconfig.json`)                                     |
| Build package             | `bun run build` (`bun build src/index.ts --outdir dist --target node --format cjs --packages external --dts`) |
| Run tests                 | `bun test` / `bun run test`                                                                                   |
| Format                    | `bun run format` (`bun fmt`)                                                                                  |
| Verify formatting         | `bun run format:check` (`bun fmt --check`)                                                                    |
| Validate published files  | `bun run test:package` (packs the tarball and validates an isolated consumer installation)                    |
| Reproduce AOT smoke test  | `bun run test:aot` (packs, compiles the fixture, and validates real HTTP routes; experimental, not in CI)     |

## Type checking

`bun check` replaces `tsc --noEmit`. Both the source configuration and the test configuration use `strict: true`, keep `experimentalDecorators: true` and `emitDecoratorMetadata: true`, and list the native Bun declarations via `"types": ["bun"]` from `@types/bun`.

No `any`, `@ts-ignore`, or `@ts-nocheck` suppressions were introduced. A type error exits with a non-zero status.

## Native build evaluation

`tsc` was replaced by `bun build --dts` with these properties:

- **CommonJS preserved**: `--format cjs` and the existing `main`/`types` contract (`dist/index.js` and `dist/index.d.ts`). The package was not migrated to ESM.
- **Dependencies preserved**: `--packages external` keeps runtime dependencies external (`reflect-metadata`, Node built-ins); they are not bundled into the package output.
- **Public exports preserved**: all 36 runtime exports of the previous `dist/index.js` are present with the same names.
- **Declarations preserved**: declaration files are emitted per source module. The only differences from `tsc` output are `.js` extensions and explicit `/index.js` suffixes in relative import specifiers, which TypeScript and `bun check` resolve correctly.
- **Distribution layout change (breaking)**: runtime JavaScript is consolidated into a single `dist/index.js` bundle instead of one `.js` file per source module. To make this contract explicit, `package.json` defines an `exports` map with only the package root (`"."`) exposed. Imports from `bun-platform-kit` return all 36 public runtime exports; deep imports such as `bun-platform-kit/dist/adapters` fail in Bun, Node, and type checking. Internal modules are not part of the public API.
- **Legacy decorators**: consumer code with `experimentalDecorators` decorators was validated through `bun check` and runtime HTTP tests. The library source itself defines decorators as functions and does not use decorator syntax.
- **Known warning**: with `--format cjs`, `bun build --dts` warns that `.aot.ts` files are not emitted. This does not affect the current CommonJS package; an AOT-oriented distribution will be addressed separately.

`typescript` was removed after confirming the native build and checks succeeded without it.

## Formatter evaluation

`prettier` was replaced by `bun fmt`. On this repository, `bun fmt` produced byte-for-byte identical output to Prettier 3.9.6 on a copy of the tree, so the replacement is behaviorally equivalent while removing the dependency.

At migration time both `prettier --check .` and `bun fmt --check` reported the same 16 pre-existing files with formatting drift. Those unrelated files were not mass-reformatted in this change; only files created or modified here are formatted.

## Decorator compatibility

Legacy decorators are preserved. Source and built-package tests exercise `@Controller`, `@Get`, `@Post`, `@Put`, `@Patch`, `@Delete`, `@Use`, `@Body`, `@Param`, `@Query`, `@Headers`, `@Req`, `@Res`, `@Next`, and `@UploadedFile`. Metadata remains stored through `reflect-metadata` in both direct source execution and isolated tarball consumption. No migration to ECMAScript standard decorators was performed.

## Exploratory AOT test

A minimal consumer application is kept as a reproducible fixture in `tests/fixtures/aot/server.ts`. The fixture uses `BunKitServer`, a decorated controller with GET and POST routes, decorated parameters, middleware, `@Next()`, and a background service. It is also type checked with the tests configuration.

Run the exploratory AOT smoke test with:

```bash
bun run test:aot
```

The script packs the package, installs it into an isolated temporary consumer, runs `bun check --aot ./server.ts` and `bun compile ./server.ts --outfile server`, starts the compiled executable, and validates real HTTP requests:

- `GET /aot/hello/:name?greeting=...` returns `200` with expected JSON and middleware header.
- `POST /aot/echo` returns `201` with the body/query values resolved by decorators.
- `@Next()` injection returns a function, and unknown routes return `404`.
- Service startup is observed in the executable output before graceful shutdown.

Observations and limitations:

- `bun check --aot` and `bun compile` both succeeded and the executable behaved like the JIT runtime for these routes.
- Both commands emit warning `TS100014` from `reflect-metadata` because it defines properties on the built-in `Reflect`; the compiled executable still worked in this test, but this is a compatibility area to track.
- AOT compilation is experimental in Bun 1.5, builds only for the current platform, and is not an official requirement or supported distribution mode for this framework yet. `test:aot` is intentionally not part of CI.

## Package validation

`bun run test:package` runs `bun pm pack`, verifies the tarball contains only `README.md`, `package.json`, and the expected `dist` files, installs the generated tarball into a temporary isolated project, type checks the consumer with `bun check`, and runs an HTTP/WebSocket smoke test. The test verifies:

- Public imports and declaration resolution from the package name.
- Server initialization via `BunKitServer` and service startup.
- All legacy decorators and metadata over real HTTP requests.
- HTTP adapter behavior and `BunWebSocketAdapter` fallback behavior.
- CommonJS loading of the package and all 36 runtime exports through Node's `require`.
- Rejection of deep imports such as `bun-platform-kit/dist/adapters` by the `exports` map at type-check, Node runtime, and Bun runtime levels.
- That only expected files are packed and no runtime dependencies are missing.

# Contributing

Issues and pull requests are welcome. This is a personal project, so reviews are best-effort.

```bash
npm install
npm run typecheck
npm test          # unit tests; no network or accounts needed
npm run build
```

- Do not run `npm run test:e2e` unless you mean to: it runs real turns on your logged-in accounts.
- Any change to `src/shared/protocol.ts` must follow [docs/protocol.md](docs/protocol.md): new fields are optional, nothing is removed or narrowed, and new server behavior gets a feature name.
- Keep fixtures free of personal data. Use `/Users/alice`, `deck-host.example.ts.net` and `acme-app`.
- UI strings are Korean for now; keep new strings consistent with the existing ones.
- Add or update tests next to the code you change (`*.test.ts`).

## Repeat-mistake guards

Before you commit run `npm run guard` (the git hooks in `.githooks/` do it for you after `npm run hooks:install`). If a guard fails, fix the code as the message says and run it again until it passes. When an AI or a person makes the **same mistake twice**, don't write a note: add a guard or test in `scripts/guards/` and `src/guards.test.ts`. See [docs/GUARDS.md](docs/GUARDS.md).

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for an overview.

# app-kit

Shared logic of our Expo apps, see README.md (rules, release steps). `src/` compiles to CommonJS in `dist/`, so it works in
Metro, Jest, Node and Vite without configuration. `src/analytics.ts`, `updates.ts`, `chatwoot.ts` and `server.ts` must not
import React Native or Expo: servers install this package too. Check with `npm run typecheck && npm test`.

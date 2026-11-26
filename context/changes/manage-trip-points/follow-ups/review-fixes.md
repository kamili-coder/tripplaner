# Review follow-ups: manage-trip-points

Source: `context/changes/manage-trip-points/reviews/impl-review.md` (2026-11-26).

## For the PR description

- **New dependency:** `@radix-ui/react-label` (`^2.1.17`), emitted by `npx shadcn@latest add label`. It pulls in `@radix-ui/react-primitive@2.2.0`.
- **Side effect:** `@radix-ui/react-slot` moved from 1.3.3 to 1.5.0 in `package-lock.json` (still within the `^1.1.2` range in `package.json`). It backs `Button asChild` across the app. `npm run smoke` and the full E2E suite passed after the change (CLAUDE.md asks for smoke after dependency changes).

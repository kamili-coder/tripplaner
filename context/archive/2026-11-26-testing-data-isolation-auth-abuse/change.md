---
change_id: testing-data-isolation-auth-abuse
title: Data isolation, auth and abuse tests (test-plan Phase 3)
status: archived
created: 2026-11-26
updated: 2026-11-26
archived_at: 2026-11-26T14:29:09Z
---

## Notes

Open a change folder for rollout Phase 3 of context/foundation/test-plan.md: "Data isolation, auth and abuse".
Risks covered: #3, #4, #5. Test types planned: integration (local Supabase, two accounts), extended smoke.
Risk response intent: #3 - user B cannot read, change or delete user A's plan even knowing its identifier ("signed in" is not "owner"); #4 - no session means redirect from protected routes while a valid session is not rejected (green sign-in smoke does not prove route protection); #5 - oversized or odd city input is rejected server-side and excess Gemini calls are limited (client-side validation is not enough).
After creating the folder, follow the downstream continuation rule.

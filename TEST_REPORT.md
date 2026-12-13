# eventmaxx test report

13 December 2026 · Windows · Node.js 24.19.0 · npm 11.17.0 · Application revision `5c1582b`

**324 tests passed across 25 files.** Both packages installed from their lockfiles in a separate checkout directory. The review used temporary databases, synthetic accounts and local mail previews.

| Check | Backend | Frontend |
| --- | ---: | ---: |
| Vitest | 267 / 267 | 57 / 57 |
| Test files | 18 / 18 | 7 / 7 |
| Failed or skipped | 0 | 0 |
| TypeScript | Passed | Passed |
| Build | Passed | Passed |
| ESLint | No script configured | Passed |

## Reproduce the suite

Run from the repository root with Node.js 24. The tests manage their own fixtures. No running server or SMTP credentials are needed.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
npm.cmd --prefix backend run typecheck
npm.cmd --prefix frontend run lint
npm.cmd --prefix backend run build
npm.cmd --prefix frontend run build
npm.cmd --prefix backend test
npm.cmd --prefix frontend test
```

The frontend build includes its TypeScript check. See the [quick start](README.md#quick-start) for a live two-account walkthrough.

## Required behavior

| API operations | Checks | Primary tests |
| --- | --- | --- |
| `POST /api/auth/register` and `POST /api/auth/login` | Default user role, input validation, duplicate accounts, password hashing, invalid credentials and JWT validation | [Registration](backend/test/registration.test.ts), [login](backend/test/login.test.ts), [authentication](backend/test/authentication.test.ts) |
| `POST /api/events`, `PUT /api/events/:id`, `DELETE /api/events/:id` and `POST /api/events/:id/add-seats` | Admin permissions, duplicate codes on create and update, invalid capacity changes and protected deletion | [Events](backend/test/events.test.ts), [admin UI](frontend/src/admin/Admin.test.tsx) |
| `GET /api/events` and `GET /api/events/search` | Upcoming cutoff, name, venue, category, inclusive date and price bounds, sorting and pagination | [Events](backend/test/events.test.ts), [customer UI](frontend/src/customer/Customer.test.tsx) |
| `POST /api/events/:id/book` | Positive whole quantities, capacity, start time, price snapshot, confirmed receipt, retry behavior and rollback after an insert failure | [Booking](backend/test/booking.test.ts) |
| `GET /api/bookings/me` and `POST /api/bookings/:id/cancel` | Buyer isolation, history, start-time cutoff, one-time seat restoration, state after repeated cancellation and waitlist allocation | [Booking](backend/test/booking.test.ts), [waitlist](backend/test/waitlist.test.ts) |

## Browser and integration checks

These are separate local checks outside the 324 Vitest cases.

- **Two accounts.** In Chrome, an organizer created and edited an event. An ordinary buyer could search and book both seats for ₹900.50 but could not use admin controls. Cancellation restored both seats. The organizer added seats and deleted an unused event. An event with booking history remained protected.
- **Waitlist and tickets.** Tested withdrawal, rejoining, promotion, three local mail previews and individual ticket downloads. Decoded a generated PNG both from an image and through a simulated camera stream. Verified admission, duplicate rejection and the cancellation lock after redemption. Checked analytics totals and filtering across screen widths from 320 to 1440 pixels.
- **Combined build.** The compiled server returned the SPA on direct navigation to `/register`, served its CSS, JavaScript and icon, and returned the health and OpenAPI documents. Missing API routes stay API errors. The advanced browser walkthrough also ran with Express serving both packages.
- **Accessibility.** Automated axe-core scans reported zero violations in 12 checks covering sign-in, registration, discovery, filters, checkout, history, waitlist, desktop and mobile management, event creation, check-in and analytics. Escape dismissed the booking dialog.

Physical camera hardware, live email delivery to external recipients and a hosted deployment were outside this run. Automated accessibility checks do not establish full conformance. The counts measure passing cases, not line coverage.

## Regression findings and TDD history

The clean install under a hidden directory exposed HTTP 500 errors loading Swagger assets. Resolving the assets relative to the package directory fixed the issue in `9a5e00a`. The combined server test first failed on a direct SPA link and passed after the optional frontend directory was supported.

| Change | Test commit | Implementation | Refactoring |
| --- | --- | --- | --- |
| Registration | `0f2c9d9`, `11d4999` | `7634f5b` | `3fc8367` |
| Cancellation | `5bbcf27` | `194da2f` | `9d792c2` |
| Waitlist | `e3736bc` | `8d8da11` | — |
| Combined server | `e534e5f` | `5c1582b` | — |

## Results by file

Counts taken from the Vitest JSON reports for this run.

| Test file | Passed |
| --- | ---: |
| [backend/test/analytics.test.ts](backend/test/analytics.test.ts) | 15 |
| [backend/test/authentication.test.ts](backend/test/authentication.test.ts) | 13 |
| [backend/test/booking.test.ts](backend/test/booking.test.ts) | 50 |
| [backend/test/email-delivery.test.ts](backend/test/email-delivery.test.ts) | 10 |
| [backend/test/email.test.ts](backend/test/email.test.ts) | 3 |
| [backend/test/errors.test.ts](backend/test/errors.test.ts) | 10 |
| [backend/test/events.test.ts](backend/test/events.test.ts) | 80 |
| [backend/test/frontend.test.ts](backend/test/frontend.test.ts) | 2 |
| [backend/test/logging.test.ts](backend/test/logging.test.ts) | 8 |
| [backend/test/login.test.ts](backend/test/login.test.ts) | 7 |
| [backend/test/openapi.test.ts](backend/test/openapi.test.ts) | 9 |
| [backend/test/promote-admin.test.ts](backend/test/promote-admin.test.ts) | 2 |
| [backend/test/rate-limit.test.ts](backend/test/rate-limit.test.ts) | 7 |
| [backend/test/registration.test.ts](backend/test/registration.test.ts) | 10 |
| [backend/test/sessions.test.ts](backend/test/sessions.test.ts) | 15 |
| [backend/test/setup.test.ts](backend/test/setup.test.ts) | 5 |
| [backend/test/tickets.test.ts](backend/test/tickets.test.ts) | 10 |
| [backend/test/waitlist.test.ts](backend/test/waitlist.test.ts) | 11 |
| [frontend/src/Advanced.test.tsx](frontend/src/Advanced.test.tsx) | 11 |
| [frontend/src/App.test.tsx](frontend/src/App.test.tsx) | 13 |
| [frontend/src/Login.test.tsx](frontend/src/Login.test.tsx) | 6 |
| [frontend/src/Registration.test.tsx](frontend/src/Registration.test.tsx) | 5 |
| [frontend/src/admin/Admin.test.tsx](frontend/src/admin/Admin.test.tsx) | 10 |
| [frontend/src/api/session.test.ts](frontend/src/api/session.test.ts) | 3 |
| [frontend/src/customer/Customer.test.tsx](frontend/src/customer/Customer.test.tsx) | 9 |
| **Total** | **324** |

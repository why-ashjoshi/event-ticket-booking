# AI contributions by milestone

[Back to eventmaxx](../README.md) · [My AI Usage](../README.md#my-ai-usage) · [Conversation index](../prompts/README.md)

## Planning and authentication

OpenAI Codex assisted with interpreting the brief, planning milestones, and setting up the backend, database connection, tooling, and infrastructure tests. Codex wrote the registration tests and implemented the users table, registration endpoint, input validation and salted scrypt password hashing. The first registration test failed with HTTP 404 before the route existed. Further tests covered persistent storage, duplicate emails and attempts to assign a role at registration.

Codex wrote the login and permission tests, implemented password verification and JWT handling with `jose`, and added the access checks for event and booking requests. The initial tests used temporary handlers until the event and booking routes were available.

## Events and search

Codex wrote the event creation, listing, database upgrade and admin setup tests and implemented those features. It checked duplicate event codes using concurrent requests and tested the upcoming-event cutoff with a controlled clock.

Codex wrote the search tests and implemented the filters using bound SQLite parameters. The tests cover literal text, time zone offsets, inclusive boundaries, combined filters and invalid ranges.

Codex implemented the admin update, seat addition and deletion routes and wrote tests for conflicting edits, simultaneous increments and deletion retries. A failing test exposed SQLite ID reuse, which led to a migration that preserves existing events and retires deleted IDs. A two-server check exposed a lock conflict during seat additions. Codex reproduced it with a second SQLite connection and enabled write-ahead logging with a two-second lock timeout.

## Booking and cancellation

Codex wrote the booking tests, added the bookings schema and implemented the transaction that reserves seats and saves the purchase. It replaced the temporary deletion check with a real booking, simulated a failed insert to verify rollback, and ran two servers against the same SQLite file to check the last-seat race.

Codex wrote the booking history and cancellation tests and implemented both endpoints. It tested buyer isolation, changes to event schedules, simultaneous cancellation attempts and rollback after a failed seat update. It also updated the capacity check to account for confirmed tickets that might later be returned.

## Retries, rate limits and API documentation

Codex wrote nine failing tests for booking retries and implemented the optional `Idempotency-Key` header and database migration. It verified that an existing booking survived the upgrade and that 20 pairs of simultaneous requests across two servers produced exactly 20 bookings.

Codex wrote the rate limit tests and implemented the Express middleware and SQLite counters. It ran two compiled servers against one database to check simultaneous login requests, separate IP quotas, restart persistence and recovery from a database lock.

Codex wrote the OpenAPI definitions, integrated Swagger UI and added tests for document validity, access requirements and working request and response examples. It also exercised JWT authorization, event creation, checkout, history and cancellation in headless Chrome using an in-memory database.

Codex added optional pagination and sorting to event listing, search and booking history. It wrote tests for stable ordering, filtered counts, buyer isolation and invalid options, updated Swagger UI and verified paginated requests in Chrome.

## References, tickets and analytics

Codex implemented booking references, buyer-specific lookup and a database upgrade for earlier purchases. It tested collisions, rollback, retries, cancellation and Swagger UI, and verified that 2,503 existing bookings retained their original data and received distinct references in a temporary database.

Codex implemented per-ticket QR generation, admin verification and redemption, and the cancellation checks. Tests decoded actual PNGs. Codex also exercised Swagger UI in Chrome and ran two API servers against one temporary database to check simultaneous scans and cancellation races.

Codex wrote the admin analytics tests and implemented the aggregate query, filters, ranking, numeric range checks and Swagger documentation. It checked the results in Chrome after QR admission and compared the API with independent totals from 20,000 synthetic bookings across 200 events.

## Errors and logging

Codex wrote the centralized error handling tests, implemented the shared middleware and error codes, switched authentication tests to real routes and updated Swagger. It reproduced and fixed incorrect HTTP 500 responses for corrupt compressed requests, then checked errors in development and production modes and in Chrome.

Codex wrote the structured logging tests and implemented request IDs, JSON logs, level filtering and OpenAPI response headers. It matched 44 responses to individual log records on a local production-mode server using an in-memory database, including concurrent requests and a rate-limited login.

## Waitlist, email and sessions

Codex wrote waitlist tests and implemented the database upgrade, private queue endpoints, automatic booking and Swagger documentation. It fixed a migration issue affecting early event-only databases, checked the workflow in Chrome and verified queue order and capacity across two local API servers sharing one temporary database.

Codex wrote the email tests and implemented the SQLite outbox, HTML and plain-text templates, preview files, SMTP delivery and retry worker. It verified all three messages against a local STARTTLS inbox with synthetic accounts, checked the HTML at two screen widths and fixed attempt counting after an interrupted final send.

Codex wrote the session tests and implemented short-lived access JWTs, rotating refresh cookies, reuse detection and logout for one or all sessions. It updated test fixtures, Swagger and the login guide, verified cookie behavior in Chrome, exercised simultaneous refresh requests across two API servers and corrected an expiry precision issue.

## Frontend

Codex planned the frontend, scaffolded React, TypeScript, Tailwind and the test tooling, and created the initial guest screen and original ticket artwork. It wrote tests for navigation, API failures and retries, then checked mobile and desktop layouts and the same-origin proxy in Chrome. A browser walkthrough led to clearer feedback after a successful recheck and hiding the docs link when the service is unreachable.

I chose the eventmaxx name, palette and retro pixel-art direction. Codex designed the concert scene and ticket interface, wrote the registration, login and session tests and implemented the forms, validation, session renewal, route checks and sign-out. Codex used Chrome and a temporary SQLite database to check browser behavior.

Codex wrote the customer journey tests and implemented the event dashboard, original category illustrations, search, sorting, pagination, checkout, booking history and cancellation. It checked responsive layouts and exercised a lost booking response, reference lookup with a second account and seat restoration in Chrome using temporary test data.

Codex wrote the admin interface tests, built the event list, shared editor, live preview, seat and deletion controls, and checked the two-account walkthrough in Chrome at desktop and phone widths against the Express API and a disposable SQLite database.

Codex wrote tests and implemented the waitlist, ticket downloads, scanner, admission workflow and analytics. Chrome checks used a temporary database, local email previews, real generated ticket PNGs and a simulated camera stream. Physical camera hardware was not tested.

## Review and deployment

During final review, Codex fixed Swagger asset loading in a hidden directory, added tests and a combined startup option, reran both suites and checked the browser workflows. It also prepared screenshots, the [test report](../TEST_REPORT.md), this documentation and the local Git bundle.

Following the Codex review, Antigravity re-verified the backend and frontend typechecks, ESLint, builds and all 324 tests, added the [GitHub Actions CI workflow](../.github/workflows/ci.yml), added the Node.js 24 [Dockerfile](../Dockerfile), [render.yaml](../render.yaml) Blueprint, and optional `ADMIN_EMAIL`/`ADMIN_PASSWORD` startup seeding (`backend/src/bootstrap-admin.ts`), and prepared the final Git bundle and GitHub submission steps.

I requested a default catalogue after a Render reset. Codex wrote the tests, sample event data and startup logic, then checked the six event cards and mobile checkout locally in Chrome.

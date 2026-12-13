# eventmaxx — Event Ticket Booking System

Find upcoming events, book a group of tickets and manage the booking from a phone or desktop. Organizers can change capacity, admit individual ticket holders and track sales. This Incubyte TDD assessment uses a React and Tailwind frontend, an Express API in TypeScript and a file-backed SQLite database.

[Quick start](#quick-start) · [Screenshots](#screenshots) · [Test report](TEST_REPORT.md) · [API documentation](#explore-the-api-with-swagger-ui) · [My AI Usage](#my-ai-usage)

## Quick start

Use Node.js 24 and npm. If you received the Git bundle, open PowerShell in its directory and run `git clone .\Yash-Joshi.bundle eventmaxx`, then `cd eventmaxx`. From the repository root, install both locked dependency sets, build and serve the whole app on one port.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
npm.cmd --prefix backend run build
npm.cmd --prefix frontend run build
npm.cmd --prefix backend run start:full
```

Open [eventmaxx](http://localhost:3000) and keep the terminal running. If port 3000 is in use, set `$env:PORT = "3100"` before starting and use that port in the URL. The [health endpoint](http://localhost:3000/api/health) should return `{"status":"ok"}`. In macOS or Linux shells use `npm` in place of `npm.cmd`.

### Try a booking on an empty database

1. Register `organizer@example.com` with a password of your choice. All new accounts start as ordinary users.
2. Open another PowerShell window in the repository root. Run `npm.cmd --prefix backend run admin:promote -- organizer@example.com`. Use the same `DATABASE_PATH` in both windows if you changed it. Sign in again as the organizer.
3. Under **Admin → Create event**, set a unique code, a future date, two seats and a price of ₹450.25. Enter a name, venue and category, then save.
4. In a private window, register a different buyer, sign in and book both tickets. The total should be ₹900.50. Refresh the organizer's list to see the sold-out event.
5. In the buyer's **My bookings**, cancel the booking. With nobody on the waitlist, both seats become available again. The cancelled record stays in history.

Stop with Ctrl+C. For subsequent runs use the last command alone unless code or dependencies changed. The separate development servers below support live editing.

## Screenshots

These captures use synthetic accounts and events in a disposable database. The mobile examples show independent interactions.

![Explore with search, sorting, available tickets and sold-out events](docs/screenshots/explore.png)

<p>
  <img src="docs/screenshots/filters.png" width="31%" alt="Filter events by venue, category, dates and prices">
  <img src="docs/screenshots/checkout.png" width="31%" alt="Review a two-ticket purchase and total">
  <img src="docs/screenshots/bookings.png" width="31%" alt="Find a booking, show tickets or cancel">
</p>

![Organizer event list with edit, add seats and delete controls](docs/screenshots/admin.png)

[Sign in](docs/screenshots/login.png) · [Create an event](docs/screenshots/new-event.png) · [Waitlist](docs/screenshots/waitlist.png) · [Check-in](docs/screenshots/check-in.png) · [Analytics](docs/screenshots/dashboard.png)

## Hosting considerations

The combined build needs a Node.js 24 process and a persistent, writable volume for `DATABASE_PATH` and SQLite journal files. Build both packages with development dependencies installed. Run `npm --prefix backend run start:full` on the host's `PORT`. Serve the app and API together over HTTPS, preserve the original request host and set `NODE_ENV=production` with a stable, randomly generated `JWT_SECRET` of at least 32 bytes in the host's secret settings. On hosted platforms without shell access, optionally set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in environment secrets to seed an organizer account on startup. The repository includes a Node.js 24 [Dockerfile](Dockerfile) and [render.yaml](render.yaml) Blueprint (note that Render's free plan uses an ephemeral filesystem that resets on redeploy/sleep unless upgraded with a persistent disk). See [booking emails](#booking-emails) before enabling SMTP. The default writes private local previews. No hosted service is required for local review.

### Demo events

On Render, a new SQLite database starts with [six upcoming events](docs/screenshots/demo-events.png) scheduled 3 to 30 days after creation. Five have seats available, including the free Indie Game Jam. City Street League starts sold out so buyers can try the waitlist. These are ordinary events and appear in analytics.

The initial schema transaction inserts the catalogue once. Reopening the same database preserves edits, seat counts and deletions. A reset creates a new catalogue with new dates. It cannot recover previous accounts or bookings.

The Blueprint sets `SEED_DEMO_EVENTS=true`. When the setting is absent, the server uses [Render's built-in RENDER variable](https://render.com/docs/environment-variables). Set `SEED_DEMO_EVENTS=false` to disable the sample events. For a local preview after building, use a new database filename and run these commands from the repository root.

```powershell
$env:SEED_DEMO_EVENTS = "true"
$env:DATABASE_PATH = "data/demo.sqlite"
npm.cmd --prefix backend run start:full
```

## Run the backend

Install Node.js 24 with npm. From the repository root, run these commands in PowerShell:

```powershell
cd backend
npm.cmd ci
npm.cmd run dev
```

The server opens the database at `backend/data/events.sqlite` when started from the backend directory and defaults to port 3000. Visit `http://localhost:3000/api/health` for the database health check. A successful request returns `{"status":"ok"}`.

Set `DATABASE_PATH` to choose a different database file and `PORT` to choose a different port. Data files are excluded from Git. Stop the server with Ctrl+C.

## Run the frontend

The eventmaxx React SPA uses TypeScript, React Router, Tailwind CSS, React Hook Form and Zod. The orange, black and white ticket design includes an original pixel-art concert scene and locally bundled Jersey 10 and DM Sans fonts.

Leave the backend running. Open a second PowerShell terminal at the repository root, using Node.js 24.

```powershell
cd frontend
npm.cmd ci
npm.cmd run dev
```

Open [eventmaxx](http://localhost:5173). The sign-in screen checks `/api/health`. Use the refresh button to check again after starting the backend. **API docs** in the sign-in footer opens Swagger UI through the same proxy.

1. Choose **Create account**. Enter an email address, a password and the same password again. Only the email and password go to the server. Registration always creates an ordinary user.
2. Sign in with the prefilled email and your password. The app returns to the requested protected page or opens `/events`.
3. Reload to restore your session. Visit `/admin/events` as a regular user to see the access restriction. **Sign out** ends the current browser session.

The access token stays in memory. The browser handles the HttpOnly refresh cookie. Protected API requests can refresh once on a 401 and retry once. Where supported, Web Locks serialize cookie updates across tabs and BroadcastChannel signals account changes without sharing tokens.

### Try the customer journey

The catalogue uses real API data. Try the [demo events](#demo-events) on a fresh database or follow the [admin workflow](#manage-events-as-an-admin) to create your own.

1. **Explore** lists up to 12 upcoming events per page. Search by event name or open **Filters** for venue, exact category, local start and end dates, and minimum and maximum prices in INR. Sort by date or price in either direction. The URL preserves the search, filters, ordering and page.
2. **Book** opens a review dialog. Select a whole number of tickets and check the estimated total. The receipt shows the booking reference and the actual price recorded by the API. Events that have started, sold out or reserved seats for the waitlist cannot be booked directly.
3. If the connection drops, use **Retry booking** inside the same dialog. This reuses the original idempotency key. Closing the dialog or reloading ends that attempt. Check **My bookings** before starting another purchase.
4. **My bookings** lists the signed-in user's purchases and lets them look up a reference. Confirm cancellation to release every ticket in an eligible booking. The cancelled entry remains in history. TanStack Query refreshes the affected lists after changes. Waitlisted groups can receive released seats automatically.

### Manage events as an admin

Register a separate organizer account. From the `backend` directory, run the following command with that account's registered email. Use the same database path as the server. This grants admin privileges to the selected account.

```powershell
npm.cmd run admin:promote -- organizer@example.com
```

Sign in or reload the browser to refresh the account role. Choose **Admin** in the navigation or open [Manage events](http://localhost:5173/admin/events). Ordinary users cannot open the admin screens. Express also checks the role for every management request.

- **Create event** shows a live preview. Enter a unique code, name, category, venue, future date and time, ticket price in INR and initial seat count. The form identifies your browser’s time zone and saves a UTC timestamp. Zero price means free admission. Zero seats means sold out.
- **Edit** sends only changed details. Seat availability is managed separately. Search the upcoming list by name, use the page controls or refresh to see recent sales.
- **Add seats** accepts a positive whole number. Confirm the increase once. The result reports availability after waitlist processing. If the connection drops, check current inventory before adding seats again.
- **Delete** asks for confirmation. An event with booking history stays in the system even when all its bookings were cancelled.

### Two-account walkthrough

Use two independent browser profiles for the organizer and buyer. Tabs sharing a session synchronize account changes.

1. As the organizer, create a future event with two seats and a distinctive venue. Edit the price to ₹450.25. Try reusing its event code and check that the form retains the draft and explains the conflict.
2. As the buyer, confirm that the admin URL is blocked. Filter by venue in **Explore**, book both tickets and verify the ₹900.50 receipt and disabled **Book** button.
3. Cancel the purchase in **My bookings**. Confirm that the cancelled record remains and that both seats return if there is no waitlist.
4. As the organizer, refresh and verify that booking history prevents deletion. Add three seats and verify five available. Create and delete a separate unused event.

### Waitlist, QR admission and reports

Use two separate browser profiles to try the full workflow. For a quick check-in demo, schedule a two-seat event starting in 45 minutes. The organizer can book both seats from **Explore**.

1. In the buyer profile, choose **Join waitlist** on the sold-out event. Enter the group size and agree to automatic booking at the price when joining. The group keeps its place as a unit. **Waitlist** shows pending requests and positions, refreshes every 15 seconds while entries are pending and offers a confirmed withdrawal.
2. In the organizer profile, cancel the original booking. The first waiting group receives a confirmed booking once enough seats open. The local email worker writes a promotion preview in the default preview mode. In the buyer profile, open **My bookings** and choose **Show tickets**. Each ticket has a separate QR code and PNG download. Keep the codes private.
3. In **Admin → Check-in**, select the event. The list includes events that have started. Scan a QR with the camera, upload its image, or paste the complete decoded ticket code. Image decoding runs in the browser. For camera access use localhost or HTTPS and allow camera permission.
4. Choose **Verify ticket**. During the admission window, choose **Redeem ticket** and wait for **Admitted** before letting a person in. The window starts two hours before the event and closes six hours after its start. A repeat redemption fails. After any ticket in a booking is used, cancellation is unavailable for the whole booking.
5. Open **Admin → Analytics** to review revenue, capacity, attendance, cancellations and the five best-selling events. Totals cover the complete filtered set even when the event table spans several pages. Use **Refresh report** after changes in another session.

### Frontend configuration and checks

Vite forwards `/api`, `/api-docs` and `/openapi.json` to `http://127.0.0.1:3000` and preserves the browser's Host header for origin checks. If your backend uses another port, set `$env:API_TARGET = 'http://127.0.0.1:3001'` before starting Vite. Keep credentials and signing keys in the backend.

Run checks from `frontend`. Component tests use controlled API responses and work without a running server.

| Command | Purpose |
| --- | --- |
| `npm.cmd test` | Run Vitest and React Testing Library in jsdom |
| `npm.cmd run test:watch` | Rerun affected tests during development |
| `npm.cmd run lint` | Check TypeScript and React Hooks with ESLint |
| `npm.cmd run typecheck` | Check strict TypeScript types |
| `npm.cmd run build` | Type-check and generate static assets in `frontend/dist` |
| `npm.cmd run preview` | Serve the built app locally at [port 4173](http://localhost:4173) |

For deployment, route API and documentation requests to Express before serving the SPA fallback for frontend paths. Keep the frontend and API on one HTTPS origin. The local Vite proxy only runs during development and preview.

## Explore the API with Swagger UI

With the backend running, open [Swagger UI](http://localhost:3000/api-docs) or download the [OpenAPI 3.0.3 document](http://localhost:3000/openapi.json). Substitute your port if you changed `PORT`. The server hosts the UI assets and the specification locally.

1. Under **Authentication**, expand `POST /api/auth/register`, choose **Try it out**, enter test credentials and select **Execute**. Skip this step if you already have an account.
2. Execute `POST /api/auth/login` with the same credentials. Copy the `token` value without quotes.
3. Select **Authorize**, paste just the token under **bearerAuth**, then select **Authorize** and **Close**. Leave **refreshCookie** empty. The browser sends that cookie automatically. Reloading Swagger clears its bearer token while the cookie remains available.
4. Execute `GET /api/events`. For an empty database, follow the admin promotion instructions below, then create an event under **Administration**.
5. Under **Bookings**, use the returned event ID to book two tickets. Enter a unique `Idempotency-Key` to try a safe retry.
6. Under **Tickets**, enter the numeric booking ID and ticket number 1 or 2 to get a QR image. For a cancellation demo, use an upcoming booking with no redeemed tickets.
7. As an admin, open **Administration** and execute `GET /api/admin/analytics` to see how those purchases, cancellations and check-ins affect the totals.

**Try it out sends real requests to the running API.** Changes affect its configured database and requests count toward the usual rate limits. Loading the documentation itself uses no API quota.

When changing a route, update its definition in `backend/src/docs/openapi.ts` and the shared schemas in `backend/src/docs/schemas.ts`. Run `npm.cmd test -- test/openapi.test.ts` from `backend` to validate the specification and exercise the sample requests against an isolated database.

## Handle API errors

Use the HTTP status and `X-Error-Code` response header for client logic. The JSON body contains a message you can display. For example, a malformed JSON request to `POST /api/auth/login` returns this response.

```http
HTTP/1.1 400 Bad Request
Content-Type: application/json; charset=utf-8
Cache-Control: no-store
X-Error-Code: INVALID_JSON

{"error":"Malformed JSON body."}
```

| HTTP status | Error codes | What to do |
| --- | --- | --- |
| 400 | `BAD_REQUEST`, `INVALID_JSON`, `INVALID_PATH` | Check the input, compression, JSON syntax or URL encoding. |
| 401, 403 | `UNAUTHORIZED`, `FORBIDDEN` | Check credentials or sign in again for 401. For 403, check the account role. |
| 404 | `ROUTE_NOT_FOUND`, `NOT_FOUND` | Check the method and path for a missing route. For a missing resource, check the ID and account. |
| 409 | `CONFLICT` | Refresh the relevant record and check the message before trying again. |
| 413, 415 | `PAYLOAD_TOO_LARGE`, `UNSUPPORTED_ENCODING` | Keep JSON within 100 KiB after decompression and use a supported encoding such as uncompressed UTF-8. |
| 422 | `UNPROCESSABLE_ENTITY` | Narrow the dashboard filters to keep totals within the supported numeric range. |
| 429, 503 | `RATE_LIMITED`, `DATABASE_BUSY` | Wait for the number of seconds in `Retry-After`. Reuse the original checkout key when retrying a purchase. |
| 500 | `INTERNAL_ERROR`, `BOOKING_FAILED`, `TICKET_FAILED` | Check booking or ticket state before retrying a write. The response omits internal exception details. |

The shared Express middleware in `backend/src/errors.ts` sends these responses. When adding a route, throw an `ApiError` with a client-safe message for expected failures. Let unexpected exceptions propagate to the middleware. Run `npm.cmd test -- test/errors.test.ts` from `backend` to check the error contract.

## Trace a request

Every response includes a fresh `X-Request-Id` UUID, even if logging is disabled. The server ignores IDs supplied by clients. Copy the ID from the response headers in Swagger UI or the browser's Network panel and search the server output for that value.

The API writes one JSON object per line to standard output. To see the stream without npm script banners, run `npm.cmd run build` and then `node dist/server.js` from `backend`. A rate-limited login produces a record like this one.

```json
{"timestamp":"2026-12-13T08:55:46.476Z","event":"http.request","level":"warn","requestId":"3220ef96-60bf-456a-b903-a5783d30dfec","method":"POST","route":"/api/auth/login","status":429,"durationMs":1.05,"errorCode":"RATE_LIMITED"}
```

Set `LOG_LEVEL` before starting the server. For example, use `$env:LOG_LEVEL = 'warn'` in PowerShell to keep warnings and errors. Use `Remove-Item Env:LOG_LEVEL` to restore the default.

| Level | Records emitted |
| --- | --- |
| `info` (default) | Startup, graceful shutdown and all requests |
| `warn` | HTTP 4xx, interrupted requests and HTTP 5xx |
| `error` | HTTP 5xx only |
| `silent` (default in tests) | None |

Invalid levels stop startup. The server writes no log files of its own. Each completed request records its duration in milliseconds and any public `X-Error-Code`. An interrupted response records `http.aborted` with a null status. Timestamps use UTC.

Only server-defined route templates such as `/api/events/:id/book` appear in logs. Unmatched paths and requests rejected before route selection have a null route. The logger omits raw URLs, query values, client headers, IP addresses, request and response bodies, database messages and stack traces. Run `npm.cmd test -- test/logging.test.ts` to check correlation, filtering and privacy.

## API rate limits

Each counter starts a 60-second window on its first request. Login, registration, token refresh and purchase requests count toward both the general limit and their own limit. `GET /api/health` is exempt.

| Requests | Limit per window | Counted by |
| --- | ---: | --- |
| All requests under `/api` except the health check | 100 | IP address |
| `POST /api/auth/register` | 5 | IP address |
| `POST /api/auth/login` | 10 | IP address |
| `POST /api/auth/refresh` | 30 | IP address |
| `POST /api/events/:id/book`, across all events | 10 | Signed-in account |

The general check runs before JSON parsing. The route checks count attempts that reach the route, including invalid credentials and booking retries. The purchase limit applies after authentication. Hitting the purchase limit alone leaves booking history and cancellation available.

Responses report the last limit checked in `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset` (seconds). On HTTP 429, wait the number of seconds in `Retry-After`. A rejected request does not extend the window. Retry the same checkout with its original `Idempotency-Key` to avoid buying twice.

Servers sharing the SQLite file share counters across restarts. Each limited request writes to SQLite, and the API periodically removes expired counters during traffic. If the database stays busy past the write timeout, the limiter returns HTTP 503 with a one-second retry delay. The API uses the direct connection address and ignores forwarded IP headers. Behind a reverse proxy, clients will share the proxy's quota unless Express is configured for the trusted proxy. Adjust the default limits in `backend/src/rate-limit.ts`.

## Register an account

Send a JSON body with `email` and `password` to `POST /api/auth/register`. For example, with the API running, open a second PowerShell window and run:

```powershell
Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/auth/register' -ContentType 'application/json' -Body '{"email":"demo@example.com","password":"ExamplePassword123!"}'
```

The API returns HTTP 201 with the user's ID, normalized email and default role (`user`). It trims surrounding spaces and lowercases the email. Registering that email again returns 409. Supplying a role, an invalid email, or a missing or blank password returns 400.

## Log in

Use the registered credentials in the second PowerShell window. PowerShell stores the cookie in `$browserSession` and the access token in `$session.token`.

```powershell
$authUrl = 'http://localhost:3000/api/auth'
$session = Invoke-RestMethod -Method Post -Uri "$authUrl/login" -SessionVariable browserSession -ContentType 'application/json' -Body '{"email":"demo@example.com","password":"ExamplePassword123!"}'
$session.user
$headers = @{ Authorization = "Bearer $($session.token)" }
```

Login returns HTTP 200 with `user` and a signed `token` valid for up to 15 minutes. A separate `Set-Cookie` header starts a seven-day session. Signing in again with that cookie replaces the previous session. Invalid input returns 400. An unknown email and an incorrect password both return 401 with the same message.

Requests under `/api/events`, `/api/bookings`, `/api/waitlist` and `/api/admin` require an `Authorization: Bearer <token>` header. Use `-Headers $headers` with PowerShell requests. The API verifies the JWT, checks its session and reads the account's current role from SQLite. Missing or invalid tokens return 401. Event creation requires an admin and returns 403 for ordinary users.

### Refresh and logout

| Endpoint | Credentials and result |
| --- | --- |
| `POST /api/auth/refresh` | Send the current cookie. Returns 200 with a fresh `token`, current `user` and a replacement cookie. A missing, invalid, expired or reused cookie returns 401. |
| `POST /api/auth/logout` | Revokes the session identified by the cookie. If no matching cookie exists, a valid bearer token can identify the session. Clears the cookie and returns 204, including on retries. |
| `POST /api/auth/logout-all` | Requires a valid bearer token. Revokes every session for that account, clears the cookie and returns 204. |

All three calls use an empty body. To renew access in the same PowerShell window, run both lines together. Update any copies of `$headers` used for purchases as well.

```powershell
$session = Invoke-RestMethod -Method Post -Uri "$authUrl/refresh" -WebSession $browserSession
$headers = @{ Authorization = "Bearer $($session.token)" }
```

When finished, use `Invoke-RestMethod -Method Post -Uri "$authUrl/logout" -WebSession $browserSession` for this session or `Invoke-RestMethod -Method Post -Uri "$authUrl/logout-all" -WebSession $browserSession -Headers $headers` for all devices. Previously issued access tokens for revoked sessions stop working immediately. In Swagger UI, execute the API operation to revoke the session. Clearing **Authorize** alone only removes the local bearer token.

**Run one refresh at a time across requests and browser tabs.** Every refresh consumes its cookie without extending the original seven-day deadline. The server remembers used token digests. Reusing one revokes the entire matching session, including the newest access and refresh tokens. Other logins stay active. If refresh returns 401, sign in again. This design follows the rotation and replay handling described in [RFC 9700 section 4.14.2](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.14.2).

The browser cookie is `HttpOnly`, `SameSite=Strict` and scoped to `/api/auth`. Production adds `Secure` and expects HTTPS. Serve the frontend and API from the same origin, or proxy `/api` through the frontend dev server. Preserve the public Host header at a reverse proxy. The API rejects cross-origin browser requests to login, refresh and logout. Keep the access token in memory and use the cookie to refresh after a page reload.

SQLite schema version 11 adds sessions and SHA-256 digests of random refresh tokens. Upgrading requires a new login for users with older JWTs. Database cleanup removes expired sessions on login. Logout, replay and account deletion remove the affected sessions and their associated digests. Run `npm.cmd test -- test/sessions.test.ts` from `backend` to exercise the lifecycle.

### Signing key

For local development, the API generates a random key on startup by default. Restarting then invalidates outstanding access JWTs. Unexpired refresh cookies still work with the same SQLite database. To keep access tokens valid across restarts and server instances, set `JWT_SECRET` in the server environment. To generate a key for the current PowerShell session, run this once in the server terminal.

```powershell
$env:JWT_SECRET = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
npm.cmd run dev
```

With `NODE_ENV=production`, the server requires a configured secret of at least 32 bytes. Supply a persistent random value through the hosting platform's secret settings.

## Create and list events

From `backend` in the PowerShell window where you logged in, promote the registered demo account. If you set `DATABASE_PATH`, use the same file as the server. The change takes effect on the next request, including for existing tokens.

```powershell
npm.cmd run admin:promote -- demo@example.com
```

Use `POST /api/events` to create an event. This example schedules it for tomorrow and generates a fresh event code each time.

```powershell
$event = @{
  eventCode = 'PUN-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
  name = 'Acoustic Evening'
  venue = 'Pune Amphitheatre'
  category = 'concert'
  startsAt = [DateTime]::UtcNow.AddDays(1).ToString("yyyy-MM-ddTHH:mm:ss.fffZ")
  ticketPrice = 499.95
  seatsAvailable = 50
} | ConvertTo-Json
$created = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/events' -Headers $headers -ContentType 'application/json' -Body $event
$listing = Invoke-RestMethod -Uri 'http://localhost:3000/api/events' -Headers $headers
$listing.events | Format-Table
```

Creation returns 201 with the saved `event` and its generated ID. The server trims and uppercases event codes. Reusing a code returns 409. Invalid fields return 400. Send a timestamp with a UTC offset or `Z`, a non-negative ticket price in rupees with up to two decimal places, and a non-negative whole number of available seats. SQLite stores prices in paise and start times in Unix milliseconds.

All signed-in users can call `GET /api/events`. The `events` array includes free and sold-out events, ordered by start time and then ID. An event drops out of the list as soon as it starts. The API returns timestamps in UTC.

## Search upcoming events

Use `GET /api/events/search` with the bearer token from login. For example, after creating the sample event, run this in the same PowerShell window.

```powershell
$results = Invoke-RestMethod -Uri 'http://localhost:3000/api/events/search?name=acoustic&venue=Pune&category=concert&minPrice=400&maxPrice=500' -Headers $headers
$results.events | Format-Table
```

| Query parameters | Matching rule |
| --- | --- |
| `name`, `venue` | Case-insensitive substring. Punctuation such as `%` and `_` is literal. |
| `category` | Full category name, case-insensitive. |
| `fromDate`, `toDate` | Inclusive event start times. A date like `2030-05-21` covers the whole UTC day. Use a timestamp like `2030-05-21T18:30:00%2B05:30` for a precise instant. Encode a positive offset's plus sign as `%2B`. |
| `minPrice`, `maxPrice` | Inclusive ticket prices in rupees. Zero includes free events. Use at most two decimal places. |

All supplied filters must match. Either end of a range can be omitted. An empty query returns the same upcoming events as the listing. No matches returns HTTP 200 with `{"events":[]}`. Blank, repeated or malformed filter values and reversed ranges return HTTP 400 with a field-specific error.

## Paginate and sort results

Send `page` or `limit` to request a page. Omitting both returns the full matching list in the original response format, even when sorting. Each parameter accepts one value.

| Endpoint | `sortBy` choices | Default order |
| --- | --- | --- |
| `GET /api/events` and `GET /api/events/search` | `startsAt`, `ticketPrice` | Earliest event first (`startsAt`, `asc`) |
| `GET /api/bookings/me` | `bookedAt`, `startsAt`, `ticketPrice`, `totalPrice` | Newest booking first (`bookedAt`, `desc`) |

Use `order=asc` or `order=desc`. Equal values are ordered by ID in the same direction. Booking prices reflect the purchase, while `startsAt` uses the current event schedule. Booking history and its totals include only the signed-in buyer's records.

For example, get the five cheapest upcoming events in Pune, then inspect the page metadata.

```powershell
$url = 'http://localhost:3000/api/events/search?venue=Pune&page=1&limit=5&sortBy=ticketPrice&order=asc'
$results = Invoke-RestMethod -Uri $url -Headers $headers
$results.events | Format-Table id, name, ticketPrice, startsAt
$results.pagination
```

Pages start at 1. Supplying only `page` requests 10 items. Supplying only `limit` requests page 1. The limit must be a whole number from 1 to 100. Invalid, repeated or unsupported values for these four options return HTTP 400.

If 12 events match the filters, the first page includes this metadata alongside `events`.

```json
{ "page": 1, "limit": 5, "total": 12, "totalPages": 3 }
```

Page 3 contains two results. Page 4 returns an empty array with the same totals. If nothing matches, both totals are zero. Each request uses a single database snapshot for its rows and count. New bookings or event changes between requests can shift later pages.

## Manage an event as an admin

Use the ID returned by the creation example. These commands edit the sample event's venue and add 10 seats.

```powershell
$eventUrl = "http://localhost:3000/api/events/$($created.event.id)"
Invoke-RestMethod -Method Put -Uri $eventUrl -Headers $headers -ContentType 'application/json' -Body '{"venue":"Pune Concert Hall"}'
Invoke-RestMethod -Method Post -Uri "$eventUrl/add-seats" -Headers $headers -ContentType 'application/json' -Body '{"seats":10}'
```

| Endpoint | Result |
| --- | --- |
| `PUT /api/events/:id` | Accepts a complete edit or just the changed details. Omitted fields retain their values. A duplicate event code or a seat count that differs from current availability returns 409. |
| `POST /api/events/:id/add-seats` | Adds seats and processes the waitlist in one transaction. The response shows availability after confirmed bookings. Both this endpoint and PUT return 200 with the updated `event`. |
| `DELETE /api/events/:id` | Returns 204 on deletion. Events with booking history return 409. Deleted IDs are retired so a retried request cannot delete a replacement event. |

All three operations require admin access. Invalid IDs and invalid input return 400, missing authentication returns 401, ordinary accounts receive 403, and missing events return 404.

## Book tickets

Any signed-in account can use `POST /api/events/:id/book`. Continue with the event above, which now has 60 seats. This request books two tickets at ₹499.95 each, leaving 58 seats and a confirmed total of ₹999.90.

```powershell
$purchaseHeaders = $headers.Clone()
$purchaseHeaders['Idempotency-Key'] = [guid]::NewGuid().ToString()
$purchase = Invoke-RestMethod -Method Post -Uri "$eventUrl/book" -Headers $purchaseHeaders -ContentType 'application/json' -Body '{"tickets":2}'
$purchase.booking
$purchase.seatsAvailable
```

The API returns 201 with `booking` and `seatsAvailable`. The booking contains `id`, `bookingReference`, `userId`, `eventId`, `tickets`, `ticketPrice`, `totalPrice`, `bookedAt` in UTC and `status`. The authenticated account and the event's current price determine the buyer and amount. A later price edit preserves the original total.

The API requires a positive whole number of tickets. Invalid quantities return 400. A missing event returns 404. If the event has started or too few seats remain, the API returns 409. SQLite checks capacity and start time, deducts seats and records the purchase in one transaction. If recording the purchase fails, the transaction restores the original seat count.

To try deletion, use a separate event with no booking history. Running `Invoke-RestMethod -Method Delete -Uri $eventUrl -Headers $headers` against the booked event returns 409.

### Retry a purchase safely

Generate one key per checkout. If the response is lost, repeat only the `$purchase = Invoke-RestMethod ...` line with the same headers and body. Generate a fresh key for each intentional purchase. Without the optional `Idempotency-Key` header, each request attempts a separate purchase.

| HTTP status | What happens with a key |
| --- | --- |
| 201 | The first successful purchase saves the key with the booking and deducts seats once. A failed purchase leaves the key available. |
| 200 | The same buyer retries with the same event and quantity. The response contains the original booking ID and price, current booking status and current seat availability. A cancelled booking stays cancelled. |
| 409 | The buyer reused a saved key for another event or ticket count. No seats change. |
| 400 | The key is invalid. Use 1–128 ASCII letters, digits, dots, underscores, colons or hyphens. |

Keys are case-sensitive and scoped to the signed-in account. SQLite retains each key with its booking across server restarts. The server checks the key under the same write lock used to reserve seats, so simultaneous retries can return the original booking even when it took the last seat.

## Join an event waitlist

**Joining authorizes an automatic booking** at the server's ticket price when you join. The API records the price in paise and keeps it even if the event price changes. A pending entry creates no booking or revenue. This application does not process payments.

| Authenticated endpoint | Result |
| --- | --- |
| `POST /api/events/:id/waitlist` | Send `{"tickets":1}` using the event ID. Returns 201 with your `entry`, including its ID, quantity, price per ticket, join time and position. |
| `GET /api/waitlist/me` | Returns 200 with your pending `entries` in join order. Position 1 is the first group for that event. |
| `DELETE /api/waitlist/:id` | Use the **entry ID** to withdraw. Returns 204 and rechecks the queue. A missing, fulfilled, expired or other user's entry returns 404. |

For a local demo, choose an upcoming sold-out event from the listing. Sign in with an account that has no booking for it. The following PowerShell commands join the queue and show your position.

```powershell
$api = 'http://localhost:3000/api'
$shows = (Invoke-RestMethod -Uri "$api/events" -Headers $headers).events
$show = $shows | Where-Object { $_.seatsAvailable -eq 0 -or $_.waitlistOnly } | Select-Object -First 1
if (-not $show) { throw 'Choose or create a sold-out event first.' }
$joined = Invoke-RestMethod -Method Post -Uri "$api/events/$($show.id)/waitlist" -Headers $headers -ContentType 'application/json' -Body '{"tickets":1}'
$joined.entry
(Invoke-RestMethod -Uri "$api/waitlist/me" -Headers $headers).entries
```

To leave before confirmation, run `Invoke-RestMethod -Method Delete -Uri "$api/waitlist/$($joined.entry.id)" -Headers $headers`. To test automatic booking, keep the entry and have an admin add enough seats or a buyer cancel a booking. Check `GET /api/bookings/me` for the confirmed booking and reference. Normal QR and cancellation rules apply.

### Queue rules

- Join only before the start, when the event is sold out or already has a queue. Each account may have one pending entry per event. An existing confirmed booking also prevents joining that event.
- Request a positive whole number of tickets up to the event's total capacity. A zero-capacity event accepts single-ticket requests until an admin adds seats. Invalid quantities return 400. Ineligible or duplicate requests return 409.
- Requests are processed in arrival order. If the first group needs two seats and one opens, it stays available for that group. Listings and search return `waitlistOnly: true` while the queue has priority. Direct purchases return 409 even when `seatsAvailable` is positive.
- A cancellation, seat addition or withdrawal processes as many complete groups as possible before the database transaction commits. A failed booking rolls back the entire change. The response reports the remaining seats.
- Entries expire at the event start. Editing an event after it starts cannot revive the old queue. Deleting an event with no booking history removes its pending requests.

Run `npm.cmd test -- test/waitlist.test.ts` from `backend` to exercise these rules.

## Booking emails

The server queues a confirmation after checkout, a cancellation notice after successful cancellation, and a waitlist confirmation when a group receives seats. Joining the queue alone sends nothing. Each message goes to the affected account's registered email. A waitlist promotion generates one confirmation. An idempotent checkout replay generates no additional message.

The HTML and plain-text versions include the booking reference, event name, venue, UTC start, ticket quantity and total in INR. QR codes remain behind authenticated API access. An API success confirms the database change. Delivery runs separately.

### Preview locally

The default `EMAIL_MODE=preview` needs no provider or credentials. Start the backend and book a ticket using Swagger UI. After a few seconds, open the latest `.eml` file in an email viewer. From the `backend` directory, you can find the files with this PowerShell command.

```powershell
Get-ChildItem -Path .\data\mail -Filter *.eml | Sort-Object LastWriteTime -Descending
```

Use `EMAIL_PREVIEW_DIR` to choose another private directory. Preview files contain addresses and booking details. The default directory is ignored by Git. Keep these files out of public folders and submission materials.

### Send via SMTP

Only enable SMTP for accounts intended to receive mail. Set the variables below in the server environment, or copy the example into an untracked `backend/.env` file and replace the placeholders locally. From `backend`, run `npm.cmd run build` followed by `node --env-file=.env dist/server.js` for that file. Use the provider's authorized sender address.

```dotenv
EMAIL_MODE=smtp
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USER=replace-with-provider-username
SMTP_PASS=replace-with-provider-password
EMAIL_FROM=tickets@example.com
```

Port 465 uses TLS from the start. Other ports require STARTTLS. The default port is 587. The server validates configuration at startup. SMTP connections occur when a message is ready. Workers process only jobs created for their configured mode, so switching to SMTP leaves old preview jobs local. Use the same mode for all server instances sharing the database.

### Delivery and retries

- SQLite schema version 10 adds `email_outbox`. Existing bookings receive no retroactive email. The booking transaction also saves the message details, so a rollback removes both changes.
- A worker polls every second and claims a message for five minutes. It releases the database lock before delivery. Other workers skip that claim. A cancellation waits for any earlier confirmation for the same booking to finish or exhaust its retries.
- After a delivery failure, the next attempts run after 1, 2, 4 and 8 minutes. After five attempts the job is marked `failed`. Unsafe recipient lists fail immediately. A restart preserves pending jobs.
- The worker reuses a stable Message-ID on retry. A crash after SMTP acceptance and before the database update can still cause duplicate delivery. A `sent` status means the SMTP server accepted the message. Inbox placement depends on the provider.
- Logs include the job ID, attempt and outcome. They omit addresses, message bodies and raw SMTP errors. Successful jobs clear their stored payload. Failed jobs retain their snapshot in the private database.

To investigate a failed job, match the log's `jobId` to `email_outbox.id`. Inspect the status and attempt count locally before deciding whether to resubmit. Run `npm.cmd test -- test/email.test.ts test/email-delivery.test.ts` to test the queue, templates and retries without contacting an SMTP provider.

## Find a booking by reference

Each successful purchase receives one server-generated reference such as `BK-7K9M-P4RX-2W6H`, regardless of ticket quantity. An idempotent retry returns the same reference. It remains visible after cancellation. A new purchase gets a new reference. On startup, the version 7 database upgrade assigns references to existing bookings, including cancelled ones.

Use the reference from the purchase above to find it in the signed-in buyer's history.

```powershell
$reference = $purchase.booking.bookingReference
$match = Invoke-RestMethod -Uri "http://localhost:3000/api/bookings/me?bookingReference=$reference" -Headers $headers
$match.bookings | Format-Table id, bookingReference, tickets, totalPrice, status
```

The filter accepts a complete reference in either case and trims surrounding whitespace. A valid reference with no match in your account returns HTTP 200 with an empty list, including when it belongs to another buyer. A malformed, blank or repeated reference returns HTTP 400. Pagination and sorting still apply. The cancellation route continues to use the numeric booking ID.

## Download and check in QR tickets

Each ticket in a booking has its own QR code, so a group can arrive separately. Only the original buyer can download it. Use the numeric booking ID and a ticket number from 1 through the purchased quantity. The API creates each code on its first download and keeps it across restarts. Older bookings work without being rebooked.

The following PowerShell request saves the first ticket in a temporary file. Treat the image and its decoded text as private. Anyone holding a copy can present it for the first admission.

```powershell
$ticketUrl = "http://localhost:3000/api/bookings/$($purchase.booking.id)/tickets/1/qr"
$ticketPath = Join-Path $env:TEMP "$($purchase.booking.bookingReference)-1.png"
Invoke-WebRequest -Uri $ticketUrl -Headers $headers -OutFile $ticketPath
$ticketPath
```

The API returns a PNG with `Cache-Control: private, no-store`. The image encodes a booking reference, a ticket number and a random value. A scanner must submit the complete decoded text. The code contains no email or login token.

### Check a ticket as an admin

Use a local QR reader to decode the image. In Swagger UI, authorize as an admin, select the event ID for the entrance and replace the example `code` with the scanned text. The PowerShell equivalent below uses the demo account promoted earlier.

```powershell
$scan = @{ code = (Read-Host 'Paste the full text from the QR reader') } | ConvertTo-Json
$check = Invoke-RestMethod -Method Post -Uri "$eventUrl/tickets/verify" -Headers $headers -ContentType 'application/json' -Body $scan
$check.ticket
```

Verification leaves the ticket unused. The default admission window opens two hours before the current event start and closes exactly six hours after the start. The opening and closing offsets live in `backend/src/tickets.ts`. For an early scan, verification returns `canRedeem: false`. The example event scheduled for tomorrow will be too early for admission. To try immediate redemption, create a separate test event starting in one hour and book it.

**Admit one person only after a successful redemption.** The following operation records the admin and timestamp, and prevents cancellation of the entire booking. Use a separate booking if you also want to try cancellation.

```powershell
if ($check.ticket.canRedeem) {
  $entry = Invoke-RestMethod -Method Post -Uri "$eventUrl/tickets/redeem" -Headers $headers -ContentType 'application/json' -Body $scan
  $entry.ticket
}
```

| Endpoint | Who can use it | Success |
| --- | --- | --- |
| `GET /api/bookings/:id/tickets/:ticketNumber/qr` | Buyer | 200 with the individual ticket PNG |
| `POST /api/events/:id/tickets/verify` | Admin | 200 with event ID, booking reference, ticket number, quantity, eligibility and a null redemption time |
| `POST /api/events/:id/tickets/redeem` | Admin | 200 with the redeemed ticket and UTC `redeemedAt` timestamp |

Invalid input returns 400. Authentication is required, and non-admin scans return 403. A ticket missing from the buyer's booking or a code that does not match the selected event returns 404. Cancelled, redeemed and closed tickets return 409, as does early redemption. Concurrent redemptions can succeed only once. Ticket scans never change seat availability.

## View and cancel your bookings

Use the same account and purchase from the example above. The cancellation URL takes the booking ID. Use the event ID only when booking tickets.

```powershell
$bookingsUrl = 'http://localhost:3000/api/bookings'
$history = Invoke-RestMethod -Uri "$bookingsUrl/me" -Headers $headers
$history.bookings | Format-Table id, bookingReference, eventId, tickets, totalPrice, status, redeemedTickets, canCancel
$result = Invoke-RestMethod -Method Post -Uri "$bookingsUrl/$($purchase.booking.id)/cancel" -Headers $headers
$result.booking
$result.seatsAvailable
```

`GET /api/bookings/me` returns the signed-in user's bookings, newest first. Each entry includes the price paid, current event details in `event`, the ticket numbers already admitted in `redeemedTickets`, and a boolean `canCancel`. Past and cancelled bookings stay visible. An account with no purchases gets an empty `bookings` array.

`POST /api/bookings/:id/cancel` marks the booking as `cancelled` and returns its tickets to the event in one transaction. With no waitlist in this example, availability rises from 58 to 60. If a queue exists, the response reports the seats left after automatic bookings. The server checks the current start time on every cancellation. Only the original buyer can cancel, even if another account has admin access.

| HTTP status | Cancellation result |
| --- | --- |
| 200 | The response includes the updated `booking` and `seatsAvailable`. |
| 400 | The booking ID is invalid. |
| 401 | A valid login token is required. |
| 404 | The booking is missing or belongs to another account. |
| 409 | The booking was already cancelled, a ticket was redeemed or the event has started. |

## Admin analytics dashboard

`GET /api/admin/analytics` requires a signed-in admin. The API checks the account's current role on every request. Use the promoted demo account from the event creation example.

```powershell
$url = 'http://localhost:3000/api/admin/analytics?sortBy=revenue&order=desc&page=1&limit=10'
$report = Invoke-RestMethod -Uri $url -Headers $headers
$report.summary
$report.popularEvents | Format-Table eventId, eventCode, name, ticketsSold
$report.events | Format-Table name, ticketsSold, revenue, occupancyRate, checkedIn, attendanceRate
```

The response includes a UTC `generatedAt` timestamp, `currency` set to `INR`, and three views of the same data. `summary` covers all matches. `popularEvents` ranks up to five events with confirmed sales by ticket count, breaking ties by ascending event ID. `events` contains the per-event results. The report omits buyer details, booking references and QR codes.

| Metric | How to read it |
| --- | --- |
| `totalEvents`, `upcomingEvents` | All matching events, including past events, and the subset starting after the report timestamp. |
| `confirmedBookings`, `cancelledBookings` | Number of purchases in each status. Each group booking counts once. |
| `ticketsSold`, `ticketsCancelled` | Ticket quantities for confirmed and cancelled purchases respectively. Free tickets count. |
| `revenue` | Confirmed booking value in rupees at the original purchase prices. The system does not track payment settlement. |
| `capacity`, `seatsAvailable` | Current capacity equals remaining seats plus confirmed tickets. Seat additions increase capacity. |
| `occupancyRate` | Percentage of capacity booked. |
| `cancellationRate` | Percentage of all bookings cancelled. |
| `checkedIn`, `attendanceRate` | Redeemed tickets and the percentage of confirmed tickets redeemed so far. Downloads and verification leave both unchanged. |

Summary percentages use the combined counts across all matching events, including upcoming ones. Rates use a 0–100 scale, round to two decimal places and return zero for an empty denominator. For example, two confirmed tickets in a 50-seat event give 4% occupancy. After one redemption, attendance is 50%.

The dashboard accepts the same seven filters as event search. `fromDate` and `toDate` apply to current event start times, including the full UTC day when given a date. Price filters apply to the current advertised price. Only the event table uses `page` and `limit`. Omit both to get every matching row. Sort by `startsAt` (default), `ticketsSold`, `revenue`, `checkedIn` or `cancelledBookings` with `order=asc` (default) or `order=desc`.

Invalid filters or list options return 400, a missing or invalid token returns 401, and a non-admin account receives 403. If a total exceeds safe numeric precision, the API returns 422. Narrow the filters to reduce the reporting range.

## Verify a change

Run these commands from `backend`:

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
npm.cmd start
```

The build compiles the backend to `dist/`. The start command runs that compiled server. For a short feedback loop, use `npm.cmd run test:watch`. To run a single test file once, pass its path to Vitest, e.g. `npm.cmd test -- test/setup.test.ts`.

The setup tests exercise HTTP requests against the Express app and verify persistence by closing and reopening a temporary SQLite file. Each test uses its own directory.

## My AI Usage

### Reflection

I chose the feature order, the eventmaxx name and visual direction, and worked through the project in small steps with OpenAI Codex. I ran the first registration test and shared its 404 response. Later I reported the signup failure I saw in the browser. Those failures looked similar from a user's perspective, but they needed different checks. The first request reached Express before the route existed. The second issue called for checking whether the frontend could reach the API at all.

Codex helped design the business rules and wrote code and tests, including the seat allocation and cancellation logic. The small steps made it easier to see what each change fixed. The signup issue also showed me why a browser walkthrough belongs alongside the automated tests.

The [OpenAI Codex conversation](prompts/OpenAI-Codex.txt) is a text copy of the single assessment thread through preparation of the bundle. This interface provided message text without a native conversation export. The copy preserves the messages with speaker labels and redacts personal contact details and local user paths. Uploaded files are referenced in the messages.

### Work by milestone

OpenAI Codex assisted with interpreting the brief, planning milestones, and setting up the backend, database connection, tooling, and infrastructure tests. Codex wrote the registration tests and implemented the users table, registration endpoint, input validation and salted scrypt password hashing. The first registration test failed with HTTP 404 before the route existed. Further tests covered persistent storage, duplicate emails and attempts to assign a role at registration.

Codex wrote the login and permission tests, implemented password verification and JWT handling with `jose`, and added the access checks for event and booking requests. The initial tests used temporary handlers until the event and booking routes were available.

Codex wrote the event creation, listing, database upgrade and admin setup tests and implemented those features. It checked duplicate event codes using concurrent requests and tested the upcoming-event cutoff with a controlled clock.

Codex wrote the search tests and implemented the filters using bound SQLite parameters. The tests cover literal text, time zone offsets, inclusive boundaries, combined filters and invalid ranges.

Codex implemented the admin update, seat addition and deletion routes and wrote tests for conflicting edits, simultaneous increments and deletion retries. A failing test exposed SQLite ID reuse, which led to a migration that preserves existing events and retires deleted IDs. A two-server check exposed a lock conflict during seat additions. Codex reproduced it with a second SQLite connection and enabled write-ahead logging with a two-second lock timeout.

Codex wrote the booking tests, added the bookings schema and implemented the transaction that reserves seats and saves the purchase. It replaced the temporary deletion check with a real booking, simulated a failed insert to verify rollback, and ran two servers against the same SQLite file to check the last-seat race.

Codex wrote the booking history and cancellation tests and implemented both endpoints. It tested buyer isolation, changes to event schedules, simultaneous cancellation attempts and rollback after a failed seat update. It also updated the capacity check to account for confirmed tickets that might later be returned.

Codex wrote nine failing tests for booking retries and implemented the optional `Idempotency-Key` header and database migration. It verified that an existing booking survived the upgrade and that 20 pairs of simultaneous requests across two servers produced exactly 20 bookings.

Codex wrote the rate limit tests and implemented the Express middleware and SQLite counters. It ran two compiled servers against one database to check simultaneous login requests, separate IP quotas, restart persistence and recovery from a database lock.

Codex wrote the OpenAPI definitions, integrated Swagger UI and added tests for document validity, access requirements and working request and response examples. It also exercised JWT authorization, event creation, checkout, history and cancellation in headless Chrome using an in-memory database.

Codex added optional pagination and sorting to event listing, search and booking history. It wrote tests for stable ordering, filtered counts, buyer isolation and invalid options, updated Swagger UI and verified paginated requests in Chrome.

Codex implemented booking references, buyer-specific lookup and a database upgrade for earlier purchases. It tested collisions, rollback, retries, cancellation and Swagger UI, and verified that 2,503 existing bookings retained their original data and received distinct references in a temporary database.

Codex implemented per-ticket QR generation, admin verification and redemption, and the cancellation checks. Tests decoded actual PNGs. Codex also exercised Swagger UI in Chrome and ran two API servers against one temporary database to check simultaneous scans and cancellation races.

Codex wrote the admin analytics tests and implemented the aggregate query, filters, ranking, numeric range checks and Swagger documentation. It checked the results in Chrome after QR admission and compared the API with independent totals from 20,000 synthetic bookings across 200 events.

Codex wrote the centralized error handling tests, implemented the shared middleware and error codes, switched authentication tests to real routes and updated Swagger. It reproduced and fixed incorrect HTTP 500 responses for corrupt compressed requests, then checked errors in development and production modes and in Chrome.

Codex wrote the structured logging tests and implemented request IDs, JSON logs, level filtering and OpenAPI response headers. It matched 44 responses to individual log records on a local production-mode server using an in-memory database, including concurrent requests and a rate-limited login.

Codex wrote waitlist tests and implemented the database upgrade, private queue endpoints, automatic booking and Swagger documentation. It fixed a migration issue affecting early event-only databases, checked the workflow in Chrome and verified queue order and capacity across two local API servers sharing one temporary database.

Codex wrote the email tests and implemented the SQLite outbox, HTML and plain-text templates, preview files, SMTP delivery and retry worker. It verified all three messages against a local STARTTLS inbox with synthetic accounts, checked the HTML at two screen widths and fixed attempt counting after an interrupted final send.

Codex wrote the session tests and implemented short-lived access JWTs, rotating refresh cookies, reuse detection and logout for one or all sessions. It updated test fixtures, Swagger and the login guide, verified cookie behavior in Chrome, exercised simultaneous refresh requests across two API servers and corrected an expiry precision issue.

Codex planned the frontend, scaffolded React, TypeScript, Tailwind and the test tooling, and created the initial guest screen and original ticket artwork. It wrote tests for navigation, API failures and retries, then checked mobile and desktop layouts and the same-origin proxy in Chrome. A browser walkthrough led to clearer feedback after a successful recheck and hiding the docs link when the service is unreachable.

I chose the eventmaxx name, palette and retro pixel-art direction. Codex designed the concert scene and ticket interface, wrote the registration, login and session tests and implemented the forms, validation, session renewal, route checks and sign-out. Codex used Chrome and a temporary SQLite database to check browser behavior.

Codex wrote the customer journey tests and implemented the event dashboard, original category illustrations, search, sorting, pagination, checkout, booking history and cancellation. It checked responsive layouts and exercised a lost booking response, reference lookup with a second account and seat restoration in Chrome using temporary test data.

Codex wrote the admin interface tests, built the event list, shared editor, live preview, seat and deletion controls, and checked the two-account walkthrough in Chrome at desktop and phone widths against the Express API and a disposable SQLite database.

Codex wrote tests and implemented the waitlist, ticket downloads, scanner, admission workflow and analytics. Chrome checks used a temporary database, local email previews, real generated ticket PNGs and a simulated camera stream. Physical camera hardware was not tested.

During final review, Codex fixed Swagger asset loading in a hidden directory, added tests and a combined startup option, reran both suites and checked the browser workflows. It also prepared screenshots, the [test report](TEST_REPORT.md), this documentation and the local Git bundle.

Following the Codex review, Antigravity re-verified the backend and frontend typechecks, ESLint, builds and all 324 tests, added the [GitHub Actions CI workflow](.github/workflows/ci.yml), added the Node.js 24 [Dockerfile](Dockerfile), [render.yaml](render.yaml) Blueprint, and optional `ADMIN_EMAIL`/`ADMIN_PASSWORD` startup seeding (`backend/src/bootstrap-admin.ts`), and prepared the final Git bundle and GitHub submission steps.

I requested a default catalogue after a Render reset. Codex wrote the tests, sample event data and startup logic, then checked the six event cards and mobile checkout locally in Chrome.

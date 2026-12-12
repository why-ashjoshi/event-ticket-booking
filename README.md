# Event Ticket Booking System

An Incubyte TDD assessment for a full-stack event booking application. The Express API supports registration, JWT login, admin event creation and upcoming-event listings using file-backed SQLite. Vitest and Supertest exercise the API and its access controls.

## Run the backend

Install Node.js 24 with npm. From the repository root, run these commands in PowerShell:

```powershell
cd backend
npm.cmd ci
npm.cmd run dev
```

The server opens the database at `backend/data/events.sqlite` when started from the backend directory and defaults to port 3000. Visit `http://localhost:3000/api/health` for the database health check. A successful request returns `{"status":"ok"}`.

Set `DATABASE_PATH` to choose a different database file and `PORT` to choose a different port. Data files are excluded from Git. Stop the server with Ctrl+C.

## Register an account

Send a JSON body with `email` and `password` to `POST /api/auth/register`. For example, with the API running, open a second PowerShell window and run:

```powershell
Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/auth/register' -ContentType 'application/json' -Body '{"email":"demo@example.com","password":"ExamplePassword123!"}'
```

The API returns HTTP 201 with the user's ID, normalized email and default role (`user`). It trims surrounding spaces and lowercases the email. Registering that email again returns 409. Supplying a role, an invalid email, or a missing or blank password returns 400.

## Log in

Use the registered credentials in the second PowerShell window. This prints the public user profile and keeps the token in the session variable.

```powershell
$session = Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/auth/login' -ContentType 'application/json' -Body '{"email":"demo@example.com","password":"ExamplePassword123!"}'
$session.user
$headers = @{ Authorization = "Bearer $($session.token)" }
```

Login returns HTTP 200 with `user` and a signed `token` valid for one hour. Invalid input returns 400. An unknown email and an incorrect password both return 401 with the same message.

Requests under `/api/events` and `/api/bookings` require an `Authorization: Bearer <token>` header. Use `-Headers $headers` with PowerShell requests. The API checks the token and loads the account's current role from SQLite. Missing or invalid tokens return 401. Event creation requires an admin and returns 403 for ordinary users.

### Signing key

For local development, the API generates a random key on startup by default. Restarting the server then invalidates outstanding tokens. To keep tokens valid across restarts, set `JWT_SECRET` in the server's environment before starting it. To generate a key for the current PowerShell session, run this once in the server terminal:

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
Invoke-RestMethod -Method Post -Uri 'http://localhost:3000/api/events' -Headers $headers -ContentType 'application/json' -Body $event
$listing = Invoke-RestMethod -Uri 'http://localhost:3000/api/events' -Headers $headers
$listing.events | Format-Table
```

Creation returns 201 with the saved `event` and its generated ID. The server trims and uppercases event codes. Reusing a code returns 409. Invalid fields return 400. Send a timestamp with a UTC offset or `Z`, a non-negative ticket price in rupees with up to two decimal places, and a non-negative whole number of available seats. SQLite stores prices in paise and start times in Unix milliseconds.

All signed-in users can call `GET /api/events`. The `events` array includes free and sold-out events, ordered by start time and then ID. An event drops out of the list as soon as it starts. The API returns timestamps in UTC.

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

OpenAI Codex assisted with interpreting the brief, planning milestones, and setting up the backend, database connection, tooling, and infrastructure tests. Codex wrote the registration tests and implemented the users table, registration endpoint, input validation and salted scrypt password hashing. The first registration test failed with HTTP 404 before the route existed. Further tests covered persistent storage, duplicate emails and attempts to assign a role at registration.

Codex wrote the login and permission tests, implemented password verification and JWT handling with `jose`, and added the access checks for event and booking requests. Tests use temporary handlers to exercise protected routes independently of the event and booking features.

Codex wrote the event creation, listing, database upgrade and admin setup tests and implemented those features. It checked duplicate event codes using concurrent requests and tested the upcoming-event cutoff with a controlled clock.

For submission, preserve the full original assessment conversations in the repository-root `prompts/` directory or provide public share links as permitted by the brief. This includes the planning and setup session.

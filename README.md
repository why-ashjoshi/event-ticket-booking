# Event Ticket Booking System

An Incubyte TDD assessment for a full-stack event booking application. The Express API currently supports registration using file-backed SQLite and includes a Vitest test suite.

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

For submission, preserve the full original assessment conversations in the repository-root `prompts/` directory or provide public share links as permitted by the brief. This includes the planning and setup session.

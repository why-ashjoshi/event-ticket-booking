# Event Ticket Booking System

An Incubyte TDD assessment for a full-stack event booking application. The first milestone sets up an Express API, a file-backed SQLite database, and a Vitest test suite. The registration feature is the next milestone.

## Run the backend

Install Node.js 24 with npm. From the repository root, run these commands in PowerShell:

```powershell
cd backend
npm.cmd ci
npm.cmd run dev
```

The server opens the database at `backend/data/events.sqlite` when started from the backend directory and defaults to port 3000. Visit `http://localhost:3000/api/health` for the database health check. A successful request returns `{"status":"ok"}`.

Set `DATABASE_PATH` to choose a different database file and `PORT` to choose a different port. Data files are excluded from Git. Stop the server with Ctrl+C.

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

OpenAI Codex assisted with interpreting the brief, planning milestones, and setting up the backend, database connection, tooling, and infrastructure tests. The registration exercise begins after this setup. Record subsequent contributions and the candidate's own reflection as the project progresses.

For submission, preserve the full original assessment conversations in the repository-root `prompts/` directory or provide public share links as permitted by the brief. This includes the planning and setup session.

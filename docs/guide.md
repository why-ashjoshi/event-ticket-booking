# Setup and workflows

[Back to eventmaxx](../README.md) · [Run both packages on one port](../README.md#quick-start) · [Demo events](#demo-events) · [Admin tools](#manage-events-as-an-admin) · [Hosting](#hosting-considerations)

## Start from a Git bundle

If you received a bundle, run `git clone ./Yash-Joshi.bundle eventmaxx` with the filename you received, then `cd eventmaxx`. Follow the [quick start](../README.md#quick-start) for a single server, or use the two terminals below for live editing.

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

## Customer and organizer workflows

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

## Testing and builds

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

### Backend checks

Run these commands from `backend`:

```powershell
npm.cmd test
npm.cmd run typecheck
npm.cmd run build
npm.cmd start
```

The build compiles the backend to `dist/`. The start command runs that compiled server. For a short feedback loop, use `npm.cmd run test:watch`. To run a single test file once, pass its path to Vitest, e.g. `npm.cmd test -- test/setup.test.ts`.

The setup tests exercise HTTP requests against the Express app and verify persistence by closing and reopening a temporary SQLite file. Each test uses its own directory.

## Hosting considerations

The combined build needs a Node.js 24 process and a persistent, writable volume for `DATABASE_PATH` and SQLite journal files. Build both packages with development dependencies installed. Run `npm --prefix backend run start:full` on the host's `PORT`. Serve the app and API together over HTTPS, preserve the original request host and set `NODE_ENV=production` with a stable, randomly generated `JWT_SECRET` of at least 32 bytes in the host's secret settings. On hosted platforms without shell access, optionally set `ADMIN_EMAIL` and `ADMIN_PASSWORD` in environment secrets to seed an organizer account on startup. The repository includes a Node.js 24 [Dockerfile](../Dockerfile) and [render.yaml](../render.yaml) Blueprint (note that Render's free plan uses an ephemeral filesystem that resets on redeploy/sleep unless upgraded with a persistent disk). See [booking emails](api.md#booking-emails) before enabling SMTP. The default writes private local previews. No hosted service is required for local review.

### Demo events

On Render, a new SQLite database starts with [six upcoming events](screenshots/demo-events.png) scheduled 3 to 30 days after creation. Five have seats available, including the free Indie Game Jam. City Street League starts sold out so buyers can try the waitlist. These are ordinary events and appear in analytics.

The initial schema transaction inserts the catalogue once. Reopening the same database preserves edits, seat counts and deletions. A reset creates a new catalogue with new dates. It cannot recover previous accounts or bookings.

The Blueprint sets `SEED_DEMO_EVENTS=true`. When the setting is absent, the server uses [Render's built-in RENDER variable](https://render.com/docs/environment-variables). Set `SEED_DEMO_EVENTS=false` to disable the sample events. For a local preview after building, use a new database filename and run these commands from the repository root.

```powershell
$env:SEED_DEMO_EVENTS = "true"
$env:DATABASE_PATH = "data/demo.sqlite"
npm.cmd --prefix backend run start:full
```

## More screenshots

[Sign in](screenshots/login.png) · [Browse events](screenshots/explore.png) · [Filters](screenshots/filters.png) · [Waitlist](screenshots/waitlist.png) · [Manage events](screenshots/admin.png) · [Create an event](screenshots/new-event.png) · [Check-in](screenshots/check-in.png) · [Analytics](screenshots/dashboard.png)

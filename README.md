# eventmaxx

[Try the live app](https://eventmaxx.onrender.com/) · [Run locally](#quick-start) · [API docs](https://eventmaxx.onrender.com/api-docs/) · [Test report](TEST_REPORT.md)

Find an event, book tickets for your group and show a QR code at the door. Organizers can manage events, add seats, check in guests and track sales.

## Try it in a minute

1. **Create an account** on the [demo site](https://eventmaxx.onrender.com/register), then sign in. Use test details. The demo database can reset.
2. In **Explore**, choose **Book**, select a quantity and confirm the total. Try **Indie Game Jam** for a free ticket or **City Street League** to see the waitlist when it's sold out.
3. Open **My bookings** to download tickets or cancel an unused booking before the event starts.

## Screenshots

[<img src="docs/screenshots/demo-events.png" width="49%" alt="Explore six demo events with prices and seat counts">](docs/screenshots/demo-events.png)
[<img src="docs/screenshots/checkout.png" width="22%" alt="Review two tickets and the total on mobile">](docs/screenshots/checkout.png)
[<img src="docs/screenshots/bookings.png" width="22%" alt="Find a booking and show tickets on mobile">](docs/screenshots/bookings.png)

## Quick start

Use **Node.js 24** and npm. From the repository root, run these commands in PowerShell. They build the React frontend and Express API and serve both on one port.

```powershell
npm.cmd --prefix backend ci
npm.cmd --prefix frontend ci
npm.cmd --prefix backend run build
npm.cmd --prefix frontend run build
$env:SEED_DEMO_EVENTS = "true"
$env:DATABASE_PATH = "data/demo.sqlite"
npm.cmd --prefix backend run start:full
```

Open [localhost:3000](http://localhost:3000). The first run creates six events in `backend/data/demo.sqlite`. Later runs keep your changes. If port 3000 is busy, set `$env:PORT = "3100"` before the last command and open port 3100 instead.

On macOS or Linux, use `npm` instead of `npm.cmd` and replace the two PowerShell environment lines with `export SEED_DEMO_EVENTS=true DATABASE_PATH=data/demo.sqlite`.

**To try admin tools**, register a separate organizer account. Open another PowerShell terminal at the repository root and substitute the registered email below. Then sign in again and open **Admin**.

```powershell
$env:DATABASE_PATH = "data/demo.sqlite"
npm.cmd --prefix backend run admin:promote -- organizer@example.com
```

## For developers

The project uses TypeScript, React, Tailwind CSS, Express and SQLite. To run both test suites after installing dependencies, use `npm.cmd --prefix backend test` and `npm.cmd --prefix frontend test`.

| If you want to… | Start here |
| --- | --- |
| Run separate development servers or configure hosting | [Setup guide](docs/guide.md) |
| Test a purchase with an organizer and a buyer | [Two-account walkthrough](docs/guide.md#two-account-walkthrough) |
| See request examples, errors and retry behavior | [API reference](docs/api.md) |
| Check the test results and test-first commits | [Test report](TEST_REPORT.md) |

## My AI Usage

I chose the feature order, name and pixel-art direction. OpenAI Codex helped design the booking rules and wrote code and tests across the stack, including seat allocation and cancellation. I used Antigravity for GitHub Actions, Docker, Render setup and interview preparation.

Working in small steps helped me tell two signup failures apart. I ran the first registration test and saw a 404 because the route didn't exist yet. Later I reported a browser connection error. That experience showed me why I also need to check the running frontend against the API.

[AI contributions by milestone](docs/ai-usage.md) · [Conversation index](prompts/README.md)

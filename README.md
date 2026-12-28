# Pulse Hub

Pulse Hub is the home server for the Pulse apps: one place for the family's profiles, the exercise library and every
finished workout. It runs as a single Docker container and keeps its data in a Postgres database you already have.

| App | What it runs on |
|---|---|
| [Pulse Run](https://github.com/jackxuhong/pulse-run) | Treadmill console (Android) |
| [Pulse Ride](https://github.com/jackxuhong/pulse-ride) | Exercise bike tablet (Windows) |
| [Pulse Timer](https://github.com/jackxuhong/pulse-timer) | Gym timer (Windows) |
| **Pulse Hub** | Home server: profiles, exercises, workout history, web page |

## How it fits

- **The devices start every connection.** The hub starts none, unless you [turn on emails](#summary-emails). When a device starts it downloads the profiles and
  the exercise library and caches them. When a workout ends it uploads the record. If the hub can't be reached, the
  device keeps working from its cache and sends the waiting workouts later.
- **Profiles and exercises are managed on the hub.** A person or exercise kept on one device only can be sent with
  "promote to hub"; it then waits in the web page until an admin approves it.
- **Workouts** share one core (who, when, kind, duration, heart rate) plus a part per kind: cardio keeps every data
  point with its own time (speed, incline, power, cadence, heart rate…); strength keeps sets of exercise, reps and
  weight. The record is also kept exactly as the device sent it, so later exports (FIT/TCX for Strava) need no change
  to the database.
- **Units.** Everything is stored in metric, plus the unit it was entered in, so a 25 lb dumbbell shows as 25 lb and
  a run in km shows in km. Each person, device and exercise can use metric or imperial.
- **Access.** Viewing needs no login: anyone on the home network can open the web page and see everything, and
  devices just pick a person. Adding, editing or deleting profiles and exercises, and editing or deleting workouts,
  needs the **admin password**. Devices upload new workouts without it: an upload can only add a record, never
  change or replace one.
- **Private links.** Each person has a link that opens their page and lets them change their own email choices without
  the admin password. An admin copies or resets it on the person's page. Whoever has the link has that access.
- **Nothing is lost by accident.** Every delete asks first and goes to the **recycle bin**, where it can be restored
  for 30 days before it is removed for good. Deleting a person takes their workouts to the bin with them, and
  restoring the person brings them back.
- **Clock correction.** Each upload carries the device's clock; the hub shifts the start time when a device clock is
  more than two minutes off.

A person's page shows their **progress**: a training calendar, time per week by activity or heart-rate zone, strength
per exercise and body part, and speed or power against heart rate.

Live data over MQTT and coaching come later; the API leaves room for them.

## Set it up on the home server

You need Docker on the server (or VM) and a Postgres server it can reach (Postgres 13 or newer).

**1. Make a database and user for the hub.** On the Postgres server, edit the password in
[db/setup.sql](db/setup.sql) and run it as a superuser:

```sh
psql -U postgres -f db/setup.sql
```

The hub creates and upgrades its own tables when it starts.

**2. Build the image** (or, once a version is tagged, pull `ghcr.io/jackxuhong/pulse-hub:<version>`):

```sh
git clone https://github.com/jackxuhong/pulse-hub.git
cd pulse-hub
docker build -t pulse-hub .
```

**3. Run it.** Put the settings in an env file that stays on the server (see [.env.example](.env.example)):

```sh
cp .env.example /srv/pulse-hub.env     # then edit it: PGHOST, PGPASSWORD, ...
docker run -d --name pulse-hub --restart unless-stopped -p 8080:8080 --env-file /srv/pulse-hub.env pulse-hub
```

Open `http://<server>:8080`. The devices use the same address as their hub address (Pulse Run: Settings → Pulse Hub
address).

**4. Set the admin password.** Either put `PULSE_ADMIN_PASSWORD=...` in the env file (it can then only be changed
there), or leave it out and set it on the web page with **Set admin password** on your first visit. Until one is
set, the first person to open the page can set it, so set it straight away. The password is stored only as a scrypt
hash. Use **Unlock admin** in the page to make changes, and **Lock** when done.

### Settings

| Variable | Default | What it does |
|---|---|---|
| `PGHOST`, `PGPORT`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | `localhost`, `5432`, `pulse`, `pulse`, none | The hub's database. |
| `DATABASE_URL` | none | Instead of the five above, e.g. `postgres://pulse:pw@db-host:5432/pulse`. |
| `PGSSL` | `false` | `true` if your Postgres requires TLS. |
| `PULSE_ADMIN_PASSWORD` | none | Admin password (at least 8 characters). Without it, set one in the web page. |
| `PORT` | `8080` | Port the hub listens on. |
| `PULSE_BIN_DAYS` | `30` | Days deleted things stay in the recycle bin. |
| `PULSE_CLOCK_TOLERANCE_S` | `120` | Device clocks further off than this are corrected. |
| `PULSE_ADMIN_SESSION_HOURS` | `12` | How long an admin unlock lasts. |
| `PULSE_RESEND_KEY` | none | A [Resend](https://resend.com) API key; a sending-only key is enough. Without it the hub sends no email. |
| `PULSE_MAIL_FROM` | none | Sender, e.g. `Pulse Hub <pulse@example.com>`. Needed with a key. |
| `PULSE_PUBLIC_URL` | none | This hub's address, for links in emails. Needed with a key. |
| `PULSE_TIMEZONE` | none | Such as `Europe/London`: when a day, week and month start. Needed with a key. |

### Summary emails

People can get a summary of their week (Mondays) and month (the 1st), at 08:00 or up to two days later if the hub was
off. It is off for everyone at first. Add the person's email address, open their page as admin, and give them their
**private link**; only they can turn the emails on. The Admin page lists what was sent and what failed.

Without a domain of your own at Resend, send from `onboarding@resend.dev`; Resend then delivers only to the address of
your own Resend account. The emails hold workout totals and records, but no heart rate, weight or age. Their links work
only on the home network, or through a VPN into it. Don't open the hub to the internet for them.

### Backups

All data is in the `pulse` database, so your usual Postgres backups cover it, for example
`pg_dump -Fc pulse > pulse-$(date +%F).dump`.

## Bringing in older workouts

Old history from the existing apps comes in through importers, which turn an export file into the same records the
devices upload. Records the hub already has are skipped, so an import can be run twice. In the web page: **Admin →
Import old workouts** (with **Check the file** first). From the command line, inside the container:

```sh
docker exec -it pulse-hub node server/import/cli.js --list
docker exec -it pulse-hub node server/import/cli.js --format pulse-json --profile 2 --dry-run /path/in/container/file.json
```

Today there is one importer, `pulse-json` (Pulse records as JSON or JSON lines). Importers for the existing apps'
CSV files are added in [server/import/](server/import/index.js) once there is a sample export from each device.

## API

See the [API reference](https://github.com/jackxuhong/pulse-home/blob/main/architecture/api.md) and the
[workout record format](https://github.com/jackxuhong/pulse-home/blob/main/architecture/workout-record.md) in
[Pulse Home](https://github.com/jackxuhong/pulse-home), which holds the documents shared by all the Pulse apps.

## Development

Needs Node 22 and a Postgres to point at.

```sh
npm install
# a throwaway Postgres: docker compose up -d db   (or any local Postgres with a pulse user)
export PGHOST=localhost PGUSER=pulse PGPASSWORD=local-dev-only PGDATABASE=pulse
npm run dev          # API on :8080, restarts on changes
npm run dev:web      # web page with hot reload on :5173, calling the API on :8080
npm run demo         # made-up people and workouts, only into an empty hub
```

Tests need a database whose name contains `test`; every table in it is dropped and rebuilt:

```sh
createdb -O pulse pulse_test
TEST_DATABASE_URL=postgres://pulse:local-dev-only@localhost:5432/pulse_test npm test
```

`docker compose up --build` runs the hub with its own throwaway Postgres for a quick try on a laptop.

Layout: `server/` is the Express API (`app.js` routes, `records.js` checks uploads, `workouts.js`, `library.js`,
`bin.js`, `auth.js`, `mail.js` and `summary.js` (emails), `import/`), `db/migrations/` the schema, `web/` the React page (built into `dist/` and served by
the hub), `test/` the tests.

## Privacy

This repository holds code only. Workout data, profiles, passwords and home-network details stay on the hub and its
database and are never committed here; tests and the demo use made-up people.

## Licence

MIT. See [LICENSE](LICENSE).

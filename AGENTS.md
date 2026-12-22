# Pulse Hub: notes for AI agents

Home server for the Pulse apps: Express 5 API, React 19 page, Postgres 13+, shipped as one Docker image. See
[README.md](README.md) for what it does and how to set it up.

## Shared documents

This repo is one of the `pulse-*` apps. Documents that more than one of them depends on live in
[pulse-home](https://github.com/jackxuhong/pulse-home), normally cloned beside this repo at `../pulse-home`. Read them
there before changing anything that crosses repos:

- `architecture/overview.md`: how the apps fit together; `decisions.md`: why
- `architecture/api.md`: every hub API call
- `architecture/workout-record.md`: the `pulse.workout/1` format
- `architecture/device-integration.md`: people, outbox, clock correction, MQTT topics
- `requirements/`: what each app must do, and `open-items.md` for known gaps
- `operations/`: install, upgrade, back up, release

Keep it that way:

- **Don't add shared documents or copies of them here.** Put them in pulse-home and link to them. Only what this app
  alone needs belongs in this repo.
- A change to the API, the workout record or live data goes into pulse-home first, then the hub, then the device apps.
- This repo is public: no real names, workout data, passwords or home-network addresses, in tests and examples too.

## Layout

- `server/`: the API. `app.js` routes, `records.js` checks uploads, `workouts.js`, `library.js` (people and exercises),
  `bin.js`, `auth.js`, `config.js`, `import/`
- `db/migrations/`: the schema. Run in name order when the hub starts.
- `web/`: the React page, built by Vite into `dist/` (not committed)
- `test/`: Node's own test runner, with supertest

## Commands

```sh
npm install
npm run dev        # API on :8080, needs Postgres
npm run dev:web    # page on :5173
npm run build
TEST_DATABASE_URL=postgres://pulse:local-dev-only@localhost:5432/pulse_test npm test
```

The API tests **drop every table** in their database, so its name must contain `test`. Without Postgres,
`node --test test/records.test.js test/format.test.js` still runs.

## Rules for changes

- Never edit a migration that has been merged; add the next numbered file.
- Keep accepting what older device apps send. They are updated by hand and can lag for a long time.
- Viewing, uploading workouts and promoting a person or exercise stay open; every other change needs the admin password.
  An upload can only add a record.
- Deletes go to the recycle bin. Values are stored in metric, with the unit as entered.
- Changed a route or a field? Update `architecture/api.md` in pulse-home in the same piece of work.
- The version is in both `package.json` and `server/app.js`; keep them the same.

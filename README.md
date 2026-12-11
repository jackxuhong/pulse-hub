# Pulse Hub

Pulse Hub will be the home server for the Pulse apps: one place for profiles, workout history, reports and live
data. **No code yet.** This page sets out the scope and the interface the apps already use; work starts when it's
asked for.

| App | What it runs on |
|---|---|
| [Pulse Run](https://github.com/jackxuhong/pulse-run) | Treadmill console (Android) |
| [Pulse Ride](https://github.com/jackxuhong/pulse-ride) | Exercise bike tablet (Windows) |
| [Pulse Timer](https://github.com/jackxuhong/pulse-timer) | Gym timer (Windows) |
| **Pulse Hub** | Home server: profiles, history, reports, live data |

## How it fits

- **One central hub**, on a home-lab VM or container, or a Raspberry Pi. It sits on the same network as the gym
  devices.
- **The hub starts no connections.** The apps push to it, and anything on the main home network (Home Assistant, a
  browser) connects into it. No firewall opening from the device network is needed.
- **Offline first.** Apps cache profiles and keep finished workouts in an outbox until the hub can be reached, so the
  hub can be down without losing anything.

## Scope

- **HTTP API** for the apps:
  - `GET /api/v1/profiles`: the people, as `{"profiles":[{"id","name","age","weight_kg","sex","max_hr"}]}`.
  - `POST /api/v1/workouts`: one `pulse.workout/1` record; keyed on its `id`, so repeats are harmless (409 when it
    already has it).
  - The record format is in
    [Pulse Run's docs/workout-record.md](https://github.com/jackxuhong/pulse-run/blob/main/docs/workout-record.md).
- **Storage** in SQLite: people, workouts, and a samples table with per-second heart rate plus speed, incline, power
  and cadence where the device has them.
- **Profiles managed here**: name, age, weight, email and heart-rate max. Apps only receive what they need; email
  stays on the hub. People made on a device stay there until they are explicitly promoted to the hub.
- **Clock correction**: each upload carries the device's clock (`device_time_ms`), and the hub shifts the workout's
  start time by the difference. The hub can also serve time (NTP) to devices that have no internet time.
- **Backfill**: old history from the existing apps arrives through the same outbox and the same endpoint.
- **MQTT broker** (Mosquitto) for live data; Home Assistant connects into it and picks up the apps' discovery configs.
- **Reports**: a web page per person with history, trends, and heart-rate zones.

**Later:** coaching, and promoting a device-only person to the hub.

## Privacy

This repository holds code only. Workout data, profiles and any home-network details stay on the hub itself and are
never committed here. Keep secrets (passwords, keys) in local config files that are ignored by git.

## Licence

MIT. See [LICENSE](LICENSE).

# Workout record: `pulse.workout/1`

Every Pulse app uploads finished workouts to `POST /api/v1/workouts` in this format. It is the same format Pulse Run
already sends ([Pulse Run's copy](https://github.com/jackxuhong/pulse-run/blob/main/docs/workout-record.md)), with
the optional fields below added for strength workouts and units. All additions are optional, so older senders keep
working.

## Shared core

| Field | Required | Meaning |
|---|---|---|
| `format` | yes | `"pulse.workout/1"` |
| `id` | yes | Unique and stable, 1-200 of `A-Z a-z 0-9 . _ : @ -`, e.g. `run-treadmill-1765400000000`. The hub keys on it, so resending is harmless. |
| `activity` | yes | What was done: `treadmill`, `bike`, `strength`, … |
| `kind` | no | `cardio`, `strength` or `other`. Worked out from `activity` when left out. |
| `started_at_ms` | yes | Start, by the device's clock, in ms since 1970. |
| `device_time_ms` | no | The device's clock when sending. The hub corrects the start if the device clock is off. |
| `duration_s` | yes | Length of the main part in seconds. |
| `person` | no | `{"id": "<hub profile id>", "name": "..."}`. An unknown id is stored as unassigned. |
| `app`, `app_version`, `device` | no | Who sent it. |
| `units` | no | `metric` (default) or `imperial`: how this workout is shown. Values are always metric. |
| `simulated` | no | `true` for test runs (e.g. Pulse Run's simulator); kept out of history views. |
| `program` | no | `{"kind", "name"}` of the plan or route. |
| `moving_s`, `ended`, `distance_m`, `calories_kcal`, `climb_m` | no | As in Pulse Run. |
| `hr` | no | `{"avg", "max", "zone_s": [...], "max_hr"}` or `null`. |
| `notes` | no | Free text. |
| `<activity>` | no | A summary block named after the activity, e.g. `"treadmill": {"avg_speed_kmh": 8.4, ...}`; kept as the workout's details. |

## Cardio: `samples`

One row per data point, each with its own time from the start:

```json
"samples": {
  "fields": ["t", "phase", "speed_kmh", "incline_pct", "hr", "distance_m"],
  "phases": ["warmup", "main", "cooldown", "finished"],
  "rows": [[0, 0, 3.0, 0.0, 98, 0], [1, 0, 3.1, 0.0, 99, 1]]
}
```

- Time is `t` in seconds or `t_ms` in milliseconds from the start.
- Columns the hub knows: `phase`, `hr` (0 = no reading), `speed_kmh`, `incline_pct`, `power_w`, `cadence_rpm`,
  `resistance`, `distance_m`, `elevation_m`. Any other column is kept too.

## Strength: `strength.sets`

```json
"strength": {
  "sets": [
    {"exercise_id": "13", "exercise": "Dumbbell curl", "reps": 12, "weight": 25, "unit": "lb"},
    {"exercise": "Back squat", "reps": 5, "weight": 80, "unit": "kg", "rest_s": 90},
    {"exercise": "Push-up", "reps": 20}
  ]
}
```

- `exercise_id` is a hub exercise id from `GET /api/v1/exercises`; without it the name is matched to the library.
  An exercise not in the library keeps its name.
- Weight is `weight` with its `unit` (`kg` or `lb`), stored as kilograms plus the value and unit as lifted, so it
  shows back exactly as entered. `weight_kg` alone also works. Leave weight out for body-weight exercises.
- Optional per set: `duration_s`, `rest_s`, `hr_avg`. Other fields are kept.

## Replies

`201` stored · `409` already stored (count it as sent) · `422` problems, listed in `details` · `400` not JSON.

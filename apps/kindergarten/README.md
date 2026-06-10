# Kindergarten Management System

A self-contained web app for running a kindergarten: children roster, teachers,
class groups with capacity tracking, and daily attendance. Zero dependencies —
just [Bun](https://bun.sh) (the server uses `Bun.serve` and the built-in
`bun:sqlite`).

## Run it

```bash
cd apps/kindergarten
bun start            # http://localhost:3000
bun run dev          # watch mode
PORT=4000 bun start  # custom port
```

On first run the app creates `kindergarten.db` (SQLite) next to the app and
seeds it with demo data so every screen has something to show. Set
`KINDERGARTEN_SEED=0` to start with an empty database instead.

## Features

- **Dashboard** — enrollment stats, today's attendance summary, per-group
  occupancy bars.
- **Children** — full CRUD with search (child or guardian name), group filter,
  guardian contact info, and allergy badges. Adding a child to a full group is
  rejected server-side.
- **Attendance** — pick a date and group, mark each child Present / Late /
  Absent with one click (click again to clear). One record per child per day.
- **Groups** — CRUD with capacity and lead-teacher assignment. Groups with
  enrolled children can't be deleted; capacity can't drop below enrollment.
- **Teachers** — CRUD with role, contact info, and a count of groups they lead.

## API

All endpoints are under `/api` and speak JSON:

| Endpoint | Methods | Notes |
|----------|---------|-------|
| `/api/stats` | GET | Dashboard counters + group occupancy |
| `/api/children` | GET, POST | GET supports `?search=` and `?group_id=` |
| `/api/children/:id` | PUT, DELETE | |
| `/api/teachers` | GET, POST | |
| `/api/teachers/:id` | PUT, DELETE | Leading groups become unassigned |
| `/api/groups` | GET, POST | Includes teacher name + enrolled count |
| `/api/groups/:id` | PUT, DELETE | Delete blocked while children enrolled |
| `/api/attendance` | GET, POST | GET requires `?date=YYYY-MM-DD`, optional `?group_id=`. POST upserts; `status: null` clears |

## Tests

```bash
bun test
```

Tests spin up the real server on a random port with an in-memory database and
exercise the API end to end (CRUD, validation, capacity limits, attendance
upsert/clear).

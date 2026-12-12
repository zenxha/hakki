# railsense

Tokyo train route drill — practice finding fast lines and transfers between stations without reaching for 乗換案内.

## How it works

- Given an origin and destination, build your route leg by leg: pick a line serving your current station, then choose where to get off (either the destination or a transfer hub).
- **Blind** mode shows only faint, unlabeled tracks until you submit; **Map** mode exposes clickable stations and line geometry while you answer.
- **Central** focuses on hubs within ~8 km of Tokyo Station; **Greater Tokyo** opens up the full 207-hub / 1,419-station network.
- On submit, your route is scored in real weekday timetable minutes and drawn alongside the fastest route on the MLIT N02-25 Tokyo rail map.

## Data & Attribution

Derived timetable matrices, station metadata, and N02-25 track shapes are reused from [kaname](https://github.com/zenxha/kaname). See [`data/LICENSES.md`](./data/LICENSES.md) for source licenses and attribution.

## Run & Test Locally

```bash
python3 -m http.server 8080 -d projects/railsense
node --test projects/railsense/tests/*.test.mjs
```

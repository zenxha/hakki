# railsense

Tokyo train route drill — practice finding fast lines and transfers between stations without reaching for 乗換案内.

## How it works

- Given an origin and destination, build your route leg by leg: pick a line serving your current station, then choose where to get off (either the destination or a transfer hub).
- Differently-named stations that form one transfer complex (馬喰町 ↔ 馬喰横山 ↔ 東日本橋, 浜松町 ↔ モノレール浜松町, 日比谷 ↔ 有楽町, …) are linked by walking transfers. Their lines appear under a "walk → …" header in the line picker. The walks and their minutes come from each station's `walks` list in kaname's `stations.json`, so the game offers exactly the walks the timetable model knows (88 pairs, including 大手町 ↔ 東京 and 新橋 ↔ 汐留).
- The map shows Tokyo's rail lines in muted official colors with only your origin and destination labeled — like glancing at an unlabeled transit diagram — and lights up both your route and the fastest route on submit.
- On submit, your route is scored in real weekday timetable minutes using `kaname`'s matrices and drawn alongside the fastest route on the MLIT N02-25 Tokyo rail map.

## Data & Attribution

Derived timetable matrices, station metadata, and N02-25 track shapes are reused from [kaname](https://github.com/zenxha/kaname). See [`data/LICENSES.md`](./data/LICENSES.md) for source licenses and attribution.

## Run & Test Locally

```bash
python3 -m http.server 8080 -d projects/railsense
node --test projects/railsense/tests/*.test.mjs
```

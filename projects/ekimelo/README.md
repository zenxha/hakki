# 発揮 HAKKI — EkiMelo Tokyo Departure Melody Lab

An interactive Tokyo rail map, historic train departure melody archive (1989–2024), and Web Audio hardware synth variation lab backed by **44 real SMF `.mid` files**.

| Night (21:30 JST) | Midday (12:30 JST) |
| --- | --- |
| ![EkiMelo Night](docs/map.png) | ![EkiMelo Day](docs/map-day.png) |

| Golden Hour Dusk & Clock Scrubber (17:06 JST) | Mobile Blue Hour (18:36 JST) |
| --- | --- |
| ![EkiMelo Dusk](docs/map-dusk.png) | ![EkiMelo Mobile](docs/map-mobile.png) |

## Features

- **Real Tokyo Geography & Stitched MLIT Rail Network**: Built on real MLIT N02-25 rail geometry (`JY`, `JC`, `JB`, `JK`, stitched seamlessly across station platform gaps) layered over real OpenStreetMap Tokyo coastline, Tokyo Bay, reclaimed islands (Odaiba, Toyosu, Harumi, Tsukishima, Tennoz, Oi Wharf), Sumida / Arakawa / Kanda rivers & canals, Imperial Palace moats, and urban parks (`data/tokyo-geography.json`).
- **24-Hour Solar Lightmap & Interactive JST Clock**: Continuously interpolates the entire map, typography, and UI palette across dawn, warm drafting-paper midday, golden hour, blue hour, and nocturnal OLED night. Click or drag the clock pill to scrub any hour, lock a mood, or jump back to live Tokyo time (`?hour=` query param also supported).
- **Clock-Driven Ambient Tokyo Trains**: Stitched directional loops on the real Yamanote, Chuo, Sobu, and Keihin-Tohoku tracks with headway density tied to the JST clock (morning/evening rush, regular daytime, last trains, and overnight maintenance).
- **Restrained Atmospheric Layer**: Flowing river current dashes, Tokyo Bay solar water glints, subtle seasonal air specks, and throttled hairline acoustic/train departure pulses.
- **44 Real Tokyo Departure Melody `.mid` Files** (`midis/*.mid`, sourced from Yamaha XG transcriptions at [shtr-m.net](https://shtr-m.net/mid/midi.html)):
  - **1989 Yamaha Dawn**: Shinjuku Track 12 (`shinjuku-1989.mid`) & Track 5 (`shinjuku-1989-5.mid`)
  - **UNI-PEX (日本電音)**: `春`, `春 エコー/トレモロ`, `せせらぎ`, `新橋1番線`, `高原`
  - **Hiroshi Shiozuka / Gokan-Kobo (五感工房)**: `JR-SH1-1`, `JR-SH1-3 (東京)`, `JR-SH2-1`, `JR-SH3-1`, `JR-SH3-3 (東京山手線)`, `JR-SH5-1`, `JR-SH7-3 (御茶ノ水)`, `JR-SH8-1`
  - **Toyo Media Links (東洋メディアリンクス)**: `Water Crown` (1 & 2), `Verde Rayo` (Standard & Low), `Gota del Vient` (Standard & Shimbashi Low), `Cielo Estrellado`, `原宿 A / B`
  - **Teichiku / Sound Factory**: `新たな季節`, `airy`, `twilight`, `遠い青空`, `小川のせせらぎ` (V1 & V2), `花のほころび`, `古いオルゴール`, `メロディー`, `スプリングボックス`, `Dance On`, `海の駅`, `大崎 1 / 3`
  - **Local ご当地 Heritage**: `さくらさくら A/B` (Komagome), `鉄腕アトム A/B` (Takadanobaba), `第三の男` (Ebisu), `鉄道唱歌` (Shinagawa)
  - **JNR Bell**: Procedural electromechanical departure bell (`発車ベル`) for Ueno, Shin-Okubo, and pre-1989 platforms
- **8 Hardware Synth Variations + Tokyo Platform PA Acoustics**: Audition any `.mid` through YAMAHA DX7 FM, Roland SC-88Pro PCM, Toyo Media Links ROM, UNI-PEX Standard & Tremolo, Sound Factory Stereo Bell, Modern Digital, or JNR Bell — with semitone pitch shifting, ROM playback speed, tremolo depth, TOA/National horn speaker + concrete platform convolver reverb, and conductor cutoff (`ブツ切り`).
- **Drag-and-Drop `.mid` Support**: Drop any external Format 0 / Format 1 `.mid` file to play it through the synth rack, or export any melody (with your pitch/speed tweaks) as `.mid`.

## Run & Test Locally

```bash
python3 -m http.server 8080 -d projects/ekimelo
node --test projects/ekimelo/tests/*.test.mjs
```

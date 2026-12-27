<img align="right" src="public/green-cat.svg" width="68" alt="Tripkeep’s apple cat">

# Tripkeep

**Reopen the Melbourne trip you previewed, even if you never chose a route.**

[![Checks](https://github.com/shaohsuanw803-boop/tripkeep/actions/workflows/check.yml/badge.svg?branch=main)](https://github.com/shaohsuanw803-boop/tripkeep/actions/workflows/check.yml)
[One-page case study](docs/Tripkeep-Case-Study.pdf) · [Run the demo](#quick-start) · [Architecture](docs/ARCHITECTURE.md) · [Test the claims](#verify-it-yourself)

As an international student in Melbourne, I often checked a route, pocketed my phone and boarded the train. When I reopened the map a few stops later, a new search from my current position could give me a different connection. I still needed to know **which tram stop I had planned to use**.

Tripkeep saves the options as soon as a search succeeds. Choose a service and its original timetable stays readable alongside any newer estimates.

| Recover the list | Reopen the chosen service | Ask where to change |
| --- | --- | --- |
| ![Last search opens the transit options without asking for a location](docs/v33/resume-list.png) | ![The restored 08:30 Mernda train from Platform 9 connects to Tram 3](docs/v33/restored.png) | ![Tripkeep points to Melbourne Central and the 220 m walk to Swanston Street Stop 8](docs/v33/change.png) |

*Built-in example from Southern Cross to the University of Melbourne. All three screens use the same simulated trip.*

## Small things that mattered on my commute

- **The page closed before I picked a train.** Reopen the list offline. If a new search returns different departures, [Recent trips](docs/GUIDE.md#recover-an-earlier-search) can keep the previous set too.
- **Another tram pulled up first.** [Compare one alternative](docs/v33/alternative.png) at the same stop. Check its direction, stops and arrival before switching. You can return to the original trip.
- **I asked for a beach suggestion.** The [assistant](docs/V33.md) keeps the answer on the map. It waits for my choice before changing the destination.

## Quick start

Use **Node.js 24 or later**. The demo needs no account, API keys or location access.

```sh
git clone https://github.com/shaohsuanw803-boop/tripkeep.git
cd tripkeep
npm ci
npm run build
npm run preview
```

On Windows, [Start-Tripkeep.cmd](Start-Tripkeep.cmd) can install, build and open the app after cloning. **The app links below open on your computer.** Keep the preview running. If the launcher opens port `4191`, use that port in place of `4188`.

### One-minute walkthrough after setup

Use a fresh browser profile for the full sequence. If the sample already shows your saved Mernda line → Tram 3 trip, continue at step 3.

1. Open the [sample trip](http://127.0.0.1:4188/?demo=1&view=sample&lang=en). Reload before choosing anything. Tap **Last search** to recover the list.
2. Choose **Mernda line → Tram 3**. When **Saved** appears, reload again. Look for **Trip restored** and the same **08:30** train from **Platform 9**.
3. Tap **Ask** and type `Where do I change?` and press Enter. The cat points you to Swanston Street, Stop 8, a 220 m walk from Melbourne Central.
4. Open the [waiting demo](http://127.0.0.1:4188/?demo=1&view=wait&lang=en). Keep the tab visible for about nine seconds. When **Waiting for Tram 3?** appears, tap **Other services**. Look for **4 stops** and **08:58**. Try **Switch to Tram 72**, then **Original trip**.

### Plan a real trip

Follow the [live routing setup](docs/GUIDE.md#plan-a-real-trip) to enable address search and directions. **Transit**, **Drive** and **Walk** reuse the two endpoints. New routes need a connection.

### Optional online services

[Connect Transport Victoria or a language service](docs/GUIDE.md#optional-online-services) from the local app. The demo needs neither. Alerts run for one followed trip while it is open and visible. There is no lock-screen monitoring or turn-by-turn driving guidance.

## How it works

**React · TypeScript · Vite · MapLibre · IndexedDB · Node.js**

A [search snapshot](src/transitSearch.ts) records the options. A [separate update](src/candidates.ts) can change the ETA. The [connection check](src/risk.ts) asks whether a passenger can still make the transfer. Both the list and the assistant use that decision.

[See the data flow](docs/ARCHITECTURE.md) · [Browse the user guide](docs/GUIDE.md) · [中文快速上手](docs/START.md)

## What I tested

| Rider question | Evidence |
| --- | --- |
| Will my options survive a restart? | [Close the browser and stop the server](scripts/replay-offline.mjs). After a simulated six-minute gap, both original options returned offline with no new route request or GPS read. |
| Can the recommendation be wrong by one second? | [A delayed connection](tests/risk.test.ts) stays out of the top spot before, at and just after the connecting departure. |
| Why did the next update take another minute? | [Five paired Tram 58 replays](docs/RELIABILITY.md) moved the refresh from second 119 to second 60 after returning at second 59. Both builds made two upstream requests. |

These are controlled checks. The [live Tram 58 observation](docs/V31.md#tram-58) records a past prediction. The [English](docs/V32.md#english-voice-check-on-25-december-2026) and [bilingual](docs/GUIDE.md#mixed-language-voice-check) speech checks used synthetic voices.

## Verify it yourself

After [setup](#quick-start), use Edge on Windows or install Chromium with `npx playwright install chromium` on other systems. The timing replay needs the full Git history.

```sh
npm test
node --experimental-strip-types scripts/replay-offline.mjs
node --experimental-strip-types scripts/replay-58.mjs
```

[Full verification steps](docs/GUIDE.md#verify-it-yourself) · [Contributing](CONTRIBUTING.md) · [MIT licence](LICENSE) · [Data, software and artwork credits](THIRD_PARTY.md)

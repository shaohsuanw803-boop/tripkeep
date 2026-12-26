<img align="right" src="public/green-cat.svg" width="76" alt="Tripkeep’s green apple cat">

# Tripkeep

**A Melbourne journey planner that remembers the route you previewed, even if you never pressed Start.**

[Read the one-page case study (PDF)](docs/Tripkeep-Case-Study.pdf) · [Run locally](#quick-start) · [How it works](#how-it-works) · [Full guide](docs/GUIDE.md)

As an international student in Melbourne, I’d check Google Maps, put my phone away and look again a few stops later. If the app reloaded mid-trip, it could suggest a different tram from my new location. I just wanted to know **where to change on the trip I’d already picked**.

That’s why Tripkeep saves the options as soon as you preview them. In an offline browser test, [both original options came back after a six-minute break](tests/recovery.browser.mjs) without another route search or a location request.

| Reopen the trip | Ask where to change | Check another tram |
| :--- | :--- | :--- |
| ![Trip restored with the 08:30 Mernda train from Platform 9 and Tram 3](docs/v33/restored.png) | ![The cat explains the 220 metre walk from Melbourne Central to Stop 8](docs/v33/change.png) | ![Four stops on Tram 72 to Melbourne University, with the original trip still available](docs/v33/alternative.png) |

*Southern Cross to the University of Melbourne in the built-in demo. The times and delays here are simulated.*

## Small things that mattered on my commute

**What if I haven’t picked a route yet?** [Last search](docs/v33/resume-list.png) brings back the options I was comparing. Once I pick one, the platforms, transfers and walking directions stay available offline after the first load.

**Can I take the tram in front of me?** I kept watching other trams go by while I waited for mine. Tripkeep [checks the departures at my stop](src/waiting.ts) for other trams that reach the stop where I need to get off. I can see how many stops to ride and when I’d arrive before I switch. The original trip stays one tap away.

**What if I’m just asking?** Try [“What’s the best beach?”](docs/v33/favourite.png) and then [“A quieter one”](docs/v33/reply.png). The cat suggests Sandridge Beach in Port Melbourne. My destination stays put until I ask for directions.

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
3. Tap **Ask** and type `Where do I change?` The cat points you to Swanston Street, Stop 8, a 220 m walk from Melbourne Central.
4. Open the [waiting demo](http://127.0.0.1:4188/?demo=1&view=wait&lang=en). When **Waiting for Tram 3?** appears, tap **Other services**. Look for **4 stops** and **08:58**. Try **Switch to Tram 72**, then **Original trip**.

### Plan a real trip

Copy [.env.example](.env.example) to `.env.local`, set `VITE_PROJECT_CONTACT` to your project’s public HTTPS contact page, then rebuild and restart. See the [Transitous usage policy](https://transitous.org/api/). Choose two places on the [map](http://127.0.0.1:4188/?view=map&lang=en) and directions open automatically. **Transit**, **Drive** and **Walk** share the same start and destination.

### Optional online services

[Transport Victoria](http://127.0.0.1:4188/api/tripkeep/connect#vic) adds alerts for one selected service while the app is visible. [Qwen](http://127.0.0.1:4188/api/tripkeep/connect#qianwen) adds mixed Mandarin and English speech. Cloud voice and text are separate, opt-in settings. Never put keys in Git or `VITE_` variables. [Connection guide](docs/GUIDE.md#optional-online-services).

## How it works

Tripkeep uses **React, TypeScript and Vite**, with a local Node.js service for optional integrations.

- **Trip recovery.** [IndexedDB](src/store.ts) keeps the selected journey and [up to five recent searches](src/lookup.ts) in the same browser profile. A [browser test](tests/recovery.browser.mjs) jumps six minutes ahead, goes offline and recovers the original list.
- **Live updates.** The [Victoria adapter](server/victoria.ts) matches GTFS Realtime updates by service, date and stop. Predictions stay separate from the timetable. [Repeated reports](src/useAlerts.ts) stay quiet.
- **Map search.** MiniSearch runs in a [background worker](src/placeSearch.worker.ts) and [MapLibre](src/mapVenues.ts) displays the results. Save a place as **School** or explore [58,088 mapped places](docs/V31.md#coverage-on-25-december-2026).
- **The cat.** [On-device speech](src/speech.ts) supports English and Mandarin. The [local agent](src/agent.ts) answers from the saved trip. An optional [cloud interpreter](src/hybrid.ts) can clarify requests, but [its allowed replies](src/cloudContract.ts) cannot supply times or switch services.

## What I tested

| Check | Result |
| --- | --- |
| [Recover a preview and a chosen trip](tests/recovery.browser.mjs) | After a six-minute break and an offline reload, the same two options, service IDs and legs came back. A separate check reopened the selected timeline in a fresh tab in the same browser. |
| [Resume Tram 58 updates](tests/resumeFeed.browser.mjs) | In a simulated interruption, returning at 59 seconds triggered a refresh at second 60. [Five paired replays](docs/RELIABILITY.md) confirmed the previous version waited until second 119. A [separate check](tests/victoria.test.ts) protects a 130-second service limit. |
| [Ask, refine, stop or choose](tests/discovery.browser.mjs) | 12 of 12 typed examples passed across English, Mandarin and mixed phrasing. After “No more beach recommendations”, “Take me there” asks which place you mean. |
| [Live Tram 58 predictions](docs/V31.md#tram-58) | A scheduled 18:03 departure moved to 18:05:54. The app alerted once, stayed quiet on the repeated forecast and then showed the revised 18:04:30 prediction. |
| [English dictation](docs/V32.md#english-voice-check-on-25-december-2026) | The right place came first in **24/24** clips, with **20/24** exact transcripts. Median response after speech ended was **236 ms** across 23 timed clips. |
| [Mixed-language speech](docs/GUIDE.md#mixed-language-voice-check) | Qwen preserved the places and direction in **12/12** trials across six phrases played twice. Median response after speech ended was **1.58 s**. |

The first three checks use controlled inputs. The live Tram 58 example records a past prediction. The test did not measure the actual arrival. The speech samples used synthetic voices. Accuracy on a noisy platform remains untested.

## Verify it yourself

```sh
npm test
npm run eval:agent
npm run eval:hybrid
npm run test:browser
node tests/release.browser.mjs
```

The browser checks use Edge on Windows. On other systems, first run `npx playwright install chromium`. The release check uses the clean demo build from Quick start, with `VITE_PROJECT_CONTACT` unset. [Test details](docs/GUIDE.md#verify-it-yourself) · [GitHub Actions](.github/workflows/check.yml)

**Scope.** Saved itineraries can reopen offline. New routes and fresh predictions need a network connection. Tripkeep has no background tracking, lock-screen alerts or turn-by-turn driving guidance.

[MIT licence](LICENSE) for Tripkeep code · [Map, data, model and artwork credits](THIRD_PARTY.md) · [Earlier guide in Chinese](docs/START.md)

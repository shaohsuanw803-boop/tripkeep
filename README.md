<p align="center"><img src="public/green-cat.svg" width="60" alt="Tripkeep’s apple cat"></p>

# Tripkeep · Reopen the route you actually saw

**A Melbourne journey planner that remembers your route before you start navigation.** Preview several trips, close the tab, then pick up where you left off. If you chose a specific train or tram, Tripkeep keeps its stops, times and transfer together. The cat can answer questions about that trip or help check another service at your stop.

[Quick start](#quick-start) · [Voice measurements](#mixed-language-voice-check) · [How it works](#how-it-works) · [Tests](#verify-it-yourself) · [Data and licences](THIRD_PARTY.md)

| Choose a point on the map | Check the stop | Ask where to change |
| --- | --- | --- |
| ![Choose a starting point or destination on the Melbourne map](docs/v25/pin-start.png) | ![The cat identifies Stop 14 on Tram 16](docs/v25/new-off.png) | ![English transfer directions for the selected Chadstone trip](docs/v25/suburban-change.png) |

These map views and route answers come from the live planner in Tripkeep 2.5. The times belong to the captured searches. Check a new route before travelling.

## Quick start

Use Node.js 24 or later. For live routing in a fresh checkout, copy [.env.example](.env.example) to `.env.local` and set `VITE_PROJECT_CONTACT` to your project's public HTTPS contact page before building. See the [Transitous usage policy](https://transitous.org/api/). Without a project contact the demo remains available. On Windows, double-click [Start-Tripkeep.cmd](Start-Tripkeep.cmd). It checks the installed packages and builds the app if needed. To run it from a terminal, open the project folder and enter

```sh
npm ci
npm run build
npm run preview
```

Open the [planner](http://127.0.0.1:4188/?view=plan&lang=en) or the [map](http://127.0.0.1:4188/?view=map). If the Windows launcher reopened the app on port 4191, use [this planner link](http://127.0.0.1:4191/?view=plan&lang=en). **English (Australia)** is the default. Choose **Main menu → Settings & privacy → Language** for Simplified Chinese. This preference survives a reload in the same browser. You can also open a single view in [English](http://127.0.0.1:4188/?lang=en) or [Chinese](http://127.0.0.1:4188/?lang=zh).

Saved places and recent trips belong to the browser profile, host and port used to create them. The Windows launcher can reopen an already running, matching upgrade preview on 4191 when the normal preview is unavailable. The demo has its own trip storage.

### Plan a real trip

1. Open the [Melbourne planner](http://127.0.0.1:4188/?view=plan&lang=en). Type a street address, station, landmark or suburb in **From** and **To**. Saved places work in either field. You can also grant location access for your starting point.
2. Choose **Find both places** for two new addresses. Pick each match from the numbered list or the map. If the name is missing or the wrong entrance comes up, use **Choose on map**, move the pin to the entrance and confirm the endpoint. Selecting a point never starts a trip.
3. Choose **Transit**, **Drive** or **Walk** and confirm the first search. Once results are open, each mode uses the same two places with one tap. **Recent trips** saves a preview before navigation. **Resume trip** reopens your selected service and stops, even if you have moved.
4. Tap the cat and ask “How do I get from 328 Swanston Street to 180 St Kilda Road?” Check Melbourne VIC 3000 and Southbank VIC 3006 before requesting a route. On a selected transit trip, ask “How long does it take?”, “Where do I get off?” or “How many stops?” The app separates the planned stop count from progress it cannot verify.

[Planner](docs/v25/new-planner.png) · [Address matches](docs/v25/new-found2.png) · [Transit results](docs/v25/suburban-routes.png) · [Boarding details](docs/v25/suburban-boarding.png) · [Walking](docs/v25/pin-walk.png) · [Driving](docs/v25/pin-drive.png) · [Desktop](docs/v25/new-desktop.png)

Transitous supplies route options, timetables and stops. The separate Transport Victoria connection can add updates for a matched service. Address search, route planning and saved trips work without that token. The cat reads that itinerary locally in the selected app language. Optional cloud help can interpret a masked request. It cannot invent services or change the trip. A scheduled gap of an hour or more appears as time **between services**, including the transfer walk. This keeps very long overnight connections visible even if they arrive first.

### Try the new search in 2.6

Set **Start** to **University of Melbourne**. Type `dogland` in **Destination**. Pick **Docklands · VIC 3008** or press ↓ then Enter. The 2.6 km estimate is a straight line to the suburb centre. For a specific address, choose the online search or set a pin. Pick **Find transit routes** once, then switch to **Drive**, **Walk** and back to **Transit**. The original list is available again without another transit request while it remains in this comparison.

The list shows up to four matches. Exact public names and postcodes take priority over partial public matches. Nearby results come first within similar groups. Distances use the other endpoint when you have selected one. Otherwise they use an existing location fix or the map centre. The heading names the reference. Typing searches the local catalogue without prompting for location access or sending the fragment to a geocoder. Map tiles can still load for the visible area.

On desktop, hover over another transit option or use Tab to preview it on the map. Click to choose the trip. Hover over the cat to see [one wink](docs/v26/wink.png). Reduced motion keeps the cat still.

[Phone suggestions](docs/v26/search.png) · [Transit](docs/v26/transit.png) · [Drive](docs/v26/drive.png) · [Walk](docs/v26/walk.png)

The interaction design draws on Google’s [Maps search help](https://support.google.com/maps/answer/3092445?hl=en), [directions guide](https://support.google.com/maps/answer/144339?hl=en) and [autocomplete distance reference](https://developers.google.com/maps/documentation/places/web-service/place-autocomplete). Tripkeep uses its own interface, a local search catalogue and Transitous routes. No Google API key is required.

### What the live checks covered

On 24 December 2026, a clean Edge profile in the Melbourne time zone ran these checks against the local build. Addresses, route options and timetables came from live requests. Times vary with the network, the device and the timetable.

| Check | Observed result |
| --- | --- |
| University of Melbourne → Docklands in 2.6 | `dogland` suggested Docklands, VIC 3008. It measured 2.6 km in a straight line. Driving returned 3.88 km and 5 min without traffic. Walking returned 3.26 km and 45 min. Transit → Drive → Walk → Transit used three requests with identical endpoints. The original transit list reopened on the last tap. |
| [An English request for two addresses](docs/v25/new-agent.png) | The cat drafted 328 Swanston Street → 180 St Kilda Road in 66 ms. Address lookup waited for confirmation. The chosen Melbourne and Southbank matches returned four transit routes. On Tram 16, the cat identified Stop 14 in 26 ms. |
| Queen Victoria Market → Chadstone Shopping Centre | The search returned four options. For Tram 59 → Tram 75 → Bus 903, the answer listed both changes and their boarding stops. Reopening the selected trip sent no new route request. |
| Two inner-city pins | The walking preview showed 1.73 km and 25 min. Driving showed 2.31 km and 3 min, excluding traffic. The saved driving route reopened without recalculation. |
| [Mixed-language text sent through the optional Qwen integration](docs/v25/qwen-reply.png) | The client sent “从 P0 坐 tram 去P1” for interpretation. The app replied “Southern Cross → University of Melbourne” in 2.47 s. The address search remained idle. |

Response times above measure single typed requests from browser input to a visible answer. They exclude speech and route retrieval. The independent Victoria feed requires a token and was disconnected for these checks.

### Explore the built-in demo

| Ask about a transfer | Check a tram at the same stop | See the intermediate stops |
| --- | --- | --- |
| ![The transfer at Melbourne Central and the walk to Swanston Street](docs/v24/answer12.png) | ![Tram 72 leaves at 08:49 and reaches the destination at 08:58](docs/v24/alternative.png) | ![RMIT, Queensberry Street and Lincoln Square between the two stops](docs/v24/stops.png) |

These screenshots use the built-in demo clock, example services and the offline map sketch. [See a 320 px phone](docs/v24/alternative-small.png), [compare a direct option](docs/v24/direct.png) or [choose an RMIT campus](docs/v24/campus.png).

1. **Get back to a route.** Open the [sample list](http://127.0.0.1:4188/?demo=1&view=sample) and reload without selecting a service. Open the last search or use **Main menu → Recent trips**. Choose the Mernda line and Tram 3. Close and reopen the demo. Check the 08:30 departure and Platform 9. Once the app has cached the screens you can repeat this offline.
2. **Ask the cat.** On that trip, tap **Ask** and type “Where do I change?” Follow up with “Which platform?” or “What if the train is 6 minutes late?” Try “Is there a direct service?” to see Tram 58. The current trip stays selected until you choose another.
3. **When the tram is late.** Keep the [waiting demo](http://127.0.0.1:4188/?demo=1&view=wait) open for about ten seconds. Tap **Other services**, expand **4 stops**, then choose **Switch to Tram 72**. Use **Original trip** to return. The sample clock and delays are simulated. The demo makes no live timetable or model requests.

For everyday use, save a landmark as **School** in **Saved places**. Try “Take me to school”, “Walk to Melbourne Central”, “From Box Hill to RMIT” or “Resume my last trip”. Review the location and mode before sending a route request. Saved labels work at either end. **Recent trips → Manage** controls automatic deletion and lets you keep individual trips.

## Optional online services

| Feature | Set-up | What leaves the device |
| --- | --- | --- |
| Address and route search | Copy [.env.example](.env.example) to `.env.local`, set `VITE_PROJECT_CONTACT` to a public HTTPS project contact page, then rebuild. This value is public. | The address you search for or endpoints you confirm go to Transitous. The map can fetch tiles for the visible area. |
| Live service changes | In [Connect live services](http://127.0.0.1:4188/api/tripkeep/connect), verify a Transport Victoria token. Choose a matched service and tap its bell. | The local server requests the transport feed. Alerts work while the followed trip is visible. A separate request to check alternatives can send a stop ID to Transitous. |
| Bilingual voice input | Connect a pay-as-you-go [Qianwen AI Beijing key](https://platform.qianwenai.com/home/api-keys) using [the Beijing option](http://127.0.0.1:4188/api/tripkeep/connect#qianwen). Open [Settings & privacy](http://127.0.0.1:4188/?view=settings), enable **Bilingual voice input**, close Settings and press the voice button on the cat. | Each deliberate tap can stream up to 12 seconds of audio to Beijing. A fixed set of public Melbourne names accompanies the request. Tripkeep adds no favourites, history or GPS coordinates. Spoken words can include private information. |
| Text fallback | Independently enable **Use AI for unclear requests** in Settings after connecting Qwen or GLM. | When the app cannot interpret an eligible request, it replaces recognised places with temporary labels such as P0 and P1. The remaining words go to the chosen model. Avoid private details. |

Both AI switches start off and reset on reload. The default voice path uses on-device recognition. English requires an installed Australian English speech pack. In Chinese mode, an optional Mandarin model can load on demand. If a local recogniser is unavailable, you can type. The app does not automatically upload audio.

Keys submitted through the [local setup page](server/connect.html) stay in the server process until disconnection or shutdown. The form clears the input on submission. A successful text verification checks a synthetic trip, while speech access is checked on the first voice request. Usage charges may apply. The speech option is specific to **Qianwen AI (Beijing)**. The separate Alibaba Cloud Model Studio, BigModel and Z.ai options provide text fallback only. Use the key’s issuing platform and region. Never commit a key or put it in a variable beginning with `VITE_`.

With a public project contact configured, the [Swanston Street example](http://127.0.0.1:4188/?view=tram) preselects two public stops. Press **Find trams** to make the request. No personal location is needed.

## Mixed-language voice check

On 24 December 2026 we replayed six short Mandarin and English requests from one synthetic voice through the live Beijing speech API twice. The expected places and direction appeared in **12 of 12** trials, compared with **0 of 6** in the previous Mandarin-only test. One phrase used the Chinese equivalent of “to” in both runs. This small sample does not establish accuracy on a noisy platform or across different speakers.

| Measurement | Observed result |
| --- | --- |
| End of speech to first result frame | Median 1.58 s, range 1.40–1.87 s |
| Tap to listening indicator with the test microphone | Median 147 ms |
| Separate text-model calls for the 12 spoken requests | 0 |
| Speech cost at the [published Qwen rate](https://platform.qianwenai.com/docs/models/qwen-audio-3-1-asr-flash-streaming) | Approximately ¥0.0042 per six clips |
| Separate written requests | 1 handled locally, 5 answered by Qwen with a 677 ms median round trip |

Open the [voice report](docs/v24/voice-check.html) locally for both passes, the initial failures and the test method. [Measurements](docs/v24/voice-data.json) contain public example phrases, timings and token counts. The [streaming adapter](server/streaming.ts) displays a final sentence without waiting for usage accounting. Interim words never trigger a route. A failed attempt is not retried automatically.

## How it works

| Rider need | Implementation and evidence |
| --- | --- |
| Hear about a changed departure | [Transport Victoria adapter](server/victoria.ts) decodes GTFS Realtime with official bindings. [Service-day checks](src/serviceIdentity.ts) and [alert receipts](src/useAlerts.ts) handle stale reports, minute-to-minute changes and corrections across tabs. |
| Find any two endpoints | [The planner](src/Planner.tsx) pairs address matches with numbered map pins. The [map picker](src/PointPicker.tsx) accepts a coordinate even if the address is missing. [Browser tests](tests/livePlanner.browser.mjs) cover swapped places, cancelled searches and private labels. |
| Show local suggestions while typing | [A search worker](src/placeSearch.worker.ts) uses [MiniSearch](src/placeCatalogue.ts) for prefix and typo matching. [Turf](src/searchOrigin.ts) measures straight-line distance. [Browser tests](tests/mapSearch.browser.mjs) verify keyboard control, delayed responses, endpoint reuse and request counts. |
| Ask for directions in English | [Request handling](src/routeRequest.ts) drafts reviewable fields. [Trip answers](src/tripAnswers.ts) use the selected schedule and verified updates. [Tests](tests/livePlanner.test.ts) cover ordinary English questions, bilingual commands and long transfers. |
| Check the tram in front of you | [Stop checks](src/waiting.ts) require the original stop, mode and a later alighting stop. The [ride guide](src/RideBubble.tsx) distinguishes stop numbers, the headsign and the rider’s alighting stop. The [panel](src/WaitingPanel.tsx) rechecks the selected service before switching. [Browser fixtures](tests/next.browser.mjs) cover a newly skipped stop and backing out. |
| Understand a mixed-language request | [Local-first interpreter](src/hybrid.ts) replaces recognised places with temporary IDs. An optional [loopback bridge](server/gateway.ts) accepts one narrow [intent schema](src/cloudContract.ts). No model can supply a route or departure time. |
| Recover the list before choosing a service | [Validated snapshots](src/lookup.ts) keep up to five unselected searches and one set of alternatives linked to a selected trip. [Recovery tests](tests/recovery.browser.mjs) use a six-minute clock jump, offline reload and deletion. |
| Choose a tool locally | [Goal-oriented planning](src/agent.ts) uses goap-solver to pick the next allowed action. [The confirmation control](src/AgentCard.tsx) grants exactly one request for the shown endpoints and preference. [Agent cases](tests/agent.test.ts) cover negative commands, unavailable evidence, exact aliases, service identity and per-trip walking pace. |
| Restore the original service offline | [Identity](src/identity.ts) and [IndexedDB transactions](src/store.ts) preserve the service, stops, schedule, geometry and opening order. [Cross-tab tests](tests/routing.browser.mjs) exercise out-of-order updates. |
| Avoid confident wrong answers | [Trip questions](src/tripQuestion.ts) select the relevant ride. [Answers](src/tripAnswers.ts) distinguish the plan, fresh observations, unknowns and what-if questions. [Tests](tests/tripAnswers.test.ts) cover wrong services, dates, transfer direction and cancellations. |
| Handle a voice typo without guessing a campus | [Local recognition](src/speech.ts) uses the browser’s installed English or Mandarin speech pack. Mandarin can also load Vosk on demand. [Place matching](src/placeNames.ts) uses pinyin-pro and Damerau–Levenshtein. The rider confirms a result before a routing request. |
| Explore a detour without losing transit | [Transitous](src/api.ts) supplies transit and [road directions](src/road.ts). The [map](src/MapView.tsx) reuses MapLibre, Turf and math.gl. Standalone road previews can be restored. A linked detour keeps the original transit selection. |
| Protect saved addresses | [Consent](src/placeConsent.ts) is off by default. Optional ranking retains at most 20 confirmed favourite IDs with timestamps for 30 days. [Browser checks](tests/places.browser.mjs) cover edits in a second tab, demo isolation and draft restoration. |

Tripkeep uses React, TypeScript and Vite, with MapLibre for the map and IndexedDB for local storage. The [agent](src/agent.ts) can inspect a saved trip, rank available routes and ask permission to request a new one. The [server](server/gateway.ts) accepts a limited set of model responses. A model cannot invent a timetable, call arbitrary tools or switch a service on the rider’s behalf.

## Verify it yourself

```sh
npm test
npm run eval:agent
npm run eval:hybrid
npm run test:browser
```

- [Agent evaluation](tests/evaluate-agent.mjs) prints action traces, permission assertions and warm text-processing percentiles. Timings exclude speech recognition, disk, rendering and network. The fixture set is small and disclosed.
- The unit suite uses fixtures. The [browser suite](tests/browser.mjs) builds a separate site, blocks external traffic and uses Edge on Windows. On other systems install Chromium with `npx playwright install chromium` first. The [CI configuration](.github/workflows/check.yml) covers the unit suite, build and browser checks. A clean build without a project contact also supports `node tests/release.browser.mjs` to verify offline recovery and trip questions in both languages on a 320 × 568 screen.
- The optional [Mandarin acoustic test](tests/local-voice.browser.mjs) exercises the local browser model. Run `npm run test:voice` to test it separately. On Windows it needs a Mandarin system voice. Alternatively use `node tests/local-voice.browser.mjs --wav place.wav transfer.wav` with synthetic Mandarin recordings of “去墨大” and “在哪换乘”. It checks that the speech model stays off the initial page and can be reused after a network cutoff.
- [Hybrid evaluation](tests/evaluate-hybrid.mjs) checks local travel requests, boarding constraints, privacy refusals and simulated structured replies. It reports warm text latency. No API key or microphone is used.
- Run `npm audit` separately when registry access is available. [2.1 measurements](docs/V21_AGENT.md) explain the test setup, privacy boundaries and limitations.

## Coverage and limits

The [Transitous usage policy](https://transitous.org/api/) allows light prototype testing and sets open-source, contact, attribution and load requirements. The shared endpoint is non-commercial. Transport Victoria data is available [through Transitous](https://transitous.org/sources/). Exact coverage, directions and live predictions depend on the source. The app targets Melbourne, with a geographic search boundary and may miss some addresses. Use a pin to select an unlisted entrance. Routes still require a reachable nearby road or path and an available service.

Automatic public transport updates are available while the current followed trip is visible, with a configured feed and a matched service. A manual same-stop query sends the boarding stop ID. Switching requests the selected service ID once. The map can request tiles for the viewed area. Submitted addresses, confirmed endpoints and manual service refreshes use separate requests. See [privacy and retention](docs/V2_DESIGN.md#data-boundaries). The app supports route previews, in-app notices and offline access to saved itineraries after the app shell has been cached. Old predictions are marked for verification. It has no continuous background tracking, lock-screen push, live driving traffic or turn-by-turn guidance.

[MIT](LICENSE) covers Tripkeep's own code. The [Mandarin model](public/voice/NOTICE.txt), font, map and data have [separate terms](THIRD_PARTY.md).


[Earlier setup guide in Chinese](docs/START.md) · [Version 2.3 setup and station evidence](docs/V23.md) · [Agent design](docs/V21_AGENT.md) · [Version 2.2 research](docs/V22.md) · [Technical decisions](docs/V2_DESIGN.md)

<p align="center"><img src="public/green-cat.svg" width="60" alt="Tripkeep’s apple cat"></p>

# Tripkeep 3.3 · Reopen the route you actually saw

**A Melbourne journey planner that remembers your route before you start navigation.** Preview several trips, close the tab, then pick up where you left off. If you chose a specific train or tram, Tripkeep keeps its stops, times and transfer together. The cat can answer questions about that trip or help check another service at your stop.

[Quick start](#quick-start) · [Place suggestions](docs/V33.md) · [English voice and typing](docs/V32.md) · [Place pages and Tram 58](docs/V31.md) · [Map search](docs/V30.md) · [Voice measurements](#mixed-language-voice-check) · [How it works](#how-it-works) · [Tests](#verify-it-yourself) · [Data and licences](THIRD_PARTY.md)

Ask **“What’s the best beach?”** and follow up with **“A quieter one”**. The cat [shows one place and why it fits](docs/V33.md). Your trip stays unchanged until you choose a place.

Type **i wanna go to flinderstreeeet** into the cat. [Choose the station or look for a street address](docs/v32/typo.png). For English voice input, tap the green waveform, allow the microphone and wait for **Listening**. No API key is needed.

Tap a shop on the map or search for a beach, a café or a petrol station. Choose both places and the route opens automatically. Switch modes without re-entering either place.

| Ask about dishes | Check beach weather | Follow Tram 58 |
| --- | --- | --- |
| ![Supernormal menu, booking link and cat recommendations](docs/v31/restaurant.png) | ![St Kilda Beach with the weather and daylight times](docs/v31/beach.png) | ![Tram 58 alert with original and predicted stop times](docs/v31/tram58.png) |

The [58,088 local places](THIRD_PARTY.md#shops-attractions-and-beaches) are a December 2026 snapshot of Melbourne and surrounding areas. Service times in the screenshots belong to the captured searches. Always check the current trip.

## Quick start

Use Node.js 24 or later. For live routing in a fresh checkout, copy [.env.example](.env.example) to `.env.local` and set `VITE_PROJECT_CONTACT` to your project's public HTTPS contact page before building. See the [Transitous usage policy](https://transitous.org/api/). Without a project contact the demo remains available. On Windows, double-click [Start-Tripkeep.cmd](Start-Tripkeep.cmd). It checks the installed packages and builds the app if needed. To run it from a terminal, open the project folder and enter

```sh
npm ci
npm run build
npm run preview
```

Open the [planner](http://127.0.0.1:4188/?view=plan&lang=en) or the [map](http://127.0.0.1:4188/?view=map). If the Windows launcher reopened the app on port 4191, use [this planner link](http://127.0.0.1:4191/?view=plan&lang=en). **English (Australia)** is the default. Choose **Main menu → Settings & privacy → Language** for Simplified Chinese. This preference survives a reload in the same browser. You can also open a single view in [English](http://127.0.0.1:4188/?lang=en) or [Chinese](http://127.0.0.1:4188/?lang=zh).

Browser history and saved places belong to one browser profile, host and port. The Windows launcher reuses a matching preview. On installations that already use port 4191, the optional local marker `.tripkeep-4191.local` keeps that address after restarts. The demo has separate storage.

### Plan a real trip

1. Open the [map](http://127.0.0.1:4188/?view=map&lang=en). Zoom in and click a shop or attraction, then choose **Set start** or **Set destination**. Or open **Where to?** and search in **Start** or **Destination**. You can also grant location access for your starting point.
2. Choose a suggestion for each place. If you typed two new street addresses, **Find both places** looks them up so you can confirm the right matches. For an unlisted entrance, choose a blank point on the map and move the pin.
3. The second selection opens directions in the current mode. Tap **Transit**, **Drive** or **Walk** to change modes. Typing, restoring a trip and opening a prefilled example leave the route unchanged until you make a choice. **Recent trips** saves a preview before navigation. **Resume trip** reopens the original stops, even after you move.
4. Tap the cat and ask “How do I get from 328 Swanston Street to 180 St Kilda Road?” Check Melbourne VIC 3000 and Southbank VIC 3006 before requesting a route. On a selected transit trip, ask “How long does it take?”, “Where do I get off?” or “How many stops?” The app separates the planned stop count from progress it cannot verify.

[Planner](docs/v25/new-planner.png) · [Address matches](docs/v25/new-found2.png) · [Transit results](docs/v25/suburban-routes.png) · [Boarding details](docs/v25/suburban-boarding.png) · [Walking](docs/v25/pin-walk.png) · [Driving](docs/v25/pin-drive.png) · [Desktop](docs/v25/new-desktop.png)

Transitous supplies route options, timetables and stops. The separate Transport Victoria connection can add updates for a matched service. Address search, route planning and saved trips work without that token. The cat reads that itinerary locally in the selected app language. Optional cloud help can interpret a masked request. It cannot invent services or change the trip. A scheduled gap of an hour or more appears as time **between services**, including the transfer walk. This keeps very long overnight connections visible even if they arrive first.

### Explore a place

Click a named shop or attraction on the map. In search, use the information button beside a result to inspect the place without changing the route. The star saves it. **Set start** and **Set destination** use that exact pin.

- [Muji Emporium](docs/v31/shop.png) shows the floor, phone number and branch page. A chain-wide directory is labelled **Store finder** when no branch link is available.
- [Supernormal](docs/v31/restaurant.png) offers **What to order**, the menu and reservations. Type a question in English or Chinese. The source link shows where each recommendation came from.
- [Melbourne Zoo](docs/v31/zoo.png) links to the operator for tickets. [St Kilda Beach](docs/v31/beach.png) shows local weather, sunrise and sunset on request. The beach’s booking link is specifically for penguin viewing.

Only a subset of the directory has complete contact and menu information. [Coverage, cache limits and a live Tram 58 example](docs/V31.md) explain what is available.

### Try the map

- Type `beach` for ten coastal destinations and choose **Show on map**. Try `beach near me` to prioritise the closest ones. The heading shows the reference point used for distance.
- Try `petrol`, `EV charging`, `coffee Carlton`, `Coles`, `7/11` or `加油站`. A branch shows its suburb or street address when available. Zoom in for smaller shops.
- Choose the two places in either order. The second selection starts one route request. Editing the text leaves the route unchanged until you confirm a place.

Set **Start** to **University of Melbourne**. Type `dogland` in **Destination**. Pick **Docklands · VIC 3008** or press ↓ then Enter. The 2.6 km estimate is a straight line to the suburb centre. For a specific address, choose the online search or set a pin. Once transit results appear, switch to **Drive**, **Walk** and back to **Transit**. The original list is available again without another transit request while it remains in this comparison.

The list shows up to ten category matches. For names it shows four to six suggestions. Exact public names and postcodes take priority over partial public matches. Nearby results come first within similar groups. Distances use the other endpoint when you have selected one. Otherwise they use an existing location fix or the map centre. The heading names the reference. Typing searches the local catalogue without prompting for location access or sending the fragment to a geocoder. Map tiles can still load for the visible area.

On desktop, hover over another transit option or use Tab to preview it on the map. Click to choose the trip. Hover over the cat to see [one wink](docs/v26/wink.png). Reduced motion keeps the cat still.

[Phone suggestions](docs/v26/search.png) · [Transit](docs/v26/transit.png) · [Drive](docs/v26/drive.png) · [Walk](docs/v26/walk.png)

The interaction design draws on Google’s [Maps search help](https://support.google.com/maps/answer/3092445?hl=en), [directions guide](https://support.google.com/maps/answer/144339?hl=en) and [autocomplete distance reference](https://developers.google.com/maps/documentation/places/web-service/place-autocomplete). Tripkeep uses its own interface, a local search catalogue and Transitous routes. No Google API key is required.

### What the live checks covered

On 25 December 2026 the [Tram 58 field check](docs/V31.md#tram-58) matched real Transport Victoria predictions to the selected service. The in-app alert showed the changed departure once.

On 24 December 2026, a clean Edge profile in the Melbourne time zone ran these checks against the local build. Addresses, route options and timetables came from live requests. Times vary with the network, the device and the timetable.

| Check | Observed result |
| --- | --- |
| University of Melbourne → Docklands in 2.6 | `dogland` suggested Docklands, VIC 3008. It measured 2.6 km in a straight line. Driving returned 3.88 km and 5 min without traffic. Walking returned 3.26 km and 45 min. Transit → Drive → Walk → Transit used three requests with identical endpoints. The original transit list reopened on the last tap. |
| [An English request for two addresses](docs/v25/new-agent.png) | The cat drafted 328 Swanston Street → 180 St Kilda Road in 66 ms. Address lookup waited for confirmation. The chosen Melbourne and Southbank matches returned four transit routes. On Tram 16, the cat identified Stop 14 in 26 ms. |
| Queen Victoria Market → Chadstone Shopping Centre | The search returned four options. For Tram 59 → Tram 75 → Bus 903, the answer listed both changes and their boarding stops. Reopening the selected trip sent no new route request. |
| Two inner-city pins | The walking preview showed 1.73 km and 25 min. Driving showed 2.31 km and 3 min, excluding traffic. The saved driving route reopened without recalculation. |
| [Mixed-language text sent through the optional Qwen integration](docs/v25/qwen-reply.png) | The client sent “从 P0 坐 tram 去P1” for interpretation. The app replied “Southern Cross → University of Melbourne” in 2.47 s. The address search remained idle. |

Response times above measure single typed requests from browser input to a visible answer. They exclude speech and route retrieval. These earlier 24 December checks ran without the optional Victoria token.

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

Both AI switches start off and reset on reload. The default voice path uses on-device recognition. When a compatible browser speech pack is missing, tapping the waveform loads the bundled English (41 MB) or Mandarin (44 MB) model on demand. The English fallback uses a US English model. You still need to allow the microphone. You can also type. The app does not automatically upload audio.

Keys submitted through the [local setup page](server/connect.html) stay in the server process by default. To restore Victoria updates after restarting on Windows, tick **Remember on this Windows account** before verifying. Only **Saved with Windows protection** confirms that the encrypted copy could be read back. If the service says **Session only**, tick Remember and choose **Verify again** in the updated setup page. An older server with a key only in memory needs the original token entered once in the new service. **Disconnect** removes that saved copy. AI keys remain session-only. The form clears the input on submission. A successful text verification checks a synthetic trip, while speech access is checked on the first voice request. Usage charges may apply. The speech option is specific to **Qianwen AI (Beijing)**. The separate Alibaba Cloud Model Studio, BigModel and Z.ai options provide text fallback only. Use the key’s issuing platform and region. Never commit a key or put it in a variable beginning with `VITE_`.

With a project contact configured, [Tram 58](http://127.0.0.1:4188/?view=tram58&lang=en) preselects Flagstaff Station and Melbourne Zoo. Tap **Transit**, pick a 58 towards West Coburg and tap the bell. No personal location is needed. Without the Victoria connection you can use **Refresh** for a manual check. If a future service has no reliable prediction yet, the app keeps the scheduled time.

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
| Search while typing | [One worker](src/placeSearch.worker.ts) uses [MiniSearch](src/placeCatalogue.ts) for stops, [local businesses and attractions](src/venueIndex.ts). [Turf](src/searchOrigin.ts) measures straight-line distances. [Browser tests](tests/mapSearch.browser.mjs) verify keyboard control, category results, endpoint reuse and request counts. |
| Pick places on the map | [MapLibre](src/mapVenues.ts) loads local points for the visible area. Clicking a rendered symbol opens [the place panel](src/VenueDialog.tsx). Blank space still supports a precise manual pin. |
| Follow one service | [Transport Victoria](server/victoria.ts) matches the selected trip and stops. A [Tram 58 replay](tests/tram58.browser.mjs) checks delays, corrections and stale updates. [Windows storage](server/victoriaStore.ts) is optional. |
| Ask for directions in English | [Request handling](src/routeRequest.ts) drafts reviewable fields. [Trip answers](src/tripAnswers.ts) use the selected schedule and verified updates. [Tests](tests/livePlanner.test.ts) cover ordinary English questions, bilingual commands and long transfers. |
| Check the tram in front of you | [Stop checks](src/waiting.ts) require the original stop, mode and a later alighting stop. The [ride guide](src/RideBubble.tsx) distinguishes stop numbers, the headsign and the rider’s alighting stop. The [panel](src/WaitingPanel.tsx) rechecks the selected service before switching. [Browser fixtures](tests/next.browser.mjs) cover a newly skipped stop and backing out. |
| Understand a mixed-language request | [Local-first interpreter](src/hybrid.ts) replaces recognised places with temporary IDs. An optional [loopback bridge](server/gateway.ts) accepts one narrow [intent schema](src/cloudContract.ts). No model can supply a route or departure time. |
| Recover the list before choosing a service | [Validated snapshots](src/lookup.ts) keep up to five unselected searches and one set of alternatives linked to a selected trip. [Recovery tests](tests/recovery.browser.mjs) use a six-minute clock jump, offline reload and deletion. |
| Choose a tool locally | [Goal-oriented planning](src/agent.ts) uses goap-solver to pick the next allowed action. [The confirmation control](src/AgentCard.tsx) grants exactly one request for the shown endpoints and preference. [Agent cases](tests/agent.test.ts) cover negative commands, unavailable evidence, exact aliases, service identity and per-trip walking pace. |
| Restore the original service offline | [Identity](src/identity.ts) and [IndexedDB transactions](src/store.ts) preserve the service, stops, schedule, geometry and opening order. [Cross-tab tests](tests/routing.browser.mjs) exercise out-of-order updates. |
| Avoid confident wrong answers | [Trip questions](src/tripQuestion.ts) select the relevant ride. [Answers](src/tripAnswers.ts) distinguish the plan, fresh observations, unknowns and what-if questions. [Tests](tests/tripAnswers.test.ts) cover wrong services, dates, transfer direction and cancellations. |
| Handle a voice typo without guessing a campus | [Local recognition](src/speech.ts) uses the browser’s installed English or Mandarin speech pack. Both languages can load a bundled Vosk model on demand. [Place matching](src/placeNames.ts) uses pinyin-pro and Damerau–Levenshtein. The rider confirms a result before a routing request. |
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
- Run `npm run test:voice:en` with Microsoft Zira and David on Windows to check [24 English voice requests](tests/english-voice.browser.mjs). The test uses synthetic audio and switches the browser offline for the second voice. [Release notes and measurements](docs/V32.md) describe how to read the results.
- The optional [Mandarin acoustic test](tests/local-voice.browser.mjs) exercises the local browser model. Run `npm run test:voice` to test it separately. On Windows it needs a Mandarin system voice. Alternatively use `node tests/local-voice.browser.mjs --wav place.wav transfer.wav` with synthetic Mandarin recordings of “去墨大” and “在哪换乘”. It checks that the speech model stays off the initial page and can be reused after a network cutoff.
- [Hybrid evaluation](tests/evaluate-hybrid.mjs) checks local travel requests, boarding constraints, privacy refusals and simulated structured replies. It reports warm text latency. No API key or microphone is used.
- Run `npm audit` separately when registry access is available. [2.1 measurements](docs/V21_AGENT.md) explain the test setup, privacy boundaries and limitations.

## Coverage and limits

The [Transitous usage policy](https://transitous.org/api/) allows light prototype testing and sets open-source, contact, attribution and load requirements. The shared endpoint is non-commercial. Transport Victoria data is available [through Transitous](https://transitous.org/sources/). Exact coverage, directions and live predictions depend on the source. The app targets Melbourne, with a geographic search boundary and may miss some addresses. Use a pin to select an unlisted entrance. Routes still require a reachable nearby road or path and an available service.

Automatic public transport updates are available while the current followed trip is visible, with a configured feed and a matched service. A manual same-stop query sends the boarding stop ID. Switching requests the selected service ID once. The map can request tiles for the viewed area. Submitted addresses, confirmed endpoints and manual service refreshes use separate requests. See [privacy and retention](docs/V2_DESIGN.md#data-boundaries). The app supports route previews, in-app notices and offline access to saved itineraries after the app shell has been cached. Old predictions are marked for verification. It has no continuous background tracking, lock-screen push, live driving traffic or turn-by-turn guidance.

[MIT](LICENSE) covers Tripkeep's own code. The [English and Mandarin models](public/voice/NOTICE.txt), font, map and data have [separate terms](THIRD_PARTY.md).


[Earlier setup guide in Chinese](docs/START.md) · [Version 2.3 setup and station evidence](docs/V23.md) · [Agent design](docs/V21_AGENT.md) · [Version 2.2 research](docs/V22.md) · [Technical decisions](docs/V2_DESIGN.md)

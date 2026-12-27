# Using Tripkeep

[Project overview](../README.md) · [Technical design](ARCHITECTURE.md) · [Tram 58 timing experiment](RELIABILITY.md) · [中文](START.md)

## Quick start

Follow the [local installation steps](../README.md#quick-start) and keep the preview running. Links to `127.0.0.1` on this page assume port `4188`. Use the port printed by your local preview if it differs. A different browser profile, protocol, host or port has a separate trip history.

### Explore the built-in demo

Open the [sample search](http://127.0.0.1:4188/?demo=1&view=sample&lang=en). Reload the page before selecting a route. Choose **Last search**, then the Mernda train connecting to Tram 3. After **Saved** appears, reload again. **Trip restored** identifies the same departure.

| At the station | Try this | Check the result |
| --- | --- | --- |
| Southern Cross | Open the restored trip. | Mernda line at 08:30, Platform 9. |
| Melbourne Central | Tap **Ask** and type `Where do I change?` and press Enter. | The answer includes the 220 m walk to Swanston Street, Stop 8. |
| Waiting for a tram | Open the [separate waiting example](http://127.0.0.1:4188/?demo=1&view=wait&lang=en). Keep the tab visible for about nine seconds. Tap **Other services** when prompted. | [Tram 72](v33/alternative.png) takes four stops. Choose **Switch to Tram 72** or stay with the original trip. |

The two examples have separate storage and simulated clocks. Exit the demo to use the live planner. Opening a demo preserves the regular trip history.

### Recover an earlier search

Tripkeep records up to five successful, unopened or unselected searches. Open **Recent trips** to see their search times. A repeated transit search can leave a second row labelled **Earlier** if the departures changed. A change in the order or forecasts alone does not produce another row. A single earlier option already saved as a service needs no extra row. Ask for a direct option offline and the assistant can check both sets for the same endpoints.

Choosing a service moves it into trip history. One group of alternatives can remain attached to a chosen service. **Dismiss last search** hides the map shortcut. It does not erase the list. If a followed trip is still in progress, **Resume followed trip** takes you back without requesting a location.

Daily cleanup waits until the next Melbourne day and at least two hours after the last known arrival. Use **Keep** to retain a chosen trip longer. Deleting site data or losing access to browser storage can remove saved journeys. A partially unreadable collection displays the number of unavailable trips and leaves the other trips accessible.

### Plan a real trip

1. Check the [Transitous usage policy](https://transitous.org/api/). This project uses a shared service for low-volume, open-source use.
2. Copy [`.env.example`](../.env.example) to `.env.local`. Set `VITE_PROJECT_CONTACT` to a public HTTPS page where the maintainer can be reached. This value becomes visible to the browser.
3. Rebuild with `npm run build` and restart `npm run preview`.
4. Open the [planner](http://127.0.0.1:4188/?view=plan&lang=en). Pick two Melbourne addresses, saved places or map pins. With both endpoints confirmed, the planner requests directions. Switch between **Transit**, **Drive** and **Walk** to reuse them.

### Try the map

Type `Docklands` and check the suburb and distance before choosing a result. Distances in suggestions are straight-line estimates. Choose a precise entrance on the map if an address is incomplete. A [search test](../tests/mapSearch.browser.mjs) covers keyboard selection, mode changes and endpoint reuse.

### Explore a place

Try `What’s the best beach?` followed by `A quieter one`. The [place suggestions](V33.md) stay separate from your destination until you choose one. Details can include a venue website, menu, ticket link or weather. Coverage varies. [Catalogue counts and data freshness](V31.md#coverage-on-25-december-2026) describe the limits.

## Optional online services

Exit the demo and open **Settings & privacy → Connect live services** in the regular app. After connecting, return to **Settings & privacy** on the same host and port to enable either AI option. The demo hides these switches. Never put credentials in client variables, source code or screenshots. AI calls may incur charges. The two AI permissions start off and reset on reload.

| Task | Setup | Data sent |
| --- | --- | --- |
| Check one service | [Enable live routing](#plan-a-real-trip) and rebuild first. [Connect Victoria](V30.md#connect-transport-victoria). Open the [Tram 58 example](http://127.0.0.1:4188/?view=tram58&lang=en), tap **Transit**, choose **58 towards West Coburg** and tap the bell. | The local service requests a transport feed. Manual refreshes and service changes can send a trip ID to Transitous. Checking alternatives can send a stop ID. |
| Speak Mandarin and English together | Select [Qianwen AI Beijing](http://127.0.0.1:4188/api/tripkeep/connect#qianwen) with a [matching key](https://platform.qianwenai.com/home/api-keys). Enable **Bilingual voice input**. | Each recording can send up to 12 seconds of audio and a fixed public vocabulary to Beijing. Speech can contain personal details. |
| Clarify an unfamiliar phrase | Connect Qwen or GLM using its issuing platform and region. Enable **Use AI for unclear requests**. | Recognised places become temporary labels such as P0 and P1. The remaining words can still contain personal information. |

Local speech uses a compatible installed browser voice pack or a bundled Vosk model loaded on demand. The English model is about 41 MB and uses US English. The Mandarin model is about 44 MB. Allow microphone access when you choose voice input.

**Connection lifetime.** The local server keeps entered keys in memory by default. AI keys last for the server session. On Windows, the Victoria option **Saved with Windows protection** confirms a protected copy could be read back. **Disconnect** removes the saved copy. A configured environment variable takes precedence.

**Troubleshooting.** If only the timetable appears, check the selected service and stop, the connection status and whether the page is visible. A working token does not guarantee a prediction. When the app reports a local rejection, check the platform and key type. If it reports a provider error, use its status and error code. Voice permission and model access are independent of text verification.

## Mixed-language voice check

On 24 December 2026 one synthetic voice read six short bilingual requests twice through the live Beijing speech service. All 12 results preserved the expected places and direction. Median time from the end of speech to the first result frame was 1.58 seconds. None of those requests needed a separate text-model call.

[Per-request measurements](v24/voice-data.json) · [Offline HTML report](v24/voice-check.html) · [English speech experiment](V32.md#english-voice-check-on-25-december-2026)

### What the live checks covered

The [historical Tram 58 observation](V31.md#tram-58) recorded provider forecasts and one alert. The test did not observe the physical vehicle. The [controlled timing experiment](RELIABILITY.md) isolates the app’s refresh decision from the traffic service.

## How it works

The [architecture guide](ARCHITECTURE.md) traces a confirmed search through storage, realtime updates, transfer checks and the assistant. The [data credits](../THIRD_PARTY.md) identify external services and model licences.

## Verify it yourself

Use Node.js 24 or later. Run the commands below in the repository root after [local setup](../README.md#quick-start). On non-Windows systems first install the Playwright browser with `npx playwright install chromium`. For the last command use a clean build with `VITE_PROJECT_CONTACT` unset.

```sh
npm test
npm run eval:agent
npm run eval:hybrid
npm run test:browser
node tests/release.browser.mjs
```

- The [browser suite](../tests/browser.mjs) builds its own site and intercepts traffic. It uses Edge on Windows and Chromium elsewhere.
- The [assistant evaluation](../tests/evaluate-agent.mjs) times in-memory planning. The [hybrid evaluation](../tests/evaluate-hybrid.mjs) tests fixed local and model-response cases. Both exclude production network latency.
- The [release check](../tests/release.browser.mjs) covers English and Chinese at 320 × 568. The [CI workflow](../.github/workflows/check.yml) runs these checks on pushes and pull requests.
- For a full browser exit or a two-build comparison, use the [standalone replays](../README.md#verify-it-yourself). The comparison needs both historical commits in a full clone.

## Coverage and limits

A first visit requires the app files. A cached app can reopen saved routes with a schematic map. New place lookups beyond local data, route requests, weather and transport updates require a network connection. Map tiles can reveal the visible area to tile providers. Saved journeys include precise endpoints. Travelling with a saved route does not automatically grant location or pace permission.

## Explore recent releases

[Map search](V30.md) · [Venue details and a live tram observation](V31.md) · [English dictation](V32.md) · [Conversational recommendations](V33.md)

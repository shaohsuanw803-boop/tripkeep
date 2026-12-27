# How Tripkeep keeps the original trip

[Run the demo](../README.md#quick-start) · [User guide](GUIDE.md) · [Timing experiment](RELIABILITY.md)

A rider can close the app while comparing services. When the app opens again, the rider may already be on the train. Searching from the new position would answer a different question.

## From a preview to a recommendation

```mermaid
flowchart TD
  A["Confirmed endpoints"] --> B["Transitous route options"]
  B --> C["Saved search · IndexedDB"]
  C --> D["Chosen service and timetable"]
  D --> E["Follow one service"]
  E --> F["Victoria updates via local Node service"]
  D --> G["Check identity and freshness"]
  F --> G
  H["Manual trip check via Transitous"] --> G
  G --> I["Evaluate transfers and rank"]
  I --> J["Route list"]
  I --> K["Trip answers"]
```

**Preview.** [Transit search](../src/transitSearch.ts) reserves a history position before sending a request. The result set, lookup ID, direct-only flag and timestamps move together. An aborted query cannot replace the active screen. A [newer successful save](../src/lookupOrder.ts) or a clear invalidates older reservations. A second tab that starts a search and closes cannot block the first tab from saving. [Tests](../tests/transitSearch.test.ts) cover cancellation while fetching and saving.

**Choose.** [Trip storage](../src/store.ts) uses one IndexedDB transaction to match a service and save a selection. The timetable and stops remain available even when the network is down. A [compact index](../src/lookup.ts) lists recent searches without reading every unselected route’s geometry. Chosen trips load in full. Switching to Drive or Walk preserves the current transit comparison in memory.

**Reopen.** [Startup](../src/startup.ts) resolves an explicit link, a returning draft, the latest search or a chosen service. A service worker [caches the application files](../vite.config.ts). The passenger’s own database supplies the itinerary. A missing street map falls back to a route sketch. [The offline replay](../scripts/replay-offline.mjs) closes the browser and stops the preview server before reopening the same profile.

**Update.** The [identity check](../src/identity.ts) compares the service, stops and scheduled times before sharing evidence. The [Victoria feed reader](../server/victoria.ts) checks the service date and stop sequence. [Candidate reconciliation](../src/candidates.ts) considers when the last check completed, even if it returned no prediction. The [connection check](../src/risk.ts) and [ranking](../src/ranking.ts) drive both the route list and assistant decisions.

[Cross-tab and recovery tests](../tests/continuity.test.ts) cover incomplete searches, overlapping sets of departures, damaged records and alternative services. When a passenger asks for a recommendation, the assistant can inspect one earlier set for the same endpoints. Reopening a search still returns that search’s own departures.

## Four failures worth testing

| Situation | Required behaviour | Executable check |
| --- | --- | --- |
| The first tram arrives at 11:07. The next left at 11:00. | Neither the departure at 11:00 nor the late arrival at 11:07 can repair the missed connection. Keep the old plan available for reference. | [Time boundaries](../tests/risk.test.ts) |
| A second tab checked the schedule after an older estimate. | Show the same scheduled arrival before selection, in the assistant and after selection. A newer valid forecast can still win. | [Observed times and storage](../tests/store.test.ts) |
| The rider opens an alternative service. | The original follow choice stays saved. Its checks pause while the alternative is open. Return to resume eligible checks. | [Service switch](../tests/next.browser.mjs) |
| One stored journey is unreadable. | Omit that entry from use, report the count and keep the other journeys readable. Loading the library preserves the damaged record. | [Record validation](../src/records.ts) and [corruption tests](../tests/store.test.ts) |

## What the assistant can change

The [local agent](../src/agent.ts) picks the next permitted action from a small set of tools. It can read a saved query, inspect a preference, evaluate existing routes or ask for confirmation. It rechecks the facts after each action and stops after at most eight steps. [A recommendation](../src/placeAgent.ts) stays separate from a routing request.

Speech recognition and text interpretation have separate permissions. The [optional interpreter](../src/hybrid.ts) sends a reduced text request. Its [response contract](../src/cloudContract.ts) accepts a narrow set of intents. The model cannot supply a departure time, invent a route or switch a service. [Trip answers](../src/tripAnswers.ts) use the itinerary and known changes. See [the privacy and setup guide](GUIDE.md#optional-online-services).

## Data and lifetime

| Data | Owner | Boundary |
| --- | --- | --- |
| Search lists and chosen trips | [IndexedDB](../src/store.ts) | Up to five recent searches. One alternatives group can stay attached to a chosen trip. Unpinned entries follow the [retention policy](../src/retention.ts). |
| Service estimates | [Trip observations](../src/observations.ts) | A dated warning can outlive a fresh prediction. The UI labels uncertainty. [Cross-tab changes](../src/useLibrary.ts) signal a reread without broadcasting coordinates. |
| Public places | [Search worker](../src/placeSearch.worker.ts) | MiniSearch indexes public data off the UI thread. [Detail and photo caches](V31.md#data-use-and-offline-behaviour) have separate limits. |
| Weather | [In-tab cache](../src/placeWeather.ts) | Reuse a forecast for up to 15 minutes. A dated fallback must be under an hour old. No continuous GPS tracking. |
| Walking pace | [Per-trip session](../src/Pace.tsx) | Fresh permission gates measurement and reuse. The local average is separate from trip storage. |
| Privileged connections | [Local Node gateway](../server/gateway.ts) | AI keys are session-only. Windows users can opt into [protected storage for the Victoria token](../server/victoriaStore.ts). |

## Why the app stays local

The first problem was losing a route on one device. A browser database and a cache solve that without a sign-in flow or a central store of commuters’ locations. That decision also sets a limit. Changing devices, browser profiles or origins does not transfer a trip. Background push, cross-device sync and a hosted multi-user service would each require a separate design and consent model.

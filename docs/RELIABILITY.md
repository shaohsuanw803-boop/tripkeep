# Why the next tram update took another minute

In a simulated trip, a rider opened Tram 58, put the phone away, then returned 59 seconds after the first check. The local service could request a new feed one second later. The old client started a fresh minute of waiting.

## Replay log

I alternated the two versions five times each in Edge with a simulated clock. Each run used a fresh browser session, the same mocked Tram 58 feed from Flagstaff to Melbourne Zoo and the real local HTTP service. I built each version once with Vite, Node 24 and the same locked dependencies. The numbers below are elapsed **simulated seconds**.

| Version | Browser checks | Requests to the simulated feed | First successful refresh, median (range) |
| --- | --- | --- | --- |
| Before · `2a0ff4e` | 0, 59, 119 | 0, 119 | 119 s (119–119) |
| After · `e4cb4fa` | 0, 59, 60 | 0, 60 | 60 s (60–60) |

Every run cancelled one unfinished request when I hid the page at 0.1 seconds. At second 59, the local service returned HTTP 503 because the feed was still inside its one-minute window. The next successful response returned HTTP 200 and the page showed live updates. The change removed 59 seconds of waiting in this scenario while keeping the same number of provider requests. This measures when Tripkeep asks for data. It says nothing about network speed or actual tram punctuality.

## What changed

- The [gateway](../server/gateway.ts) returns the remaining wait. The [browser](../src/useRealtime.ts) checks the next eligible connection as well. A tram limit of 130 seconds leaves a bus free to refresh at second 60.
- The [feed reader](../server/victoria.ts) takes the data and its next permitted refresh time from the same cached result. If another request has already picked up a tram cancellation while this one waits on the bus, both readers now see that cancellation.
- The [saved journey](../src/store.ts) keeps its original timetable. A fresh estimate can change independently.

## Repeat the checks

Start from a full [local clone](../README.md#quick-start). Use Node 24, Git and tar. The browser runs in Edge on Windows. On other systems first run `npx playwright install chromium`. The replay uses simulated input and needs no transport or AI credentials.

```sh
node --experimental-strip-types scripts/replay-58.mjs
```

The [script](../scripts/replay-58.mjs) builds the two pinned revisions under `.tmp` with the same public assets and lockfile. It leaves your working tree and regular browser profile alone. After a warm-up, look for two `SUMMARY` lines with five runs each. A checkout without the historical commits or with different dependency files cannot run this comparison.

For the current branch, run `node --experimental-strip-types --test tests/victoria.test.ts tests/victoriaRefresh.test.ts` and `npm run test:browser`.

The [browser test](../tests/resumeFeed.browser.mjs) checks that no retry occurs at 59,999 ms or while the page is hidden. At 60 seconds it verifies that the 15:57 timetable stays visible alongside the revised 15:59 departure and 16:14 arrival. The [service tests](../tests/victoria.test.ts) cover the 130-second limit and two readers sharing a feed. To inspect the earlier delay, use `git diff 2a0ff4e e4cb4fa -- src/useRealtime.ts`. The old timer always added 60 seconds to the return at second 59.

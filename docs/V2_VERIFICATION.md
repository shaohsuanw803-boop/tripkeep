# Tripkeep 2.0 · Verification notes

Historical baseline. See [version 2.1](V21_AGENT.md) for current recovery, planning and speech behavior.

Tested in a local Windows environment on 22 December 2026. The app was built using Node 24, TypeScript, Vite and Workbox. UI checks used isolated Microsoft Edge profiles. The Chinese labels in the screenshots are the actual application interface.

## Reproduce the checks

| Run | What it checks | Observed result |
|---|---|---|
| `npm ci` then `npm run build` | Locked dependencies, strict type checking, production bundle and PWA | Built. The speech runtime is a large dynamic chunk, about 5.8 MB before transfer compression. It stays out of the initial app cache. |
| `npm test` | 23 unit-test files, including broken responses, data retention, route identity, time changes, privacy, voice cancellation and question interpretation | 265 tests passed, none skipped. |
| `npm run test:browser` | [Playwright suite](../tests/browser.mjs) on port 4389, with an isolated fixture build, editor inputs and network faults | The checks cover [voice and modes](../tests/v2.browser.mjs), [platform changes](../tests/platform.browser.mjs), the demo, [routing races](../tests/routing.browser.mjs), [home search](../tests/home.browser.mjs), [upgrade](../tests/upgrade.browser.mjs) and [private selections](../tests/places.browser.mjs). |
| [`node tests/release.browser.mjs`](../tests/release.browser.mjs) | Clean production build with no project contact, width 320×568, local port 4477 | No route, voice model or speech runtime requests on entry. The compact island measured 280×88 CSS pixels including the cat. The saved service reopened offline. The expanded answer, arrival and warning remained visible. |
| `npm run test:voice` | Optional Windows test, separate production build on port 4458, local Windows Mandarin speech, real Vosk engine | “去墨大” was transcribed as “去莫大” and led to Parkville confirmation. “在哪换乘” became “在那换成” and returned Melbourne Central. The same question worked on a cold page reload after the test server closed and networking was disabled. |
| `npm audit` | Dependency advisory check at packaging time | Zero known vulnerabilities reported on the tested lockfile. This is time-sensitive. |

The voice test uses generated audio routed through the browser audio path, with a real model and no physical microphone. It checks that audio tracks stop, that the model is downloaded once, and that opening the map or the assistant does not download it. These observations do not measure real-world speech accuracy. Browser permissions, mobile keyboards, dialects and street noise still need physical-device testing.

## Upgrade and packaging

The source archive was unpacked into a separate directory without the developer’s local configuration. The release check runs on that build in a fresh browser. It blocks external requests, opens the map and assistant, saves the demo train, disables all networking and reloads. It compares the timeline text and verifies the expanded six-minute delay answer above the original arrival and warning. The GitHub workflow runs the same check on its unconfigured production build.

A separate local upgrade exercise used the archived 1.2 UI with the current build tools on another isolated origin. It saved a Mernda train to tram 3 connection and activated the 1.2 service worker. After serving the 2.0 production build, the test requested a service worker update and reloaded the same page. The original 08:30, 08:34, 08:40 and 08:47 times and stops persisted. The new assistant answered the transfer at Melbourne Central. The saved trip reopened again offline. That one-off test used a simulated trip and no real browser history.

## Live and simulated data

One final, consecutive live run in the application used the two public landmark buttons **Southern Cross Station → The University of Melbourne**. No personal address or GPS fix was used. Each of the three explicit mode queries returned HTTP 200. The transit service was tram 96. Opening the service, expanding the stops, reloading and expanding again produced identical stop text without a second planning request. The walking response showed 42 minutes and 3 km. The driving response showed 5 minutes and 2.98 km, with a start offset of approximately 96 m. Times, matches and route options are provider observations for that run. They are not a timetable or a road traffic forecast.

The offline demo uses a different station entrance and fixed transit schedule. Its driving offset can therefore differ. The normal, delayed, cancelled and skipped-stop states in the demo are controlled fixtures. In the platform test the planned platform stays at 2 while the current report changes to 4 then 6. Reopening preserves 6. A later response without a platform requires verification instead of claiming 6 is still current.

The production screenshot pass covered 33 views across 320×568, 320×640, 390×844 and 1440×900 CSS pixels. Only public basemap requests were allowed for that pass. The app reported no page errors or horizontal overflow in the monitored containers. The blind spots include physical iOS and Android devices, real microphones and exhaustive citywide route coverage.

| Clearer route timing | Small-screen time breakdown | Return to the saved service |
|---|---|---|
| ![08:21 departure, 08:32 boarding, 08:55 arrival](v2/results.png) | ![The math is visible above arrival, warning and platform](v2/tiny-details.png) | ![Restored saved train and answer to the transfer question](v2/reopened.png) |

## Design reviews

The reviews below are independent AI role critiques of a student prototype. They do not represent interviews, adoption metrics or a human usability study. Each reviewer used five equally weighted dimensions and reviewed subsequent builds after specific changes. Scores are subjective. The engineering reviewer checked code and offline tests, the rider used fresh browser sessions with mock speech, and the product reviewer assessed captured screens. The final spacing tweak was checked with a browser regression and the product reviewer.

| Reviewer | Sequence, out of ten | Last five dimension scores |
|---|---|---|
| Product | 7.50 → 8.40 → 8.60 → 8.80 → 9.00 → **9.04** | Visual coherence 9.0, discoverability 9.0, simplicity 9.0, task coverage 9.2, clarity of evidence 9.0 |
| Rider | 8.40 → 8.80 → **9.10** | Entry 9.0, readability 9.0, correction 8.8, trip integrity 9.5, recovery from mistakes 9.2 |
| Engineering | 7.80 → 8.86 → **9.26** | Correctness 9.2, privacy 9.3, resilience 9.2, testing 9.4, portfolio value 9.2 |

**What changed after review**

- Replaced the dedicated assistant sheet with a small avatar and one floating input. The trip remains visible. An expanded timing answer leaves room for the arrival and warning even on the smallest checked screen.
- Added a map preview before opening a service. The time at the origin is separate from the first boarding time. Users can see why a 23-minute interval between boarding and destination can belong to a 34-minute trip.
- Preserved both Monash campus choices and corrected the case where a single named campus still showed the CBD. A private saved point stays hidden while editing even after a second tab deletes the favorite.
- Added checks for a named service outside the original trip, a different destination, missing evidence, malformed provider entries and short road geometry pointing backwards.
- Kept first-use permission, denial, cancellation, microphone release, model download and offline reuse as separate test cases.

## Scope of the evidence

A browser preview demonstrates the workflow and mocked controls. It cannot prove that every Melbourne address or prediction is available. The shared API has usage limits. Normal automated suites use local synthetic responses. Manual road and transit observations should only be repeated lightly and in line with [Transitous policy](https://transitous.org/api/).

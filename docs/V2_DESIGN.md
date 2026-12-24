# 设计取舍与技术边界

Tripkeep 支持找回刚看过的候选列表，也支持核对已经选定的车次。关于本机动作规划、速度和评测，请看 [2.1 实测](V21_AGENT.md)。产品把查新路线、保存原班、核对更新和临时探路分开。这样即使当前位置已经变化，也能解释用户当时做的选择。

## 一个例子

演示时钟停在墨尔本 08:21。推荐的 58 路直达，步行出发后 08:32 上车，08:55 到达。若选更早到达的 Mernda 火车转 3 路电车，原班计划在 08:30 上车，08:34 下车，08:40 换电车，08:49 到达。

问「如果火车晚六分钟呢？」时，原定 08:34 下车变成假设 08:40 下车。原行程给出换乘步行 3 分钟，应用为进站另留 1 分钟。08:43 走完，08:44 才准备好，比 08:40 的电车晚 4 分钟。这个结果只在问答中显示，下一次刷新不会把它当成真实延误。进站的 1 分钟是项目的提示规则，无法保证现场通行时间。

| 决定 | 采用的现成能力 | 项目自己负责的部分 |
|---|---|---|
| 地图与地理计算 | [MapLibre GL JS](https://maplibre.org/maplibre-gl-js/docs/)、[math.gl](https://visgl.github.io/math.gl/docs/modules/web-mercator/api-reference/web-mercator-viewport)、[Turf](https://turfjs.org/docs/api/distance)、Mapbox polyline | [地图](../src/MapView.tsx)把路线、站点和候选投到同一视图。结果面板占据的区域不参与取景。道路吸附偏移以虚线解释。 |
| 路线与站点 | [Transitous](https://transitous.org/api/) 的 MOTIS 接口 | [接口适配](../src/api.ts)校验服务编号、上下车顺序和时刻。损坏的一个结果不拖垮整批。公交、步行和驾车[分开请求](../src/road.ts)。 |
| 语音识别 | [浏览器本机识别](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition/processLocally) 或 [Vosk](https://alphacephei.com/vosk/models) | [选择支持本机处理的引擎](../src/speech.ts)。[管理录音](../src/capture.ts)的开始、拒绝、超时、中止和释放。WebAssembly 模块与模型按需加载。 |
| 地名纠错 | [pinyin-pro](https://github.com/zh-lx/pinyin-pro) 和 [Damerau–Levenshtein](https://github.com/tad-lispy/node-damerau-levenshtein) | [比较收藏与公共地点](../src/placeNames.ts)，保留明确别名、街道编号、校区和排除语义。歧义只给选择，近期记录仅用于相近程度相同的收藏。 |
| 原行程问答 | Intl.Segmenter、[nzh](https://github.com/cnwhy/nzh)、number-to-words | [解析问题](../src/tripQuestion.ts)，从[当前行程](../src/tripAnswers.ts)取证，问答与行程页复用[同一次乘车判断](../src/risk.ts)。不调用联网大模型。 |
| 本机决策 | [goap-solver](https://github.com/13luck/goap-solver) 和 [Valibot](https://valibot.dev/guides/objects/) | [小途](../src/agent.ts)根据当前目标和可用数据逐步选工具。每次只执行一步，读取结果再决策。联网确认和最终选车留给乘客。 |
| 本机恢复 | React、TypeScript、IndexedDB、idb、Workbox | [保存](../src/store.ts)和[清理](../src/retention.ts)只作用于本机。Service Worker 保留应用外壳，找不到街道瓦片时显示路线示意图。 |

## 保存与核对

1. 查询成功且结果非空时，把起终点、方式、路线和本次所用偏好存进本机。最多保留五组未选查询，同方式、同起终点和相同关联行程的重复查询会合并。选定班次后，在同一事务里移除列表记录并保存原班。最近一批含多个选项的结果和选择绑定，供小猫再次查找，历史只显示已选班次。
2. 另一页打开同一趟时利用[服务身份](../src/identity.ts)避免重复。再次看同一趟只影响最近查看的顺序。用户选择保留的行程不参与自动清理。
3. 核对车况时只请求原服务。预测超过 90 秒或刷新失败时不再当作当前车况。[站台更新](../src/platform.ts)分别保留原站台和最近一次报告。缺值会要求核实。取消或跳停优先于上车建议。
4. 独立步行和驾车查询可恢复。临时探路绑定原公交班次，保留在最近行程内，不抢占重开入口。测速授权绑定当次行程。若用户打断一次请求，过时的响应不得替换后来选择的路线。
5. 行程问题可用中文或部分英文表达。不存在的车次、其他日期、不明地点或未知乘车进度不会借用另一趟的站台或到达时间。语言理解有明确范围，仍会有没覆盖到的表达。

## Data boundaries

| Action | Local state | Network effect |
|---|---|---|
| Open the map | Current viewport | OpenFreeMap can see tile requests for the area in view, including an explicitly selected map point or a displayed public campus. |
| Speak or type a question | Temporary text and selected leg | No remote transcript or chat request. First use may fetch the app's own speech runtime and Mandarin model. The browser can retain the model locally. |
| Save a nickname | Alias and location in this browser | Looking up a new address is separate. A matched private alias does not by itself move the map to those coordinates. |
| Enable recent choices | Confirmed favorite ID and timestamp, up to 20 for 30 days | No ranking server. Disabling deletes the optional records. Old entries are removed on a later read. |
| Look up an address or plan | Confirmed address or points | A submitted search term or endpoint coordinates go to Transitous. The application omits cookies and sends the site origin as the referrer. See [provider privacy](https://transitous.org/privacy/). |
| Reopen an earlier query | Endpoints, candidate itineraries, transport mode, times and the preference applied to that search. A linked set of alternatives expires with its owner or its retention window. | No new route or GPS request. Loading map tiles is separate. Only an explicit planning confirmation can request a new route from the assistant. |
| Check a service | Dated observations kept separately from the schedule | A manual refresh sends the selected service IDs. A local hypothetical delay sends no request. |
| Measure pace | Location samples are temporary. Only the average can carry over. | The browser requests device permission. Reusing the average needs per-trip approval. Pace is not included in the route request. |
| Return from the demo | Validated editor draft in session storage for one tab, including already selected points | The hand-off excludes unconfirmed speech and private command text. The demo uses a separate IndexedDB database. |

Site data is specific to the browser profile and origin. Private browsing, browser eviction or clearing storage can remove saved plans. The service worker caches the app and on-demand speech resources. It does not archive arbitrary map tiles, API responses or microphone recordings. A saved itinerary still includes precise endpoints, so use public landmarks for screenshots or a portfolio walkthrough.

## Justified limits

- **No universal address guarantee.** The planning boundary spans latitude −38.7 to −37.2 and longitude 144 to 146.2. Search and route availability depend on the provider. A public campus pin may identify the campus rather than a particular building.
- **No broad chatbot.** The speech model transcribes Mandarin. The constrained parser selects supported tasks. Spelling correction works on known public places and the user's saved entries. An arbitrary building name may require an English address.
- **No continuous route following.** Departure risk compares provider times with the planned walk or the pace explicitly approved for this trip. It cannot know where a passenger boarded, guarantee a connection or assess street safety.
- **No silent cloud fallback.** The local engine is loaded only on demand. Microphone access requires browser support, user consent and a secure context such as HTTPS or localhost. If the browser cannot use it, the same tasks remain available by text.
- **No road navigation engine.** The direct request uses a three-hour cap. The preview shows a provider polyline, time, distance and a few streets. It does not provide live traffic or turn guidance. Grey dashed connectors show straight-line offsets to the routed street.

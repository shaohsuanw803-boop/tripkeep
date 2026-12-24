# Tripkeep 资料核验

> 1.2 的官方功能核验、网页走查与乘客案例见[Google Maps 调研](GOOGLE_MAPS.md)。下文保留早期技术选型和实测记录。

核验日期为 2026 年 12 月 21 日。下表区分官方功能说明、项目内复现和待验证假设。产品对照只涉及 Google Maps。项目未开展乘客访谈或两款产品的计时对比。

## 用户问题与证据

| 问题 | 一手资料能确认什么 | 对 Tripkeep 的影响 |
| --- | --- | --- |
| 不开始导航，能保存公交路线吗？ | [Google Maps 保存行程](https://support.google.com/maps/answer/10271256?hl=en)说明手机端可先选公交方案再点 Save，从 You → Saved trips 打开。开启相应历史设置后，[路线查询也可留在历史中](https://support.google.com/maps/answer/3137804?hl=en)。 | 对照测试应允许主动保存。上述资料没有保证未保存的预览能在应用关闭、位置变化后恢复到原班次。Tripkeep 在用户打开本应用的路线详情时保存。 |
| Google Maps 能展示实时到站吗？ | [车站发车信息](https://support.google.com/maps/answer/6142130?hl=en)区分实时更新和时刻表，还可选择其他发车时刻。 | 无法据此判断墨尔本某班车在某一分钟的数据是否一致。测试时应对齐站点、方向、班次和查询时刻。 |
| 步行偏好和提醒已有何支持？ | [Google Maps 官方介绍](https://blog.google/products-and-platforms/products/maps/google-maps-updates-november-2023/)列有少走路筛选。[iOS 帮助](https://support.google.com/maps/answer/7565193?co=GENIE.Platform%3DiOS&hl=en)说明可设出发提醒。 | 现有证据不足以判断墨尔本各版本能否按个人步速估算换乘。Tripkeep 将步行分钟与进站预留分开显示，供用户核对。 |
| 能自动找回仅在 Google 看过的一趟车吗？ | [分享路线](https://support.google.com/maps/answer/7101463?hl=en)需要用户主动操作。[Maps URLs](https://developers.google.com/maps/documentation/urls/get-started)规定如何发起地图查询，没有提供读取其他应用未保存预览的接口。 | Tripkeep 只恢复自身历史，未实现 Google Maps 导入或账户同步。 |
| 无网时还能看什么？ | [Google 离线地图帮助](https://support.google.com/maps/answer/6291838?hl=en)指出离线时无法获取公交路线指引。 | 本项目只在生产版缓存完成后重开本地行程，保留站序和线路示意。新路线、街道底图与到发更新需要网络。 |

## 数据、授权与设备

| 来源 | 核验结果与边界 |
| --- | --- |
| [Transitous API 使用政策](https://transitous.org/api/) | 社区服务面向非商业、开源、低负载项目，允许代码公开前的轻量原型验证。浏览器可用来源页标识请求，站点应提供联系信息并展示数据来源。自动请求、用户量增长或高负载须先与服务方协调。代码许可不授予公共 API 的商业使用权。 |
| [Transitous 隐私说明](https://transitous.org/privacy/) | 请求日志最多保留两天，包含 IP、时间、请求 URL 与客户端信息。URL 可能含查询地点、坐标或班次标识。使用内置演示无需调用该服务。在线底图会另向地图服务请求当前视野的图块。 |
| [Transitous 来源清单](https://transitous.org/sources/)中的 Australia → Victoria、[维州时刻表](https://opendata.transport.vic.gov.au/dataset/gtfs-schedule)、[维州动态数据](https://opendata.transport.vic.gov.au/dataset/gtfs-realtime) | 维州交通部门提供 GTFS 及动态数据，相关来源标注 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。本应用通过 Transitous 查询，只展示返回且能够核对的数据。刷新时间表示本次读取时间，不能当作车辆观测时间。 |
| [OpenFreeMap](https://openfreemap.org/quick_start/)、[OpenMapTiles](https://openmaptiles.org/about/)、[© OpenStreetMap 贡献者](https://www.openstreetmap.org/copyright) | 在线底图采用 Positron 样式并调整配色，保留地图署名。OpenStreetMap 数据按 ODbL 提供。演示路线是手工近似线，不能用于现场认路。 |
| [浏览器存储限制](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)、[WebKit 桌面应用说明](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/) | 浏览器可能回收数据。iOS 上添加到主屏幕时不能假设 IndexedDB 一同迁移。请固定入口、浏览器配置与站点地址，测试清除数据后的空状态。 |
| [定位接口](https://developer.mozilla.org/en-US/docs/Web/API/Geolocation/watchPosition)、[维州出行提示](https://transport.vic.gov.au/news-and-resources/campaigns/avoid-rushing-hold-on-watch-your-step) | 定位需安全上下文与设备许可。个人步速每趟由用户主动启用，测量切到后台即停止。进站预留 1 分钟是演示参数，实际步行受信号灯、楼梯和拥挤影响。余量不足时宜核对下一班。 |

## 哪些结论可复查

- **合成回放**。在默认步速 1.25 米/秒下，600 米用时 8 分钟，08:21 到 08:30 还需预留 1 分钟进站，余量为零。令首段晚到 6 分钟，预计 08:40 到达，衔接的 3 路电车原定 08:40 开出。计入 3 分钟换乘步行和 1 分钟预留后，预计差 4 分钟。见 [演示测试](../tests/demo.test.ts) 与 [余量判断](../src/risk.ts)。
- **单次线上检查**。浏览器查询 Caulfield Station 至 Monash University Clayton，结果包含 900 路。地名检索、路线规划和班次查询均收到 HTTP 200。[校方出行说明](https://www.monash.edu/about/our-locations/transport-parking/public)列有这一走法。此结果支持该次请求可用，无法证明全市覆盖、每班有预测或预测准确。
- **尚待乘客验证**。同一部手机轮换使用 Google Maps 与 Tripkeep，先看同一班车和换乘站，允许保存，全程不启动逐步导航。切走并结束应用，5 分钟后从已移动的位置重开。记录 30 秒内能否答对原班、换乘点、行车方向和下车点。另记首次打开、授权、手动保存及重开的操作时间，超时计失败。若两个产品无法提供同一班次，单独登记覆盖差异。

## 直达和少换乘的区别

[MOTIS 的路线参数](https://github.com/motis-project/motis/blob/v2.11.4/openapi.yaml#L122-L185)支持在一次明确提交的路线请求里约束 `maxTransfers=0`。试用版允许首尾步行，要求只有一段实际乘车。若上游另行提供换乘数，须与分段一致。同车续行由服务合并，仍被拆成独立班次的结果会被保守处理，不能仅凭路号相同认定直达。

默认「少换乘」先按候选中的实际到达时点比较，在用户能接受的晚到范围内优先减少换车次数。阈值 10 分钟是供试用的默认值，能自行调整，未基于乘客调查或可靠性分布。算法只对这次收到的路线负责。没有匹配项时可以手动发起一次限定直达查询，切换偏好本身不请求网络。
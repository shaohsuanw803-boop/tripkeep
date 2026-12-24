# 为什么 Tripkeep 只做一件有区别的事

**乘客走到半路，想知道刚才选的那班车在哪换乘。** 让他回看原来那一班，定位只改变地图上的蓝点。只有乘客另选新方案，才切换当前路线。

2026 年 12 月 22 日 · 墨尔本公共交通 · 唯一对照产品为 Google Maps  
[首页](home.png) · [初始菜单](menu.png) · [重开后的原路线](restored.png) · [复测记录](VERIFICATION.md)

## 实际走了一遍哪条路

在一个未登录的独立 Edge 浏览器会话中，使用英文桌面网页、墨尔本时区、1366 × 868 视口和两个公共地点。没有授权定位、登录账户、读取个人历史或使用非公开接口。用[公开的路线链接](https://www.google.com/maps/dir/?api=1&origin=Southern+Cross+Station%2C+Melbourne+VIC%2C+Australia&destination=The+University+of+Melbourne%2C+Parkville+VIC%2C+Australia&travelmode=transit)可自行查看当前方案，结果随时刻变化。

1. 从 Southern Cross Station 到 The University of Melbourne。列表中看到了出发选项、用时、步行时间、班次间隔、不同交通工具，以及 Recents 和 Saved。
2. 打开一项详情。当时的火车方案列出 Southern Cross 的 9 号站台、Mernda via City Loop、Melbourne Central 的 1 号站台、步行换乘和 19 路电车，也有运营变动提示。
3. 再次打开同一查询，选中非首选的 58 路电车。当时列表显示 18:25 出发，18:33 在 Bourke St/William St 上车，18:43 下车，18:46 到达目的地。**出发、上车和到达是三个不同的时间**。这也是最近行程用首班车的发车时间辨认记录的原因。
4. 关闭该标签，在同一临时浏览器会话中重新进入墨尔本地图首页。网页显示了通用搜索界面。该次 Recents 控件处于不可操作状态，没有直接显示之前那条 58 路详情。没有尝试绕过禁用状态。

这是两次网页查询中的功能观察。没有复现安卓或 iOS 系统回收、已登录账户、手机原生应用重新打开、浏览器恢复已关闭标签或收藏后的回放。不能由此推出 Google 总会丢失行程。上面是观察当时的示例，Tripkeep 截图中的 08:30 等时刻为独立模拟数据，不可用于实际乘车。

## Google Maps 的使用逻辑

按乘客要完成的事拆解。相同的地名在不同页面代表不同对象。下表基于公开帮助和发布说明，未反编译 Google 软件，也不推断其内部存储实现。

| 乘客要做的事 | 已有入口或行为 | 对项目的取舍 |
| --- | --- | --- |
| 确定去哪儿 | [搜索地点或点地图](https://support.google.com/maps/answer/3273406?hl=en)，再打开路线。默认从当前位置出发，也能[手动改起点、预览路线](https://support.google.com/maps/answer/144339?co=GENIE.Platform%3DAndroid&hl=en) | 地图优先，搜或点的第一个地点是终点。选「从当前位置查路线」才调用定位 |
| 找家和学校 | 可设置[家与工作地址](https://support.google.com/maps/answer/13380972?co=GENIE.Platform%3DAndroid&hl=en)，创建[私人标签](https://support.google.com/maps/answer/6257830?hl=en)，还支持[地点收藏](https://support.google.com/maps/answer/3184808?co=GENIE.Platform%3DAndroid&hl=en)及 [Android 常去地点快捷方式](https://support.google.com/maps/answer/144349?co=GENIE.Platform%3DAndroid&hl=en-GB) | 这是减少重复输入的基础能力。收藏只出现在菜单与建议区，保留英文地址方便核对校区 |
| 在备选里选一班 | [公交推荐](https://blog.google/products-and-platforms/products/maps/google-maps-updates-november-2023/)考虑到达时间、换乘与行程长短，可按步行量、交通方式筛选。部分城市有出入口引导 | 列表先给时间、线路和换乘数。偏好在二级设置，查路前少一个决定。不能拿悉尼的覆盖推断墨尔本站内路径 |
| 看哪班要来 | [站点发车信息](https://support.google.com/maps/answer/6142130?co=GENIE.Platform%3DAndroid)有实时和静态两种。可选其他发车时间，后续路段会随之调整 | 只在同一班车能核实时附加更新，保留原定时刻。查不到就显示待核实 |
| 边走边看 | 官方介绍过[概览与锁屏指引](https://blog.google/products-and-platforms/products/maps/sustainable-immersive-maps-announcements/)，行走路径变化时可更新路线。Android 也发布过[换乘与下车通知](https://blog.google/products-and-platforms/products/maps/never-miss-your-stop-again-step-step-directions-transit-navigation/) | 动态更新对希望随时重新规划的人有用。Tripkeep 优先保留原方案，提醒只在应用内，不做锁屏承诺 |
| 下次继续同一通勤 | 手机端可在公交路线里选择方案、点保存，再从 You → Saved trips 进入。[Android](https://support.google.com/maps/answer/10271256?hl=en) 和 [iOS](https://support.google.com/maps/answer/10271256?co=GENIE.Platform%3DiOS&hl=en) 有操作说明 | 手动收藏解决长期通勤。一次性行程中，用户往往在应用退出之后才意识到需要保存，Tripkeep 在打开详情时就保存 |
| 找最近查过什么 | [最近地点](https://support.google.com/maps/answer/9948049?co=GENIE.Platform%3DAndroid&hl=en)包含搜索、查看、求路的地点。[Maps 历史](https://support.google.com/maps/answer/3137804)可保存查路行为，取决于账号设置 | 地名、查询行为和原班次不能混为一谈。最近列表优先显示原发车时刻与线路 |
| 回忆走过的路 | 开启[时间轴](https://support.google.com/maps/answer/6258979?co=GENIE.Platform%3DAndroid&hl=en)后可记录实际访问和行程 | 回看一次预览无需持续采集位置，未实际乘车也可找回 |
| 没有网络 | [离线地图帮助](https://support.google.com/maps/answer/6291838?co=GENIE.Platform%3DAndroid&hl=en)说明离线时不提供公交、步行等路线规划 | 只承诺在应用资源和行程已缓存后，离线读取已看过的车次、站序和路线示意。不宣称可离线算新路线 |
| 用自然语言提问 | [澳洲 Ask Maps 官方公告](https://blog.google/intl/en-au/products/explore-get-answers/ask-maps-australia/)介绍英语分批推出、自动更新的公交看板和对话续接 | 不和通用问答竞争。复用搜索框，支持中文收藏名和少量完整指令。普通查址仍需要英文地名 |
| 读站牌、单手操作 | [地名可保留本地语言](https://support.google.com/maps/answer/63471?co=GENIE.Platform%3DAndroid&hl=en)、[支持 TalkBack、单手缩放与辅助设置](https://support.google.com/maps/answer/6396990?co=GENIE.Platform%3DAndroid&hl=en)。澳洲[站内无障碍案例](https://blog.google/intl/en-au/products/explore-get-answers/new-accessible-maps-tools/)主要展示悉尼 | 中文标明上下车动作，保留英文站名和线路方向。点站名看位置，不能把一个站点坐标说成车站入口 |

Google 已有历史、提醒、收藏和实时公交能力。上述资料没有说明所有未经保存的公交预览都能在手机进程结束后，以原来的某一班车、换乘顺序和时刻完整恢复。这里存在可以检验的产品假设，无法据此证明排他性。

## 有什么值得改，哪些意见没有采纳

公开讨论提供了正反两面的个体经历。没有开展真人访谈，不能据此推算投诉率、用户数量或预测准确率。

| 角色与依据 | 批评与反证 | 决策 |
| --- | --- | --- |
| 临时来访者 | [出国乘客重开后看到新路线](https://www.reddit.com/r/GoogleMaps/comments/1bsxxwi/why_i_google_maps_recalculating_my_route_every/)，有人[上车后切换应用仍遇方案变化](https://www.reddit.com/r/GoogleMaps/comments/1baqlcn/maps_keeps_changing_my_bus_route/)。两则个案的导航状态不同 | **保留原班**。直接打开详情即保存，不要求用户提前预见应用会关闭 |
| 在站台等车的人 | [迟到原班在乘客换站时经过](https://www.reddit.com/r/melbourne/comments/1nkv88o/i_love_public_transport_especially_since_i_cant/)。也有墨尔本乘客[多次看到准确的提早到站信息](https://www.reddit.com/r/MelbourneTrains/comments/1q2k3zn/how_is_google_often_able_to_be_more_accurate_and/) | **核对原班**。有数据才报变化，过期显示时间。放弃「比 Google 更准」的宣传 |
| 对当地站点不熟的学生 | [墨尔本站台与乘车方向讨论](https://www.reddit.com/r/melbourne/comments/1t342pr/how_do_i_use_a_train_station/)，同一线路可有两个方向。评论中也有乘客用 Google 查到站台 | **核对原班**。方向紧跟线路，站台有来源才显示，保留英文站名 |
| 已经走了一段的人 | [Town Hall 站的步行路径争议](https://www.reddit.com/r/MelbourneTrains/comments/1t4toc2/google_maps_issue_with_town_hall_station_from/)。绕路、出入口和站内步行都影响估算，个性步速无法解决全部误差 | **核对原班**。紧张提示标出计算起点，不凭时间断言车已开走。放弃自动强制切换 |
| 每天重复打地址的人 | 项目委托人直接提出。Google 已有常用地点及标签，独立聊天入口还会挡地图 | **缩短输入**。本机绑定家、学校、自定义地点，在同一个框识别短句，不再开聊天页 |
| 反方评审 | 有的人需要随位置变化更新路线，原计划也会过时。恢复旧计划并不自动意味着现在还能搭乘 | 让原路线状态、日期、失效信息可见。查新路线必须由用户发起，看到候选不覆盖原计划 |

## 产品经理收口

排序依据依次是与原始中断场景的关系、错误会造成的后果、能否用可靠数据实现、是否增加日常操作。评审由多个 Agent 分别完成，结论属于设计取舍。

1. **P0 重开原班。** 打开详情后关闭页面，移动模拟位置，断网，从相同来源重开。检查车次、上下车站和时刻没有变，线路查询新增请求为 0。主动回地图后一次点击继续，换一趟最多两次点击。
2. **P0 途中核对。** 先给方向与上下车站。原定、预计、取消和过期分开。没有用户当前位置依据时，说明从哪一步开始算，不替用户判定已错过。
3. **P1 少打字。** 已收藏学校时点搜索、点学校即可填终点。输入「从家到学校」先看到两端真实地点，提交后只发一次路线请求。输入「继续上次路线」走本地恢复。拒绝定位后保留手填。

独立 AI 浮点、问答聊天、商圈探索、常驻排序条、站内精确导航、车况后台追踪和自动改道，本版全部不加。具体复测、边界和剩余工作见[验证记录](VERIFICATION.md)。
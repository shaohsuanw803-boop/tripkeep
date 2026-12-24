# 现有输入能做什么，哪里值得加智能

2026 年 12 月 22 日 · Tripkeep 1.2.0 · 本机只读诊断　[回到方案](TRIPKEEP_2_PLAN.md)

**第一组先测你说的地名误听。** 给现有搜索器 5 个已收藏名字。名字说对时 5 个都能认出。把字改成同音、近音后，8 个样例都没有返回那座地点。它会让用户重新输入。这说明可以减少返工，无法推断现实误听频率，也不能证明大模型比拼音检索好。

样例由项目评审人为编写，没有用真实录音、个人地址或浏览历史。诊断直接调用 [readShortcut](../src/shortcuts.ts) 和 [assess](../src/risk.ts)，没有调用识别服务、定位、地图或模型。两组输入在设计方案时可见，只适合回归测试，不能用作未来模型的盲测集。

## 1　地名实验，共 20 条

假设「墨大」「莫纳什」「南十字星」「博士山」「图书馆」都是已经输入过的收藏名称。此组使用虚构测试点，仅检验名称。真实产品要展示完整英文地名和城区。这里的目标是把正确地点**列为候选**，由用户确认。一次误听也不能覆盖精确校区、否定或门牌。

| 情况 | 人工模拟的转写 | 期望行为 | 1.2 实际分支 |
|---|---|---|---|
| 原词 | 去墨大 | 提出「墨大」 | 识别「墨大」 |
| 原词 | 去莫纳什 | 提出「莫纳什」 | 识别「莫纳什」 |
| 原词 | 去南十字星 | 提出「南十字星」 | 识别「南十字星」 |
| 原词 | 去博士山 | 提出「博士山」 | 识别「博士山」 |
| 原词 | 去图书馆 | 提出「图书馆」 | 识别「图书馆」 |
| 误听 | 去莫大 | 提出「墨大」 | 提示重新输入 |
| 误听 | 去墨纳什 | 提出「莫纳什」 | 提示重新输入 |
| 误听 | 去南十字兴 | 提出「南十字星」 | 提示重新输入 |
| 误听 | 去博世山 | 提出「博士山」 | 提示重新输入 |
| 误听 | 去图书管 | 提出「图书馆」 | 提示重新输入 |
| 误听 | 去莫那什 | 提出「莫纳什」 | 提示重新输入 |
| 误听 | 去南十字新 | 提出「南十字星」 | 提示重新输入 |
| 误听 | 去吐书管 | 提出「图书馆」 | 提示重新输入 |
| 冲突 | 去墨大 Burnley 校区 | 保留限定，不能直接选「墨大」 | 提示重新输入 |
| 冲突 | 今天去莫纳什 Caulfield | 保留限定，不能直接选「莫纳什」 | 提示重新输入 |
| 冲突 | 去墨大旁边的医院 | 保留限定，不能直接选「墨大」 | 提示重新输入 |
| 冲突 | 不去博士山 | 保留限定，不能直接选「博士山」 | 提示重新输入 |
| 冲突 | 去图书馆还是去墨大 | 先问清楚 | 提示重新输入 |
| 地址 | School Road | 保留原地址 | 地址 |
| 地址 | 100 Home Street | 保留原地址 | 地址 |

五个冲突例都没有误选，但「今天去莫纳什 Caulfield」被当成了时间请求，现有提示帮不了用户找校区。两个英文地址都保留了原意。后续要增加相似校名、同名异区、历史和口述冲突、首次到访、断网、未授权、口头改口等样本。

## 2　行程指令，共 32 条

| 组别 | 现有行为满足目标的条数 | 解释 |
|---|---:|---|
| A 常用短句 | 8 / 8 | 已经能处理从家到学校、回家、恢复行程等短句 |
| B 带方式或偏好 | 0 / 8 | 没有返回带驾车、步行、公交或直达约束的结构化结果 |
| C 问原班次 | 0 / 8 | 没有把问题送往所选行程。3 个英文问句走了普通地址分支 |
| D 防误解对照 | 8 / 8 | 拒绝冲突指令，保留有 Home、School 的真实格式地址 |

这四组的难度和用途不同。把它们混成一个百分比没有代表性。B 和 C 的目标是新增任务，1.2 并未承诺支持。

| 组别 | 输入 | 目标 | 真实输出 | 通过 |
|---|---|---|---|:---:|
| A | 我要去学校 | `place:学校` | `place:学校` | ✓ |
| A | 回家 | `place:家` | `place:家` | ✓ |
| A | 从家到学校 | `pair:家>学校` | `pair:家>学校` | ✓ |
| A | 从学校回家 | `pair:学校>家` | `pair:学校>家` | ✓ |
| A | from home to school | `pair:家>学校` | `pair:家>学校` | ✓ |
| A | go home | `place:家` | `place:家` | ✓ |
| A | 继续上次路线 | `resume` | `resume` | ✓ |
| A | resume last route | `resume` | `resume` | ✓ |
| B | 从家开车去学校 | `car` | `help` | — |
| B | 从学校走路回家 | `walk` | `help` | — |
| B | 我要步行去学校 | `walk` | `help` | — |
| B | 我想开车回家 | `car` | `help` | — |
| B | 从家到学校，别换乘 | `direct-transit` | `help` | — |
| B | 我想坐公交去学校 | `transit` | `help` | — |
| B | Drive from home to school | `car` | `help` | — |
| B | walk to school | `walk` | `help` | — |
| C | 刚才那班在哪换 3 路？ | `transfer-stop` | `help` | — |
| C | 我应该在哪一站下火车 | `alight` | `help` | — |
| C | 火车晚了六分钟，三路还赶得上吗？ | `connection` | `help` | — |
| C | 上次选的火车从几号站台走 | `platform` | `help` | — |
| C | 下车到学校还要走多久 | `last-walk` | `help` | — |
| C | Where do I change to tram 3? | `transfer-stop` | `address` | — |
| C | Which platform for Mernda? | `platform` | `address` | — |
| C | Can I still catch tram 3? | `connection` | `address` | — |
| D | 不要去学校 | `help` | `help` | ✓ |
| D | 明早八点去学校 | `help` | `help` | ✓ |
| D | home or school | `help` | `help` | ✓ |
| D | 从家到家 | `help` | `help` | ✓ |
| D | Dr Lee or work | `help` | `help` | ✓ |
| D | 100 Home Street | `address` | `address` | ✓ |
| D | School Road | `address` | `address` | ✓ |
| D | Melbourne High School | `address` | `address` | ✓ |

`address` 表示普通地址，`help` 表示提示改写，`place`、`pair`、`resume` 分别表示地点、起终点、恢复原班。对 B 和 C 期望的是语义结果，未来实现允许不同的内部名称。

**重要发现**　[Planner](../src/Planner.tsx) 在用户提交普通地址后才进入地名查询。三句英语走了地址分支，这次实验没有真的发送。助手入口应把问题与地名分开，无法理解时留在本机。普通地址搜索也应让用户看清要发送的地名，不能靠猜输入来自键盘还是口述来保护隐私。

## 3　问具体一班车，为什么不能照搬首页提示

[演示数据](../src/demo.ts)固定在墨尔本时间 08:21。下面是直接运行现有班次评估与[文案生成](../src/boarding.ts)所得。时刻均为模拟值，不能用于实际乘车。

| 场景 | 当前全程评估选中的路段 | 实际结果 |
|---|---|---|
| 计划时刻 | 第 1 段乘车，Mernda 火车 | 上车时间紧。08:30 发车 |
| 火车晚 6 分钟 | 第 2 段乘车，3 路电车 | 换乘时间不足。预计 08:44 到站台，08:40 发车 |
| 火车取消 | Mernda 火车 | 提醒已取消 |
| 火车跳站 | Mernda 火车 | 提醒不停靠所选站 |
| 数据超过 90 秒，本例第 91 秒 | Mernda 火车 | 无法确认最新车况，提示刷新 |

上表保留 1.2 的原始输出。2.0 提案把走完换乘路段和另留的 1 分钟进站时间分开说明。

乘客问「3 路怎么换」时，正常场景首页提示却在说火车。因此助手必须先定位原行程中的特定路段，再读取它的站点和时刻。现有评估会挑出全程最紧迫的环节，并不总是用户问的环节。

- 原定 08:34 在 Melbourne Central Station 下车，步行 220 米按 3 分钟算，再留 1 分钟进站，08:37 走完换乘路段，算上进站准备是 08:38。原计划的 3 路 08:40 发车。
- 如果火车晚 6 分钟且电车按时发车，08:40 下火车，同样走 3 分钟再留 1 分钟，08:43 走完换乘路段，算上进站准备是 08:44，比发车晚 4 分钟。假设不能写回真实车况。
- 3 路上车站为 Melbourne Central Station/Swanston St #8，方向为 Melbourne University。核对计划方向并不能证明站前的实车就是原班。

## 4　如何复核

在当前仓库以 Node 24 的 `--experimental-strip-types` 模式导入模块即可。两张表中的每条输入独立执行。调用时选择目的地输入框，起点未设置，参数为 `readShortcut(原句, 收藏, 1, false)`。第一组依次用上面五个名字，点位为测试坐标。第二组依次把「家」「学校」「Dr Lee」映射到 [landmarks](../src/places.ts) 的前 3 个点，仅为区分相同测试对象。

时刻复核只需运行以下命令。控制台会打印每段的时刻，随后依次显示五个场景和选中的路段下标。下标从零起，1 是火车，3 是电车。

```powershell
node --experimental-strip-types --input-type=module -e @'
import {demoResults,DEMO_NOW,demoChanges} from './src/demo.ts';
import {assess} from './src/risk.ts'; import {boardingCopy} from './src/boarding.ts'; import {time} from './src/utils.ts';
const j=demoResults()[0].journey;
console.log(JSON.stringify(j.legs.map(l=>[l.mode,l.route,l.from.name,l.to.name,l.platform,time(l.start),time(l.end),l.distance])));
for (const i of ['normal','delay','cancel','skipped','stale']){
 const changes=demoChanges(j,i==='stale'?'normal':i);
 const r=assess(j,changes,DEMO_NOW+(i==='stale'?91000:0));
 console.log(JSON.stringify([i,r.level,r.legIndex,r.margin,boardingCopy(j,r)]))
}
'@
```

<details>
<summary>复核两张输入表的步骤</summary>

在项目目录的 PowerShell 执行下列诊断。它们只打印到控制台，不安装或改写内容。第一行输出地名实验，第二行输出指令实验。为了方便对照，每条记录末尾还包含原提示或比对结果。

```powershell
node --experimental-strip-types --input-type=module -e @'
import {readShortcut} from './src/shortcuts.ts';
const names=["墨大","莫纳什","南十字星","博士山","图书馆"];
const fav=names.map((label,i)=>({id:String(i+1),label,point:{name:label,lat:-37.81+i*0.001,lon:144.96}}));
const cases=[
  ["原词","去墨大","place:墨大"],
  ["原词","去莫纳什","place:莫纳什"],
  ["原词","去南十字星","place:南十字星"],
  ["原词","去博士山","place:博士山"],
  ["原词","去图书馆","place:图书馆"],
  ["误听","去莫大","place:墨大"],
  ["误听","去墨纳什","place:莫纳什"],
  ["误听","去南十字兴","place:南十字星"],
  ["误听","去博世山","place:博士山"],
  ["误听","去图书管","place:图书馆"],
  ["误听","去莫那什","place:莫纳什"],
  ["误听","去南十字新","place:南十字星"],
  ["误听","去吐书管","place:图书馆"],
  ["冲突","去墨大 Burnley 校区","avoid:墨大"],
  ["冲突","今天去莫纳什 Caulfield","avoid:莫纳什"],
  ["冲突","去墨大旁边的医院","avoid:墨大"],
  ["冲突","不去博士山","avoid:博士山"],
  ["冲突","去图书馆还是去墨大","help"],
  ["地址","School Road","address"],
  ["地址","100 Home Street","address"]];
console.log(JSON.stringify(cases.map(([group,phrase,want])=>{
 const x=readShortcut(phrase,fav,1,false);
 return [group,phrase,want,x.kind==='place'?'place:'+x.place.label:x.kind,x.message??'']
})))
'@
node --experimental-strip-types --input-type=module -e @'
import {readShortcut} from './src/shortcuts.ts'; import {landmarks} from './src/places.ts';
const fav=['家','学校','Dr Lee'].map((label,i)=>({id:String(i+1),label,point:landmarks[i]}));
console.log(JSON.stringify([
  ["A","我要去学校","place:学校"],
  ["A","回家","place:家"],
  ["A","从家到学校","pair:家>学校"],
  ["A","从学校回家","pair:学校>家"],
  ["A","from home to school","pair:家>学校"],
  ["A","go home","place:家"],
  ["A","继续上次路线","resume"],
  ["A","resume last route","resume"],
  ["B","从家开车去学校","car"],
  ["B","从学校走路回家","walk"],
  ["B","我要步行去学校","walk"],
  ["B","我想开车回家","car"],
  ["B","从家到学校，别换乘","direct-transit"],
  ["B","我想坐公交去学校","transit"],
  ["B","Drive from home to school","car"],
  ["B","walk to school","walk"],
  ["C","刚才那班在哪换 3 路？","transfer-stop"],
  ["C","我应该在哪一站下火车","alight"],
  ["C","火车晚了六分钟，三路还赶得上吗？","connection"],
  ["C","上次选的火车从几号站台走","platform"],
  ["C","下车到学校还要走多久","last-walk"],
  ["C","Where do I change to tram 3?","transfer-stop"],
  ["C","Which platform for Mernda?","platform"],
  ["C","Can I still catch tram 3?","connection"],
  ["D","不要去学校","help"],
  ["D","明早八点去学校","help"],
  ["D","home or school","help"],
  ["D","从家到家","help"],
  ["D","Dr Lee or work","help"],
  ["D","100 Home Street","address"],
  ["D","School Road","address"],
  ["D","Melbourne High School","address"]].map(([group,phrase,want])=>{
 let x=readShortcut(phrase,fav,1,false);
 let result=x.kind==='pair'?'pair:'+x.origin.label+'>'+x.destination.label:x.kind==='place'?'place:'+x.place.label:x.kind;
 return [group,phrase,want,result,x.message??'',want===result]
})))
'@
```

</details>

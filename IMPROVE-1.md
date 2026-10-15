# 第一轮改进说明（v1.2，含 v1.2.1 验收返修）

对应《给 Claude Code：单机掼蛋第一轮改进》。音效按要求明确延后，本轮不含音效。
v1.2.1 返修见「六」，v1.2.2 返修见「七」。

## 一、功能与修复清单

### A. 存档：损坏拒绝、合法可恢复、保存失败有反馈

1. **五类损坏存档一律拒绝**（`GD.game.validateState()`，各有显式测试）：
   - `awaiting.seat = 99`（座位越界）；
   - 牌 `rank = 99`（点数越界）；
   - 牌 `suit = "not-a-suit"`（花色非法）；
   - `finished = [0,0]`（名次重复）；
   - `phase = "play"` 且 `trick = null`（下次出牌读 target 必抛 TypeError）。
2. **逐字段结构校验**：座位/级数/索引均为带取值范围与阶段含义的整数；每张牌的 `rank/suit/deck` 必须与 `GD.buildDeck()` 中该 id 的真实构成一致；play / handEnd / tribute / matchEnd 各阶段必需字段与相互关系全部校验。JSON 往返丢失共享引用，校验按"类型/张数/点数 + id 集合"结构比较。
3. **108 守恒口径修正**：`手牌 + 桌面牌 + 弃牌堆 + 贡台（已交未还的在途贡牌）= 108 个唯一 id`。进贡已交出、尚未还回时，物理贡牌在 `tribute.pairs[].card` 中（计入贡台）；交换完成后 `pair.card / returnCard` 已是手牌内引用，不重复计数；`trick.target`、`table[].play.cards` 同为引用不重复计数。修复了真实流程中该状态被数成 107（106 重复）的假损坏 bug。
4. **真实状态机正向恢复**：领出、跟牌、多次不要、暂停、单贡已交未还、双贡交一张、双贡交齐、双贡还一张、交换完成、抗贡、单局结算、整场结算共 12 个流程节点重载后继续，归属/轮次/级数/名次正确；末游可在他人仍持牌时确定，不要求所有 finished 座位空手。
5. **保存失败反馈**：`store.save()` 显式返回成功 / 配额超限（quota）/ 存储不可用（unavailable）；自动保存失败时显示**常驻**提示"进度未能保存，刷新页面可能丢失本局"与「重试保存」，玩家可继续游戏；AI 每回合不重复报警；重试成功后提示消失；失败状态不会被标记为已保存。失败测试使用隔离存储与 CDP 注入的 setItem 故障，不触碰真实存档。
6. 旧 v2 存档保留到玩家在提示中确认重开才删除；v3 可派生的 UI 文本不强制废弃；产品版本（GD.VERSION）与存档格式版本（v3）分离。

### B. 选中牌信息条

- 手牌与按钮之间的紧凑信息条：已选张数、实际牌型、主点数/序列、能否出牌、失败原因。例："已选 6 张 · 三连对 66/77/88 · 可以出牌"。
- 配牌逐张给出确定、与真实牌 id 绑定的映射说明，如"红桃 5 在这手中代替 黑桃 10"；同花顺显示补齐后的完整花色与序列；同一组牌有多种合法解释（如 6677+两配牌）时，按当前目标（领出/压钢板/压连对）说明实际采用的解释，存在另一合法解释时不误判非法。
- 全部描述与实际出牌同源于 `GD.rules.resolveSubmission(selectedCards, currentTarget, currentLevel)`；已出牌读保存的 play；预览/提交/出牌区描述一致；不改变判定、比较与最强选择；物理牌 rank/suit/id 永不变更，绝不一刀切把配牌标为替牌。
- 每个座位出牌区显示短实际类型标签（单张/对子/顺子/炸弹…）。
- 规则窗标题改为「本游戏采用的掼蛋规则」，内容同步，不声称覆盖所有地区/赛事规则。

### C. 多牌选择效率

- **拖动扫选**：pointerdown 后一次手势固定为选中或取消，每张牌最多处理一次，反扫不翻回，mouseup 不引发 click 二次切换。
- **Shift+点击**：按当前屏幕顺序（含理牌顺序）选连续区间，以 id 识别；普通点击不变。
- **键盘**：手牌区可聚焦且焦点可见；←/→ 移焦点；空格切换；回车仅在焦点在手牌、轮到玩家、选择合法时出牌。回车不劫持按钮；弹窗/暂停/托管/AI 回合/进贡屏蔽快捷键；弹窗保持 Tab trap、Esc 关闭、关闭后焦点还原。
- 处理 pointercancel / leave / 窗口失焦 / 局面变化，不残留拖动；新比赛清锚点。
- **手机横屏**：横向滑动滚手牌、点按选牌；触摸滚动不变成扫选；进贡点按继续可用。手牌布局在 ≤860px 宽时提高最小露面（每张 34px），保证 27 张装不下时确实可以横滑到末牌；桌面宽度的布局与外观保持不变。
- 扫选/点击不重建手牌、不重置滚动；理牌/提示/取消选择后，预览/选择/键盘焦点对应真实手牌。

## 二、验证命令与真实结果

### 1. Node 测试

命令：

```bash
node test/run-tests.js
```

结果：`✅ 全部通过：7486 通过, 0 失败`（120 场/1282 局全自动整场；seed 时间戳 2026-10-10T14:34:38.055Z；进贡✓ 抗贡✓ 卡 A✓）。新增覆盖：五类损坏拒绝、12 个真实流程节点恢复、保存失败分类（quota / unavailable）、配牌映射一致性。

### 2. 外部独立规则复测

命令与产物：独立脚本以黑盒方式重新推导规则结论并与引擎输出逐项比对，结果写入 `test/improve-1-evidence/独立规则复测.json`：checked 26 / matches 26 / mismatches 0。

### 3. 浏览器自动化验收（CDP / headless Chrome）

命令：

```bash
node test/browser-verify-improve1.js          # file:// 与 http:// 两种协议
node test/browser-verify-improve1.js file     # 仅 file://
node test/browser-verify-improve1.js http     # 仅 http://
```

覆盖（三分辨率 × 六组场景）：

- **1366×768**：G1 信息条（自然级牌顺子、配牌同花顺、6 张歧义在领出/压连对/压钢板下的解释与配牌逐张映射）、G2 鼠标扫选（扫 6、反扫取消、手势中途失焦取消、Shift 区间、理牌后区间、松手无二次翻转且不跳动滚动）、G3 键盘（手牌聚焦选牌出牌；回车在焦点为提示按钮/规则弹窗/暂停/托管/进贡时的行为）、G5 进贡中途刷新与五类坏档、G6 隔离的保存失败提示/继续游戏/重试恢复；
- **1024×768**：6 张歧义钢板识别 + 扫选抽验；
- **844×390 手机横屏**：横向滑动滚动手牌（从卡片上起手不误选）、滚到末牌后点按恰好选中一张。
- 两协议均记录 console 错误、未捕获异常、失败请求与外部 URL。

结果（最终一轮）：

```
file: 101 通过 / 0 失败
http: 101 通过 / 0 失败
console.error: 1 · 未捕获异常: 0 · 外链: 0 · 失败请求: 0
```

唯一 1 条 console 记录为 headless Chrome 自动请求 `/favicon.ico` 返回 404（页面未声明站点图标；file:// 不发此请求），与功能无关；无任何未捕获异常、无外部网络请求（仅 127.0.0.1 本地连接）。结构化报告：`test/improve-1-evidence/浏览器验收.json`。

## 三、截图位置

`test/improve-1-evidence/` 目录，共 58 张，按 `<file|http>-<场景>.png` 命名，主要包括：

- `*-g1a-natural-straight` / `*-g1b-wild-sflush` / `*-g1c1-ambiguous-lead` / `*-g1c2-ambiguous-dpairs` / `*-g1c3-ambiguous-steel`：信息条各场景；
- `*-g2a-sweep-six` / `*-g2b-reverse-sweep` / `*-g2c-cancel-sweep` / `*-g2d-shift-range` / `*-g2e-range-organized`：批量选牌；
- `*-g3a-hand-focus` … `*-g3g-enter-tribute`：键盘与各屏蔽场景；
- `*-g4a-scroll` / `*-g4b-tap-last`：手机横屏触摸；
- `*-g5-single-given` / `*-g5-double-onegiven` / `*-g5-double-bothgiven` / `*-g5-double-onereturned` / `*-g5-corrupt-saves`：进贡中途与坏档；
- `*-g6a-save-warn` / `*-g6b-continued-play` / `*-g6c-retry-restored`：保存失败；
- `*-1024-strip` / `*-1024-sweep`：1024×768 抽验。

## 四、限制 / 未做的测试

- 浏览器验收为 **headless Chrome + CDP 自动化**：鼠标（Input.dispatchMouseEvent）、触摸（Input.dispatchTouchEvent）均为合成事件，**不等同于真机/真触摸测试**；未在真实 Windows 机器、真实手机上人工验收。
- 未做跨浏览器（Firefox/Safari/Edge）逐一验收；未做竖屏手机布局。
- 无音效（本轮明确延后）。

## 五、交付物（v1.2，绝对路径）

- 发布目录：`/Users/chentao/guandan/dist/单机掼蛋/`
- 本版 ZIP：`/Users/chentao/guandan/dist/guandan-v1.2.zip`
- 历史版本（保留）：`/Users/chentao/guandan/dist/guandan-v1.1.zip`、`guandan-v1.0.zip`
- 验收报告：`/Users/chentao/guandan/test/improve-1-evidence/浏览器验收.json`

---

## 六、v1.2.1 验收返修（2026-10-10 独立验收后）

独立验收（报告位于 `~/Documents/Codex/2026-10-09/bang/outputs/v1.2-independent-review-2026-10-10/`）确认第一轮主体改进生效（五类坏档拒绝、合法贡还中途恢复均通过；项目测试 7874 断言 0 失败；独立规则 26/26；11/11 文件哈希一致），但发现两处遗漏，v1.2.1 仅做这两处小范围返修，未改动选牌、扫选、正常贡还恢复与既有规则结果。

### 1. 级牌炸弹信息条显示 undefined（显示层）

- 现象：打 5 选中四张自然 5，信息条为「已选 4 张 · 炸弹（4 张）undefined · 可以出牌」；出牌本身成功。
- 根因：`js/ui.js` 的 `playTypeText()` bomb 分支用 `RANK_NAME[play.value]`，而级牌炸弹比较权重为 15（A 之上、小王之下），点名表无 15；single/pair/triple 早已经 `rankByValue()` 把 15 还原为本副级牌点名，炸弹分支漏走同一还原。
- 修复：bomb 分支统一改用 `rankByValue(play.value)`。引擎权重 15 与炸弹比较规则不变。
- 浏览器覆盖（CDP，1366×768，file/http 两协议，各有信息条截图）：打 2/5/A 的 4 张级牌炸弹（显示「炸弹（4 张）2/5/A」）、打 2 的 5 张与 6 张级牌炸弹、打 5 的普通 9 炸弹（「炸弹（4 张）9」）、配牌补本级炸弹（红桃 5 与三自然 5：按本点身份、无替代说明）、配牌补普通炸弹（三 9 + 红桃 5：「红桃 5 在这手中代替 9」）；全部无 undefined；后两例真实出牌后核对出牌区「炸弹」标签、手牌 27→23、出牌存档合法且实际 play.mapping 与预览说明一致。

### 2. 结算字段互相矛盾的存档曾被接受（校验层）

- 独立反例：从真实对局生成 handEnd 存档（原 newLevel 与 nextCurrentLevel 均为 5），仅把 `handResult.newLevel` 改为 6：v1.2 的 `store.load()` 接受该档；继续后 `levels=[6,2]`、`currentLevel=5`，再次自动存档后才被识别为 corrupt——拒绝边界过晚。
- 修复（`js/game.js`，规则结果不变）：
  1. 抽出共享纯计算 **`settleHand(order, oldLevels)`**：名次 → 获胜队/升级幅度 → 卡 A/过 A/新级数 → 下一副双方级数与级牌。`endHand()` 与存档校验都调用它，结算与校验不再各写一份推导，杜绝分叉；
  2. `validateHandResultData()` 在原单字段检查之外，用负方不升级（`oldLevels[负队] = levelsNext[负队]`）还原升级前级数后重算，逐字段核对 `winTeam/delta/passed/stuck/newLevel/levelsNext 胜方槽/nextCurrentLevel/nextLevelTeam`；
  3. 新增跨阶段检查 `handResultMatchesLevels(r, s.levels)`：handEnd（升级前 levels）与 matchEnd（passed，levels 不变）必须能由实际 levels 完整重算结算；tribute 阶段要求 `s.levels === r.levelsNext`、`levelTeam === r.winTeam`（升级已应用）。
- 新增 Node 定向反例（第 20 组，均从真实对局 handEnd 存档派生、仅改单字段，**首次 load 即 corrupt**）：newLevel+1、`levelsNext` 胜方槽/负方槽、`nextCurrentLevel`、`nextLevelTeam`、delta、winTeam、oldLevel 共 8 条；正向覆盖普通升级、封顶到 A（13+2→14）、卡 A（delta1 留 A）、过 A（delta3 整场结束）、落后方头游定级队切换，并断言每次继续后 `currentLevel === levels[levelTeam]`；单/双贡中途实体守恒与合法档恢复的既有修复不变。
- 独立验收方补充复现脚本 16 例：修复前 14/16（上述 newLevel 反例与级牌炸弹预览失败），修复后 **16/16、退出码 0**。

### 3. v1.2.1 验证结果（均为本次真实执行）

| 验证 | 命令 / 产物 | 结果 |
| --- | --- | --- |
| 项目 Node 测试 | `node test/run-tests.js`（120 场全自动整场） | ✅ 最终一轮 6518 断言通过 / 0 失败（120 场/1264 局；进贡✓ 抗贡✓ 卡 A✓）。断言数随随机局数每轮波动，返修期间各轮为 6780 / 6518；独立验收当时为 7874/0 |
| 独立补充复现 | 验收方 `补充独立复现.cjs`（Node VM + 内存存储，16 例） | ✅ **16/16**，退出码 0；产物 `test/improve-1-patch-evidence/补充独立复现结果.json` |
| 独立规则复测 | 验收方 `规则运行复现.cjs`（26 例黑盒） | ✅ **26/26**，0 不符；产物 `test/improve-1-patch-evidence/独立规则复测.json` |
| 浏览器返修验收（CDP） | `node test/browser-verify-patch.js`（1366×768 × file/http） | ✅ file **54/0**、http **54/0**；未捕获异常 0、外链 0、失败请求 0；18 张截图 + `浏览器返修验收.json` 在 `test/improve-1-patch-evidence/` |

唯一 console 记录为 headless Chrome 自动请求 `/favicon.ico` 的 404（页面未声明站点图标；file:// 不发此请求），与功能无关。补充复现脚本在证据目录生成的 `fixture-app/` 是其自带的隔离浏览器测试副本，**不属于生产发布目录**。

### 4. v1.2.1 交付物（绝对路径）

- 发布目录：`/Users/chentao/guandan/dist/单机掼蛋/`
- 新版 ZIP：`/Users/chentao/guandan/dist/guandan-v1.2.1.zip`
- 历史版本（保留）：`guandan-v1.2.zip`、`guandan-v1.1.zip`、`guandan-v1.0.zip`
- 返修证据：`/Users/chentao/guandan/test/improve-1-patch-evidence/`（3 个 JSON + 18 张 PNG + 隔离 fixture-app）
- 版本单一来源：`js/version.js` 的 `GD.VERSION = "1.2.1"`；首页版本号、README、发布目录、ZIP 命名一致。

### 5. 限制（沿用）

浏览器验收仍是 headless Chrome + CDP 合成鼠标事件，**不等同真机测试**；未在真实 Windows / 手机上人工验收，未做跨浏览器与竖屏；无音效。

---

## 七、v1.2.2 返修（2026-10-11，整场结束档结构防护）

独立验收确认 v1.2.1 两处修复通过（级牌炸弹点名、newLevel 矛盾档首次加载即 corrupt；原 16 例全过、规则 26/26、源/dist/ZIP 一致）。本轮只补一处坏档防护，玩法与既有修复不动。

### 1. 问题

真实引擎到达 matchEnd 的合法档可加载；但仅删除 `handResult.order`（或置 null）时，`store.load()` 直接抛 `TypeError: Cannot read properties of undefined (reading '0')`：matchEnd 分支在**未做结构校验**的情况下直接调用 `handResultMatchesLevels → settleHand`，读到缺失的 `order[0]`。浏览器表现为点「继续上局」停在首页、没有损坏提示。

### 2. 修复（`js/game.js`，规则结果不变）

1. matchEnd 分支**先调用 `validateHandResultData()` 完整结构校验**（order 必须是 4 个唯一合法座位的数组等），通过后再核对 `passed`、`matchWinner === winTeam` 与 `handResultMatchesLevels` 升级口径；坏输入一律返回 false 而非抛异常；
2. `store.load()` 增加纵深防御：`validateState` 外层包 try/catch，校验器自身因任何漏网坏字段抛错时也安全归类为 `corrupt`——**显式字段校验仍是主防线**，catch 只保证异常不传播到「继续上局」按钮，不靠它掩盖漏检；
3. UI 流程不变：corrupt 仍走既有「存档已损坏无法读取，是否开始新游戏？」弹窗，**取消则坏档原样保留、可再次触发提示，确定（玩家确认）后才新开对局覆盖旧档**。

### 3. 新增回归（项目 Node 测试第 21 组）

- 反例（真实过 A 流程生成的 matchEnd 档，仅改单字段；要求校验器**不抛异常**且首次 load 即 corrupt）：缺 order、order=null、order 为对象、为字符串、长度 3、长度 5、座位重复、含越界座位、handResult=null、matchWinner 与 winTeam 矛盾；
- 正向：合法 matchEnd（真实引擎过 A）、真实 handEnd 继续、真实局面采集的单贡/双贡每个 give/return 中途存档均可加载，贡还完成回到出牌且状态合法。

### 4. v1.2.2 验证结果（本次真实执行）

| 验证 | 命令 / 产物 | 结果 |
| --- | --- | --- |
| 项目 Node 测试 | `node test/run-tests.js` | ✅ 最终一轮 6739 断言通过 / 0 失败（120 场/1272 局；进贡✓ 抗贡✓ 卡 A✓；断言数随随机局数每轮波动，返修各轮在 6089–6739 之间） |
| 验收方整场结束档脚本 | `v1.2.1-matchend-guard-20261011.cjs`（真实引擎跑到 matchEnd；内存存储；3 例） | ✅ **3/3**，退出码 0（修复前 1/3，两反例抛 TypeError）；产物 `test/v1.2.2-matchend-guard-evidence/整场结束损坏档复现.json` |
| 独立规则复测 | `规则运行复现.cjs`（26 例） | ✅ **26/26**，0 不符；同目录 `独立规则复测.json` |
| 浏览器隔离验收（CDP） | `node test/browser-verify-v122.js`（1366×768 × file/http） | ✅ file **16/0**、http **16/0**；异常 0、外链 0、失败请求 0；6 张截图 + `浏览器整场结束档验收.json` |

浏览器覆盖：合法 matchEnd 档点继续直接恢复「整场结束」遮罩（胜方与最终级数正常）；缺 order 坏档点继续弹损坏提示、停在首页、无页面异常；取消后坏档未删除、再次继续仍提示；玩家点确定后新开对局进入牌桌、新档为正常 play 档。唯一 console 记录仍为 headless 自动请求 `/favicon.ico` 的 404，与功能无关。验收方脚本仅输出 JSON，未向发布目录写入任何 fixture。

### 5. v1.2.2 交付物（绝对路径）

- 发布目录：`/Users/chentao/guandan/dist/单机掼蛋/`
- 新版 ZIP：`/Users/chentao/guandan/dist/guandan-v1.2.2.zip`（SHA-256 `2b60c8195d68aa25511c611b8b47fd03650c5734ac53585a1247fb3fbe1463e9`；11 个运行文件源/dist/ZIP 三方哈希逐一一致；ZIP 内中文文件名均带 UTF-8 EFS 位）
- 历史版本（保留）：`guandan-v1.2.1.zip`、`guandan-v1.2.zip`、`guandan-v1.1.zip`、`guandan-v1.0.zip`
- 证据目录：`/Users/chentao/guandan/test/v1.2.2-matchend-guard-evidence/`（2 个验收方 JSON、1 个浏览器 JSON、6 张 PNG）
- 版本单一来源：`js/version.js` 的 `GD.VERSION = "1.2.2"`；首页版本号、README、发布目录、ZIP 命名一致。

### 6. 未测试平台（沿用）

浏览器验证为 headless Chrome + CDP 合成鼠标事件，**不等同真机测试**；未在真实 Windows / 手机人工验收，未做 Firefox/Safari/Edge 与竖屏；无音效。

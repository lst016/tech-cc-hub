# 08_高质量SQL样例库

## 1. 文档定位

本文件沉淀成熟需求的**拆解模板**，用于复用分析思路，不作为字段事实来源。

使用原则：

1. 先重新判断需求目标、时间范围、输出粒度和默认口径，再参考模板。
2. 表名、字段仍以 `10_字段级数据字典.md` 和对应模块单表说明为准；主字典缺字段时再查 `12_旧数据字典补充.md`。
3. 所有物理表必须带库名；ODS 默认 `hsmj_ods`。
4. 最外层必须显式 `LIMIT`。
5. 不为套样例而跳过 DWS/ADS 优先判断。

---

## 2. 留存类模板

### 2.1 新注册用户次留 / N 留

**适用场景**：统计某时间段新注册用户在注册后第 N 天是否登录，可按付费标记、渠道、活动人群等拆分。

**核心表**：
- 新用户：`hsmj_ods.user_info`
- 登录：`hsmj_ods.app_login_log`
- 付费标记可选：`hsmj_ods.charge_order_info`

**拆解步骤**：
1. 定义注册窗口内的新用户 `new_users`。
2. 如需付费分层，定义注册当日 / 注册 N 日内付费用户。
3. 给新用户打分层标记。
4. 用登录表判断注册后第 N 天是否登录。
5. 按注册日 + 分层字段聚合人数和留存率。

**SQL 骨架**：

```sql
WITH
new_users AS (
  SELECT user_id, DATE(reg_date) AS reg_date
  FROM hsmj_ods.user_info
  WHERE reg_date >= '${start_time}' AND reg_date < '${end_time}'
),
retention AS (
  SELECT
    u.reg_date,
    u.user_id,
    MAX(CASE WHEN l.user_id IS NOT NULL THEN 1 ELSE 0 END) AS retained
  FROM new_users u
  LEFT JOIN hsmj_ods.app_login_log l
    ON l.user_id = u.user_id
   AND DATE(l.login_date) = DATE_ADD(u.reg_date, INTERVAL ${n_day} DAY)
  GROUP BY u.reg_date, u.user_id
)
SELECT
  reg_date,
  COUNT(*) AS new_users,
  SUM(retained) AS retained_users,
  ROUND(SUM(retained) * 1.0 / NULLIF(COUNT(*), 0), 4) AS retention_rate
FROM retention
GROUP BY reg_date
ORDER BY reg_date
LIMIT 1000;
```

**注意点**：
- 次留 = 注册日 + 1 天；三留 = +2；四留 = +3。
- 付费玩家定义是可替换条件，需按用户题意确认。

### 2.2 某游戏 D0 → D1 游玩留存

**适用场景**：看某游戏 D0 游玩用户第二天是否继续游玩。

**核心表**：
- 汇总优先：`hsmj_dws.dws_user_game_total_di`
- 若需要局级过程字段才用：`hsmj_ods.slot_main_log` / `hsmj_ods.fish_game_log`

**拆解步骤**：
1. 定义每日该游戏去重游玩用户。
2. 自连接判断次日是否也游玩。
3. 按 D0 日期输出 D0 人数、D1 人数、留存率。

**注意点**：
- 如果需求是“金币游戏整体留存”，优先在 DWS 表按 `game_type in (1,2,3)` 定义用户行为。
- 单游戏、金币游戏整体、多游戏合并需先区分。

**推荐交付形式**：当按日期输出多个游戏的每日人数与次留时，先判断合并宽度；如果宽表可能导致标题、数字、日期或百分比换行，必须拆成“每个游戏一张窄表”，例如分别输出無雙呂布表和奢華表；同时绘制每日人数趋势图和次留率趋势图。数字、日期、百分比保持单行显示，复制表格工具栏放在表格上方，不得覆盖表头。

---

## 3. 玩分类模板

### 3.1 一段时间玩家 / 房间 / 游戏维度玩分

**适用场景**：总玩分、总赢分、日均玩分、玩家玩了哪些游戏、按房间/游戏聚合。

**当前推荐表**：
- `hsmj_dws.dws_user_game_total_di`

**原因**：该表是每日每个玩家在各游戏、各房间的汇总记录；一个玩家在一个游戏、一个房间、一天内只有一条汇总记录。表内含 `game_type`，多数汇总需求不需要再连 `games`。

**SQL 骨架**：

```sql
WITH
base_users AS (
  SELECT user_id
  FROM hsmj_ods.user_info
  WHERE vip_type = 96
    AND (account_type & 1024) = 0
    AND (account_type & 4096) = 0
),
detail AS (
  SELECT
    d.user_id,
    d.log_date,
    d.game_id,
    d.room_type,
    SUM(d.play_money) AS play_money,
    SUM(d.main_win) AS main_win,
    SUM(d.play_num) AS play_num
  FROM hsmj_dws.dws_user_game_total_di d
  JOIN base_users u ON u.user_id = d.user_id
  WHERE d.log_date >= '${start_time}' AND d.log_date < '${end_time}'
    AND d.game_type IN (1,2,3)
  GROUP BY d.user_id, d.log_date, d.game_id, d.room_type
)
SELECT ...
FROM detail
LIMIT 1000;
```

**可替换维度**：`user_id`、`log_date`、`game_id`、`room_type`。

**注意点**：
- `room_type` 表示房间类型；用户说“分房间统计”“拆分房间类型”“分 A/B/C 房间”时默认用该字段。
- `play_num` 表示消耗玩分局数；用户说“游戏局数”时默认用该字段。
- 活动分析如需排除指定游戏，按口径加 `game_id not in (...)`。
- 只有需要控制字段、特殊卡、buy feature、局级过程时，才使用明细表。

### 3.2 活动前后玩分变化

**适用场景**：比较活动前后玩家游戏行为变化。

**拆解步骤**：
1. 定义活动用户集。
2. 定义活动前窗口和活动后窗口。
3. 用 `hsmj_dws.dws_user_game_total_di` 分窗口聚合玩分 / 赢分 / 活跃天数。
4. 输出前后差值或提升比例。

**注意点**：
- 先确认活动用户来源：参与、曝光、点击，还是外部给定名单。
- 如果只给活动名称但没有活动 ID / 时间，需要先确认。

---

## 4. 充值类模板

### 4.1 本月充值提升

**适用场景**：用户问“本月充值提升了多少”，未说明对比窗口。

**默认理解**：环比上月。

**核心表**：`hsmj_ods.charge_order_info`

**关键口径**：
- 时间字段：`log_time`
- 金额字段：`infull_rmb`
- 默认过滤：`infull_rmb > 0`
- 默认不加：`refund_flag = 0`

**输出**：本月充值金额、上月充值金额、提升金额、提升比例。

---

## 5. 收赠礼 / 商家交易模板

### 5.1 每日买分、卖分、净值

**适用场景**：统计玩家与商家之间的买分 / 卖分 / 收赠礼金额。

**核心表**：
- 交易：`hsmj_ods.transaction_log`
- 商家名单：`hsmj_ods.bs_user_id`

**关键口径**：
- 成功交易：`trans_state = 44`
- 时间字段：`operate_date`
- 买分 / 收礼：玩家为 `recv_id`，商家为 `send_id`
- 卖分 / 赠礼：玩家为 `send_id`，商家为 `recv_id`
- 买分转台币 = 收礼金额 / 130000
- 卖分转台币 = 赠礼金额 / 140000
- 净值台币 = (买分金额 - 卖分金额) / 140000

**SQL 骨架**：

```sql
WITH
bs AS (
  SELECT DISTINCT user_id FROM hsmj_ods.bs_user_id
),
recv_daily AS (...),
send_daily AS (...),
date_union AS (...)
SELECT ...
FROM date_union d
LEFT JOIN recv_daily r ON r.dt = d.dt
LEFT JOIN send_daily s ON s.dt = d.dt
ORDER BY d.dt
LIMIT 1000;
```

**注意点**：
- 不统计玩家与玩家互转。
- 金币流水不等于充值，也不等于商家交易。

---

## 6. 推广 / 投放模板

### 6.1 广告归因到注册用户

**核心表**：`hsmj_ods.advertise_compaign_info`

**适用场景**：已注册用户的广告来源、媒体渠道、广告系列、素材、成本、质量等级。

**关键字段**：`user_id`、`media_source`、`compaign`、`click_time`、`install_time`、`orig_cost`、`cost_cents_usd`、`compaign_level`、`ad_group`。

### 6.2 广告归因到安装设备

**核心表**：`hsmj_ods.advertise_compaign_mac`

**适用场景**：安装层广告来源分析，可能没有注册、没有 `user_id`。

**关键字段**：`my_idfa`、`media_source`、`compaign`、`click_time`、`install_time`、`cost_cents_usd`、`retarget_type`、`log_date`。

---

## 7. 后续沉淀要求

新增样例时优先写：适用场景、核心表、拆解步骤、必须保留的口径、精简 SQL 骨架、注意点。

不要堆整段长 SQL，除非该 SQL 本身是不可拆的成熟标准模板。

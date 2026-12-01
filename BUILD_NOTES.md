# Token Radar — BUILD_NOTES

## 构建经过
- 2026-11-28 01:43–02:25 由 ZCode（GLM-5.3-Flash）构建，约 42 分钟后死于 BigModel 1308 五小时上限，
  未及写本文档；收尾验证由助理于同日凌晨直接完成（不耗 ZCode 额度）。
- 构建会话：`~/workspace/token_radar/`（ZCode sqlite 会话，目录为该路径，见 `~/.zcode/cli/db/db.sqlite`）。

## 产物清单（`repo/`）
- `main.ts` — 入口（Node 22，仅标准库）：读密封快照，写出 `board.json` / `data.js` / `dashboard/` / `screenshots/` / `dossier.json`
- `lib/model.ts` — 评分模型；`vendor/makefun-board.ts` — 本赛官方 kit 的 vendor（勿用他赛版本）
- `dashboard/` — 离线仪表盘（index.html + app.css + app.js，零网络请求）
- `board.json` — 位于 `out/`：这是 main.ts 的输出目录约定（见 main.ts 头注释），不是缺失。
  结构：`{model, method, snapshot, counts, rows}`，rows 为 192 条
- `screenshots/` — 3 张 PNG（排行榜 / 协议详情 / 筛选视图），各约 228–243 KB
- `README.md` — 含 make.fun 三行徽章（token-radar-01 / 仓库 token-radar / 账号 Qzimoo）
- `.makefun/owner.json` — 与 turkey 赛同账号钱包
- `LICENSE`（MIT）、`.gitignore`

## 数字
- 快照：DefiLlama 2026-11-14，758 个协议（TVL ≥ $5M），sha256 `42a71213…9184393`
- 榜单：192 行（watchlist 40 / off-list 19 / early 133），另有 150 个无代币协议按规则搁置
- 模型 `peer-median-1`：implied_value_usd = tvl_usd × 同类已发币协议 FDV/TVL 中位数（类目→行业→全体）
  × growth × maturity；每行含点估计、上下区间与 farm 步骤
- 榜首：Steakhouse Financial（隐含 $460M）、Sentora Curator（$448M）、Polymarket International（$404M）
- 每行均含 `implied_value_usd`、`implied_low_usd`、`implied_high_usd`、`farm`、`farm_steps`，已逐行核查

## 确定性自测（助理实测，2026-11-28 凌晨）
- `MAKEFUN_OUTPUT_DIR=/tmp/radar_run1 node main.ts --input ../kit/token-radar-01-kit/input/snapshot.json`
- 同命令第二次写 `/tmp/radar_run2`，`diff -r` 两目录**逐字节一致**，确定性通过
- 另与仓库内 `repo/out/` 对比亦完全一致（提交的产物可由仓库复现）
- board.json sha256：`125fd3494a12da85ad31c56171bd8acfb6d7fa30e0f5ee987832dae1a07539c2`
- dossier.json sha256：`8e16da645014769a164685e709933622b10fad7c640d1d681789c07707f14d1f`
- dossier.json 1,006,799 B（上限 1.5 MiB 内）

## 待办（不在本次构建内）
- 建 GitHub 公开仓库（仓库名 token-radar），上传 repo/ 全部文件；README 徽章与 About 在提交前补齐
- 用 kit CLI 打 transcript bundle（构建会话见上；另需主聊天 Muse 用量导出，见 turkey 赛的现成做法）
- 通过 kit CLI 提交（账号 @plucky-comet-85；每天 ≤5 次、总共 ≤10 次；截止 2026-12-14T10:00Z）

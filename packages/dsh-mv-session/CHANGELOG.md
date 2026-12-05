# Changelog

## v0.2.0 — 2026-12-06

**类型**: fix(两个致命缺陷：看不见新版会话日志 / 单会话模式会搬整个工作区)

在 dsh 0.2.1-rc.5 上实测发现本插件完全不可用，且第二个缺陷具有破坏性。

- **fix(日志文件名硬编码)**: CLI 有 6 处硬编码 `session.jsonl.zstd`。当前 DSH 写的是
  `session.v4.jsonl.zstd`（本机实测三种格式并存：`session.jsonl.zstd` 97 个、
  `session.v3.jsonl.zstd` 237 个、`session.v4.jsonl.zstd` 224 个）。后果是插件对 v3/v4
  存储**完全看不见会话**：`--session` 运行时逐个打印
  `warn: missing log for <sid> (skipping header rewrite)`，却仍然改写 `workspace.json`，
  把注册表与日志的联系切断，且 `--verify` 误报「missing session log」。
  新增 `resolveSessionLog(dir)`：按 `LOG_NAME_CANDIDATES`（新格式优先）探测，再用正则
  兜底未来格式；6 处调用点全部改用它。
- **fix(--session 会移动工作区根目录)**: 原实现只把 `--session` 用于**定位 cwd**，
  之后仍按整个工作区生成计划。源工作区若是用户主目录，计划第一条就是
  `move_dir C:\Users\<name> -> <目标>` 加同名 symlink——即搬走整个用户主目录。
  2026-12-06 已用 dry-run 实证复现。现在 `--session` 进入单会话模式：只重写该会话
  header 的 cwd、只移动该会话目录、用 `attach_to_target` 并入目标记录、用
  `detach_from_source` 从源记录摘除，**绝不移动也不 symlink 工作区根**；源记录保留
  （其他会话仍属于它）。`--from` 的全工作区模式行为不变。
- **feat(单会话模式的新步骤)**: `attach_to_target`（并入目标记录，不删除目标）与
  `detach_from_source`（仅摘除该会话）代替 `merge_workspace_record`（会删除源记录）。
- **验证**: 真实数据 `--session` dry-run 不再出现 `move_dir`/根 symlink，且正确识别
  `session.v4.jsonl.zstd`；`--from` 全工作区模式仍保留 `move_dir`（回归通过）；
  `--verify` 输出 `ok: true`，`session log frames=729 cwd=<新路径>`；
  `--fix-projcache` 补齐缺失的 identity（`was: null`，非覆盖）。
- **教训**: 迁移类工具的「看不见目标」与「做错动作」是两种不同的失败；前者造就了后者
  的隐蔽性——因为界面只报一行 warn，主流程照常改写注册表。

## 0.1.2 (2026-08-28)

事故 DSH-MV-2026-0826-01 整改（R1-R4）：迁移后 projcache 被活进程写回覆盖，
重启后缓存整条丢弃、大日志全量重放超时（signal timed out）。

- R1：`--verify` 将 projcache identity 缺失/不一致（cwd 或 createdAt）从 warning 升级为 problem，ok 必须全对齐
- R2：迁移不再写 projcache；新增幂等子命令 `--fix-projcache`（header 权威对齐 cwd+createdAt + 孤儿清理，
  活进程守卫，停服窗口内执行；`--force` 可覆盖）
- R3：verify 报告最大会话并输出冷读冒烟人工验收项（打开后确认无 "signal timed out"）
- R4：新增回归测试 tests/migrate_projcache_timing.js（模拟活进程写回 → verify 失败 →
  fix 对齐 → 45000 帧冷读冒烟；含活进程拒绝守卫）
- 协议更新：演练 → 实跑 → 停服 → --fix-projcache → 启动 → 冷读冒烟 → 删 symlink → verify

## 0.1.1 (2026-08-25)

发布级文档治理与脱敏。

- 移除 CLI 中硬编码的机器特定 zstd 回退路径（改为仅从 DSH_HOME 派生候选 + CLI 兜底）
- 双语文档：新增英文使用说明书（docs/user-manual.en.md），publishing/marketplace 指南加英文导览
- 脱敏：删除个人任务队列文档，内部机制笔记真实路径/会话 id 占位符化
- 包 README 双语化（README.md + README.zh.md + i18n 一致性记录）

## 0.1.0 (2026-08-25)

首个可发布版本。

- `mv_session` 工具：dry-run / 实跑 / `--verify` 只读闭环校验三合一
- 帧安全 header 重写：只替换第 0 帧、其余帧字节不动；历史塌缩帧日志自动修复；
  写盘前 boot 同款断言自检 + tmp/rename 原子替换
- 迁移全程自动备份；变更前 preflight 预检（坏日志零改动中止）；from/to 同目录守卫
- 目标非空目录默认拒绝，`--merge-dir` 显式合并（先查冲突）
- 支持 `--from`（含 symlink）与 `--session` 定位；自动清理目标处空会话
- 协议：演练 → 实跑 → 重启一次 → 删 symlink → `--verify` 闭环（无需第二次重启）
- 回归测试：帧不变式 + 真实 dsh web boot 验证；边界用例（合并/symlink/无 zstd/守卫/预检）

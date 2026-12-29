# AIA · 本地 AI 对话归档

用一个 Rust 命令行程序保存、查找和导出不同来源的 AI 对话。归档保存在本机 SQLite 中。内置读取器只读本地文件，查询、校验、备份和导出都可以离线运行。

| 插件 | 输入 | 覆盖范围 |
| --- | --- | --- |
| `codex` | Codex CLI 会话目录或单个 rollout 文件 | 普通及 Zstd 压缩 JSONL，消息、工具调用、结果和其他事件 |
| `claude-code` | Claude Code 项目目录或单个 JSONL | 消息、工具块、父消息关系、单独的子代理会话 |
| `chatgpt` | ChatGPT 官方导出的 ZIP、JSON 或解压目录 | 包中提供的会话树、分支、元数据和附件引用 |

手机上的 ChatGPT 会话需要出现在[账号导出](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data)中才可导入。AIA 不会登录账号、抓取云端历史或下载附件。当前发布目标是 Linux CLI。

## 安装

需要 Rust 1.89 以上、Cargo、Git 和 C 编译工具链。SQLite（含 FTS5）和 Zstd 随构建编译。在 Arch Linux 上可用 `sudo pacman -S --needed base-devel git rust` 准备环境。已有 rustup 工具链可直接使用。

```sh
cargo install --locked --git https://github.com/Popeye9869/aia
export PATH="$HOME/.cargo/bin:$PATH"
aia --version
aia init
aia plugins
```

已有源码时，在仓库根目录运行 `cargo install --locked --path .`。只想运行本地构建可用 `cargo build --release --locked`，程序在 `target/release/aia`。

**从 0.1 升级**　先停用旧版定时任务，确认 `aia --version` 对应新程序。可先用 `aia backup before-upgrade.sqlite` 保存旧库。首次写入或 `aia init` 时自动补建索引及文件检查点，原快照编号、正文和来源配置保留。不要混用两个版本写入同一个库。

## 第一次归档

下方以 Codex CLI 为例。第一个参数 `work` 是自定义来源名。每个账号或工作区用不同的名字，避免把多个账号的文件放到同一个来源目录。

```sh
aia add work codex ~/.codex/sessions
aia sync work
aia status
aia list --source work
aia search "STM32 DMA"
aia search "中断" --history
```

按需添加其他来源。省略 `sync` 后的名称可同步全部已注册来源。

```sh
aia add coding claude-code ~/.claude/projects
aia add personal chatgpt ~/Downloads/chatgpt.zip
aia sync
```

- **Codex CLI** 会递归查找 `rollout-*.jsonl` 和 `rollout-*.jsonl.zst`。默认选择同名的普通文件。自定义 CODEX_HOME 或归档日志目录请指定实际路径。
- **Claude Code** 会递归查找 `*.jsonl`。指定会话目录即可，不需要提供项目源码或账号配置。子代理的 `agent-*.jsonl` 单独归档。
- **ChatGPT** 读取 ZIP 中或指定目录顶层的 `conversations*.json`，也可直接指定一个 JSON 文件。支持顶层数组、会话含 `mapping` 的格式。新导出可替换同一路径的旧文件再同步。无须手动解压 ZIP。

没有真实会话也可以用仓库自带的合成样本试用，不影响默认归档。

```sh
cargo build --locked
(
  export AIA_HOME="$(mktemp -d)"
  target/debug/aia add demo chatgpt tests/fixtures/conversations.json
  target/debug/aia sync
  target/debug/aia search 分支
  target/debug/aia show 1
  target/debug/aia verify
)
```

## 浏览和导出

列表和搜索结果的第一列是本地快照编号。默认每个会话显示最近新增的不同快照，`--history` 包含旧版本。搜索按字面子串匹配标题和事件正文，忽略大小写，可直接搜索中文、代码和路径。

```sh
umask 077
aia show 1
aia export 1 --format md > discussion.md
aia export --source work --history > work.jsonl
aia export --history > all.jsonl
```

Markdown 按事件顺序展示，会标出可用的父节点、时间和模型。多个回答分支可能并列出现，请用安全模式查看来自不可信来源的 Markdown。JSONL 每行一个快照，含来源名、插件、原始会话 ID、获取时间、版本、摘要和 `conversation`。其中 `events` 供统一查询，`raw` 保留来源 JSON 值及未知字段。空白、对象键顺序和原文件字节可能变化。要完整恢复 AIA 请使用 SQLite 备份。

## 同步和故障处理

`aia sync` 每次运行一轮。内置插件跳过没有变化的文件，对改动的文件重新解析。已归档内容按来源名、原会话 ID 和内容摘要去重。删除、截断或移走源文件不会删除旧快照。使用 `aia sync work --full` 忽略检查点重扫。Linux 上可按需在用户 crontab 中加入以下示例。

```cron
15 * * * * "$HOME/.cargo/bin/aia" sync work
```

`aia status` 输出 JSONL。状态有 `new`、`running`、`ok`、`partial` 和 `failed`。`last_ok` 是最后一次完整成功的 UTC 时间，`detail` 包含读取会话数、新增快照数、跳过文件数、错误数和最后一个错误。部分成功或失败时退出码为 1。进程被中断后可重新执行同步，写入锁会阻止多个 AIA 进程同时同步同一个库。

- 日志尚未写完时，等写入完成后重试。出错文件不会记为已完成。
- 如果日志目录移动了，用 `aia relocate work /new/path` 更新同一账号的路径，再同步。切换账号请另用 `add`。
- `aia verify` 检查 SQLite 完整性、快照正文摘要、会话身份和索引内容。索引失效可运行 `aia reindex`。正文损坏请从可信备份恢复。

## 数据、备份与恢复

默认数据目录是 `~/.local/share/aia`。可通过 `AIA_HOME` 或优先级更高的 `--home` 改变目录。

| 文件 | 用途 |
| --- | --- |
| `archive.sqlite` | 来源、同步状态、文件检查点、快照和搜索索引 |
| `plugins/` | 自行安装的可执行插件 |
| `writer.lock` | 写入进程互斥锁，文件可在进程结束后保留 |

数据库、备份和导出均为**明文**，对话、工具输出及错误信息可能包含秘密。请使用私有目录和加密存储。只安装可信插件，外部程序拥有当前用户的权限。

```sh
aia backup backup.sqlite
aia --home ./restored restore backup.sqlite
aia --home ./restored verify
aia --home ./restored list
```

备份使用 SQLite 在线备份接口。备份和恢复都先校验临时副本，再写入新位置，拒绝覆盖已有目标。可将备份文件交给 Restic、Borg 或 NAS。备份包含来源路径，外部插件需另行安装。恢复后先核对 `status` 再启用同步。

## 开发

- [插件协议及 Rust 示例](PLUGINS.md)
- [架构决策、格式依据与边界](ARCHITECTURE.md)
- [Apache-2.0 许可证](LICENSE)

```sh
cargo fmt --all -- --check
cargo clippy --locked --all-targets -- -D warnings
cargo test --locked --all-targets
```

测试使用隔离的临时目录和合成数据，包含真实子进程、强制中断、升级、去重、分支、损坏输入和备份恢复场景。

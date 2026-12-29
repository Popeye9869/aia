# AIA 0.2 架构决策

## 一个 Rust 程序，两个扩展入口

Linux 下的安装单元是 `aia` 可执行文件。Rust 2024、clap、Serde 和 rusqlite 分别承担程序实现、命令行解析、结构化数据及 SQLite 访问。随程序编译 SQLite 可以确保 FTS5 与 trigram 分词器可用。构建时间和二进制体积会相应增加。

| 模块 | 职责 |
| --- | --- |
| [main](src/main.rs)、[render](src/render.rs) | CLI、数据目录、写入锁、终端与导出格式 |
| [adapters](src/adapters/mod.rs) | 注册和发现插件、描述能力、枚举输入并交付会话 |
| [sync](src/sync.rs) | 调度、文件检查点、重试边界、来源状态和错误隔离 |
| [model](src/model.rs) | 通用会话、事件、快照和兼容 0.1 的正文编码 |
| [archive](src/archive.rs)、[search](src/search.rs) | 事务、内容去重、索引、查询、校验与备份 |

内置读取器各自实现 `Adapter`，共享通用文件和 JSONL 工具，不相互调用。外部程序经 [external](src/adapters/external.rs) 适配相同接口。新来源可直接安装进程插件，使用[协议 v1](PLUGINS.md)，无须更改核心或现有插件。插件返回的会话与单条错误均通过同一个回调交付。普通读取失败、部分成功、协议版本不匹配及进程超时只影响相关输入或来源。外部进程没有权限沙箱，内置读取器在主进程中运行。

## 存储与同步

1. 来源名绑定插件和路径。为每个账号单独注册来源。会话身份为来源名与原会话 ID 的组合。
2. 协议 v1 将事件按顺序保留，允许父事件 ID、模型、时间和额外字段。原始 JSON 值单独放入 `raw`。正文中的对象键递归排序，事件数组保序。SHA-256 覆盖正文的 UTF-8 字节。唯一约束为来源名、原会话 ID 和摘要。
3. 按文件导入，在达到 64 条会话或约 2 MiB 编码正文与索引文本后提交一批。单个大记录可以超过此阈值。正文与搜索索引同事务写入。坏记录不会撤销其他已提交的批次。
4. 内置插件用版本号、设备号、inode、大小和纳秒级 mtime、ctime 判断文件是否改变。全部记录提交且读前读后文件标记一致，才保存该文件的检查点。重放由数据库约束去重。在元数据不可靠的文件系统上应定期用 `--full` 扫描。外部插件自行决定扫描范围。
5. 任何来源错误都会阻止该来源更新 `last_ok`。系统从不根据缺失输入推断删除。默认查询每个会话编号最大的一条快照，重新见到已保存的内容不会创建快照或改变排序。这是归档视图，不能用于判断源平台当前版本或删除状态。

只读命令不会启动插件或升级数据库。0.1 数据库的 `user_version` 为 0，首次写入用单个事务添加检查点和索引，随后设置为 2。保留原始快照、编号及摘要。测试固定了旧版两个读取器的样本摘要，并覆盖数据库升级和重放。不同解析器对内容的呈现方式或极端数字的编码仍可能导致新的不同快照。

## 检索与恢复

搜索索引包含标题和事件正文的 Unicode 大小写折叠文本。至少三个字符的查询使用 SQLite FTS5 trigram 短语筛选，短查询用 `instr` 扫描折叠文本。再逐事件确认原文命中，避免把跨消息边界的连接误报为一次命中。用户输入按字面量处理。旧库无索引时可直接扫描原始记录。索引允许从快照重建。

程序用本地文件锁串行化写入。SQLite Backup API 将一致副本写入目标目录下的临时文件，校验后以不覆盖的方式发布。校验可以发现常见物理损坏、正文摘要不一致、孤立快照和索引内容不一致。它不能证明历史完整、验证备份来源身份或防止有权限的修改者重算摘要。

## 格式依据和边界

- Codex CLI 的 [rollout 测试](https://github.com/openai/codex/blob/main/codex-rs/rollout/src/recorder_tests.rs)和[压缩处理](https://github.com/openai/codex/blob/main/codex-rs/rollout/src/compression.rs)展示了 `session_meta`、`response_item` 和普通文件优先规则。工具调用及其他未知事件以 JSON 文本保留。不同事件可能描述同一条消息。
- Claude Code 的[会话存储说明](https://code.claude.com/docs/en/how-claude-code-works)和 [SubagentStop](https://code.claude.com/docs/en/hooks#subagentstop) 说明项目 JSONL 和子代理路径。当前读取带 `sessionId` 的记录，解析字符串或数组形式的消息内容。遇到多个会话 ID 时按匹配的文件名识别分叉，无法判定则报错。
- ChatGPT 的[官方导出说明](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data)提供获取方式。实际 JSON 结构以[已测样本](tests/fixtures/conversations.json)为准。按输入映射枚举所有节点，不只沿当前分支读取。ZIP 仅读取会话分片，不在磁盘提取条目。
- 测试数据为合成样本，不含私人聊天。不同客户端和服务版本可能改变格式。单个 Agent 日志或一棵会话树需要能放入内存。修改长日志会再次保存完整快照。下一步可评估事件级去重、附件内容寻址和更多独立来源。当前没有账号在线同步、附件抓取、跨设备服务或内建加密。

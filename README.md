# AIA · 本地 AI 对话归档

Linux 命令行工具，Python 3.10+，运行时只用标准库和 SQLite。内置读取器只读取指定的本地文件，无需登录、联网或调用模型。Apache-2.0 许可。

## 安装和第一次归档

在 Arch Linux 上准备好 git、python 和 python-pip。以下命令使用独立虚拟环境。

```sh
git clone https://github.com/Popeye9869/aia.git
cd aia
python -m venv .venv
source .venv/bin/activate
python -m pip install .
aia init
aia plugins
```

按实际情况选择来源。每个账号或工作区使用唯一且稳定的名字，避免将不同账号的导出混到一个目录。

```sh
aia add work codex ~/.codex/sessions
aia add personal chatgpt ~/Downloads/chatgpt/conversations.json
aia sync
aia status
aia list
aia search "STM32 DMA"
aia search "中断" --source work --history
```

第一列是本地快照编号。将下方的 1 换成查询结果中的编号。重定向前设置权限，避免其他本地用户读到导出。

```sh
umask 077
aia show 1
aia export 1 --format md > discussion.md
aia export --history > all.jsonl
aia verify
```

- **Codex CLI** 支持单个 rollout JSONL 或递归扫描目录下的 `rollout-*.jsonl`。首行需有 `session_meta.payload.id`，后续解析消息并保留工具调用、输出和其他事件。不同事件可能重复描述同一条消息。末行未写完时跳过该文件，写完后再次运行 `aia sync work`。自定义 CODEX_HOME 或归档目录请显式指定。
- **ChatGPT** 从[官方导出](https://help.openai.com/en/articles/7260999-how-do-i-export-my-chatgpt-history-and-data)解压后指定 JSON 文件或含 `conversations*.json` 的目录。支持顶层数组、每个会话含 mapping 的格式。手机会话仅在导出包含它时可见。更新时将同一账号的新文件放回原路径再同步。没有实时云同步、ZIP 解析或附件下载。
- Markdown 按输入节点顺序展开，标明父节点，可能包含多个回答分支。JSONL 每行一个快照，含来源实例、原 ID、时间、插件版本、摘要和 conversation，后者包含结构化 events 和原始 JSON 值 raw。保留未知字段，空白和键顺序可能改变。请用安全模式查看不可信 Markdown。

## 持续运行与恢复

默认目录为 `~/.local/share/aia`，可用环境变量 `AIA_HOME` 指定。数据库 `archive.sqlite` 含来源路径、同步状态和明文对话。日志、工具输出和插件错误都可能包含秘密。使用私有目录、加密磁盘及加密备份，避免上传数据库和导出文件。

可用 crontab 定时重扫，例如每小时同步 work，将路径改为实际安装位置。避免多个任务同时同步同一来源。

```cron
15 * * * * flock -n "$HOME/.aia.lock" "$HOME/aia/.venv/bin/aia" sync work
```

状态包括 new、running、ok、partial、failed。last_ok 为上次完整成功的 UTC 时间，detail 显示读取、新增、错误数量及最后错误。部分成功或失败时退出码为 1。强制停止可能留下 running，确认进程已退出后重新同步即可。源文件消失不会清理旧快照。

使用 SQLite 在线备份生成独立文件，目标必须不存在。可将其交给 Restic 或 Borg。以下命令在新目录演练恢复，保留现有归档。

```sh
aia backup backup.sqlite
restore=$(mktemp -d)
install -m 600 backup.sqlite "$restore/archive.sqlite"
AIA_HOME="$restore" aia verify
AIA_HOME="$restore" aia list
```

恢复后可将 AIA_HOME 指向新目录。备份包含来源配置，重新同步前检查路径并另行安装可信插件。verify 检查数据库结构、SQLite 完整性和快照正文 SHA-256，不能证明来源完整或抵御恶意篡改。JSONL 用于外部读取，原生恢复使用数据库备份。

## 设计与开发

核心 `archive.py` 负责存储和查询，`plugins.py` 负责发现、协议和调度，CLI 组合两者。内置模块通过包扫描发现，第三方使用[进程插件协议](PLUGINS.md)。单个插件异常会记录到对应来源，其他来源继续执行。

每次同步全量读取，按来源名、原始会话 ID 和规范化内容摘要去重。逐会话提交后才更新完成状态。默认显示最近新增的不同快照，回滚到已见内容不会改变排序。用 `--history` 查旧版本。持续增长的长日志会多次存储完整内容。中文、代码和路径使用大小写折叠后的字面子串扫描标题和事件正文，耗时随数据量增加。大文件需能装入内存。后续优先考虑文件游标、事件去重、搜索索引和更多来源。

在仓库根目录运行 `python -m unittest discover -s tests -v`。测试使用合成样本和临时目录，覆盖账号隔离、分支、重复同步、截断重试、外部插件、离线读取及恢复。格式参考 [Codex 协议模型](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/models.rs)，上游格式变动可能需要更新适配器。

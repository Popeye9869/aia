# 来源插件协议 v1

AIA 直接执行用户安装的程序，通过命令行和 UTF-8 JSON 交换数据。插件可以独立发布和升级，不需要链接 AIA、访问数据库或修改内置读取器。

## 用 Rust 示例接入

[examples/demo.rs](examples/demo.rs) 把一个 UTF-8 文本文件归档为会话。它只依赖 `serde_json`。在仓库根目录运行以下命令，临时归档和真实数据相互独立。

```sh
cargo build --locked --bin aia --example demo
(
  export AIA_HOME="$(mktemp -d)"
  target/debug/aia init
  install -m 700 target/debug/examples/demo "$AIA_HOME/plugins/demo"
  echo '第一次归档' > "$AIA_HOME/note.txt"
  target/debug/aia plugins
  target/debug/aia add notes demo "$AIA_HOME/note.txt"
  target/debug/aia sync notes
  echo '修订后的归档' > "$AIA_HOME/note.txt"
  target/debug/aia sync notes
  target/debug/aia search 归档 --history
  target/debug/aia verify
)
```

插件标识为可执行文件名，内置同名插件优先。隐藏文件和没有执行权限的文件会被忽略。更新时替换同名程序，停用时移出插件目录。旧归档仍可离线查看，再次同步对应来源时会提示插件缺失。

## 两次调用

### 1. `demo info`

标准输出一个 JSON 对象，大小不超过 64 KiB。必填字段为整数 `protocol` 和非空字符串 `version`、`scope`。请在 scope 中说明支持的输入、历史范围、同步及附件限制。协议版本不兼容时核心跳过该插件。

```json
{"protocol":1,"version":"1.0","scope":"单个 UTF-8 文本文件"}
```

### 2. `demo scan /absolute/path`

第二个参数为注册来源时给出的绝对路径。可以是文件、目录或插件自己的配置文件。核心不会为外部插件推断文件检查点，每次同步均调用 scan。请勿在参数、输出或错误信息中包含认证材料。

标准输出为 JSONL。每行一个完整会话或可恢复错误。允许空输出。

```jsonl
{"id":"42","title":"示例","events":[{"id":"a","role":"user","text":"你好"},{"id":"b","parent":"a","role":"assistant","text":"你好！"}],"raw":{"original":"原始值"}}
{"error":"下一条记录格式不兼容"}
```

| 字段 | 说明 |
| --- | --- |
| `id` | 非空字符串，在同一来源实例内稳定且唯一。子会话需要自己的身份 |
| `title` | 字符串，可搜索 |
| `events` | 有序数组。每个事件必须有字符串 `role` 和 `text`。可扩展 `id`、`parent`、`time`、`model`、工具关联等 |
| `raw` | 必填，任意 JSON 值。尽量保留来源真实提供的记录和未知字段 |
| `error` | 保留给错误行。用字符串说明可操作的原因，其他会话可继续输出 |

核心保存会话和事件的自定义字段。相同输入应输出稳定内容。获取时间和插件版本由核心另存，放在会话正文中会产生额外快照。不同账号请分别注册，避免仅凭平台内部会话 ID 合并。

## 超时、提交和重试

- AIA 不经 shell 启动插件，标准输入关闭。仅向 stdout 输出协议数据，stderr 被丢弃。`--plugin-timeout 30` 可修改单次调用的超时，默认 120 秒。
- stdout 暂存于私有临时文件。只有退出码为 0 才解析。超时或非零退出时，本次调用的输出全部丢弃。
- 如果部分会话可用，输出有效行和错误行，最后退出 0。核心保留有效记录并在状态中报告错误。无效行不阻塞后续有效行。
- 核心会分批提交。协议 v1 没有持久化确认回执，插件退出并不保证数据已入库。重试应可安全重放，不能据此删除原始记录或永久推进不可回退的游标。
- 插件继承环境和当前用户权限。列举插件也会执行 info。该协议提供进程故障隔离，不提供权限沙箱。只运行已审核的插件。

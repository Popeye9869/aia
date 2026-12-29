# 进程插件协议 v1

将可信的可执行文件放在 AIA_HOME 的 plugins 子目录，文件名为插件标识。内置同名模块优先。示例在仓库根目录运行。

```sh
export AIA_HOME=$(mktemp -d)
aia init
install -m 700 examples/demo "$AIA_HOME/plugins/demo"
echo '第一次归档' > "$AIA_HOME/note.txt"
aia plugins
aia add notes demo "$AIA_HOME/note.txt"
aia sync notes
aia search 归档
```

示例使用临时目录，完成后在新终端回到原配置。更新时替换同名文件，停用时移出目录。旧快照仍可浏览，已注册的来源同步时会报告缺失。

核心直接调用程序，不经过 shell，标准输入关闭。两种调用均要求 120 秒内以 0 退出，stdout 使用 UTF-8。程序拥有当前用户权限并继承环境，进程隔离无法限制文件和网络访问。列举插件也会执行 info，只安装审核过的程序。

1. `demo info` 输出一个 JSON 对象。protocol 必须为 1，version 和 scope 为字符串，说明版本、可见范围和缺失能力。
2. `demo scan /absolute/path` 接收注册的绝对路径。输出 JSONL，每行一个完整会话。可将路径用作本地配置文件。不要输出认证材料。相同输入应返回稳定内容和稳定的字符串 id，避免把扫描时间写入记录。

```json
{"protocol":1,"version":"1.0","scope":"单个纯文本文件"}
```

```jsonl
{"id":"42","title":"示例","events":[{"id":"a","role":"user","text":"你好"},{"id":"b","parent":"a","role":"assistant","text":"你好！"}],"raw":{"original":"原始值"}}
{"error":"另一条记录格式不兼容"}
```

必填字段为非空字符串 id、字符串 title、数组 events 和任意 JSON 值 raw。每个事件至少含字符串 role 和 text，可附加 id、parent、time、model 和自定义字段。源账号由核心依据注册名区分。

可恢复的错误逐行输出 error 并继续，最后退出 0。无记录无错误时可输出空流。整体失败使用非零退出码，本次进程输出会被丢弃。核心缓冲整个进程输出后再逐条验证入库，适合中小批量。诊断可写 stderr，核心不会持久保存 stderr。

# AIA 网页对话导出

[安装油猴脚本](https://raw.githubusercontent.com/Popeye9869/aia/main/browser/aia.user.js) · [查看源码](aia.user.js) · [安装 Rust CLI](../README.md#安装)

只想留一份可读副本，下载 Markdown 即可。要跨平台搜索和保留旧回答，下载 AIA JSON 后用 `aia` 归档。脚本可以独立使用，无需构建、运行服务器或提供 API 密钥。

## 安装与第一次下载

1. 在支持用户脚本的浏览器中安装 [Tampermonkey](https://www.tampermonkey.net/)。在 Chromium 系浏览器中，按扩展提示开启「允许运行用户脚本」并授予目标网站权限。
2. 点击上方安装链接，在脚本管理器中确认安装。如果浏览器只显示源代码，可新建脚本，将 [aia.user.js](aia.user.js) 全文连同顶部的元数据粘贴进去，保存后刷新对话页。
3. 打开自己有权查看的对话，等回答生成完毕。点击网页右侧的 **导出**，或在油猴菜单中选择 **AIA · 导出对话**。
4. 核对标题、提问和回答。点击某条可展开，取消勾选的消息不会进入文件。标题可直接修改。选择 **AIA JSON** 或 **Markdown**，点击 **下载对话**。
5. 在浏览器下载记录中确认文件。文件名包含时间和站点键，不用聊天原文命名。

Android 需要支持用户脚本的浏览器。可以将下载文件传到 Linux 电脑导入。手机原生 AI 应用中的聊天需要先能在网页上打开。

## 采集范围

| 场景 | 操作与限制 |
| --- | --- |
| 当前对话 | 打开面板时读取当前已渲染的消息。新回答出现、切换对话或展开折叠部分后，点击 **重新读取** 再核对。 |
| 长对话 | 点击 **扫描长对话**。脚本滚到末尾再逐步向上，尝试拼接有交集的消息，完成或取消后尽量恢复位置。网站可能因此正常加载更早的消息。请核对第一条、最后一条和总数。 |
| 手动摘录 | 自动识别不完整时点击 **手动摘录**，在网页上选中文字，再点击 **提问** 或 **回答**。重复操作可保留顺序。切换模式或关闭面板前请先下载或加入清单。 |
| 多段对话 | 逐段 **加入清单**。同一标签页内切换对话后重新读取，再添加下一段。打开 **导出清单**，点击标题复核正文，按需移除，最后合并下载。 |
| 侧栏历史 | 打开网站的历史侧栏并滚动到要导出的范围。在面板点 **侧栏历史**，勾选找到的会话，点 **读取并加入清单**。允许弹窗并保留原标签页。完成后点 **返回清单** 下载。 |

**清单只在当前页面的内存中保存。** 关闭面板后仍可访问。刷新、关闭标签页、切换账号或跳转到会重新加载页面的链接前，请先下载。清单中的内容取自加入时的预览，后续勾选或编辑不会回写已加入的条目。

侧栏批量读取只处理当前侧栏里已渲染、能识别出会话编号的同源普通链接。脚本不会自动点击网页控件、枚举未展示的会话或请求私有历史接口。只有按钮、未展开的分页、虚拟列表中已卸载的链接以及需要额外参数的地址可能无法使用。此时可手动打开会话并下载。

批量操作复用一个临时标签页，依次打开选中链接的路径，等待双方消息稳定后放入清单。它不会为每段对话运行长对话扫描。单段超时会标出，跳到登录页、失去访问权限或用户中止时会停止。已读出的记录仍可下载。只出现一方的对话可单独打开导出。打开会话可能更新网站的已读或最近访问状态。

## 站点

以下为独立适配规则。不同站点的入口、移动版、分享页和实验布局可能不一致，侧栏批量功能尤其依赖网站是否提供标准链接。

| 网站 | 站点键 | 主要页面标记 |
| --- | --- | --- |
| [DeepSeek](https://chat.deepseek.com/) | `deepseek` | `ds-message`、`ds-markdown` |
| [豆包](https://www.doubao.com/chat/) | `doubao` | `send_message`、`receive_message`、`data-message-id` |
| [Kimi](https://www.kimi.com/) | `kimi` | `segment-user`、`segment-assistant`，兼容 Moonshot 旧域名 |
| [千问](https://www.qianwen.com/) | `qianwen` | 问题卡片和 `qk-markdown`，兼容通义入口 |
| [Qwen](https://chat.qwen.ai/) | `qwen` | `qwen-chat-message-user`、`qwen-chat-message-assistant` |
| [腾讯元宝](https://yuanbao.tencent.com/) | `yuanbao` | `agent-chat__bubble` 的用户和 AI 消息 |
| [智谱清言](https://chatglm.cn/) / [AgentMore](https://agentmore.chatglm.cn/) | `chatglm` | 新版消息行、旧版问题和回答容器 |
| [Z.ai](https://chat.z.ai/) | `zai` | `user-message`、`chat-assistant` |
| [文心](https://wenxin.baidu.com/) | `wenxin` | 问答气泡和搜索页，包含原文心一言入口 |
| [百度文心助手](https://chat.baidu.com/) | `baidu` | 问题气泡、回答容器、`cosd-markdown` |
| [讯飞星火](https://xinghuo.xfyun.cn/desk) | `xinghuo` | `content_user`、`content_gpt` |
| [腾讯 ima](https://ima.qq.com/) | `ima` | 用户气泡、AI 回答区 |
| [商量](https://chat.sensetime.com/) | `sensetime` | `PopUser`、`PopAI` |
| [MiniMax](https://agent.minimax.cn/) | `minimax` | 用户文本、助手正文和 `matrix-markdown` |
| [纳米 Work](https://work.n.cn/) | `nami` | 文字问题、回答气泡和对话内 Markdown |
| [秘塔 AI 搜索](https://metaso.cn/) | `metaso` | 搜索问题和结果区正文 |

自动化测试使用[合成样本](tests/sites.mjs)，没有用上述站点的私人账号逐一验证登录后页面。样本通过表示已知页面标记能被解析，不能保证所有账号和版本都有相同的结构。遇到漏读可以提交不含私人消息、密钥或真实编号的最小 DOM 样例。

## 导入与重试

Rust CLI 0.3 起提供 `web` 插件。每个账号用独立的目录和来源名。例如先在电脑上创建目录，再将 AIA JSON 下载或复制进去。

```sh
mkdir -p -m 700 "$HOME/Downloads/aia-personal"
```

```sh
aia add personal-web web "$HOME/Downloads/aia-personal"
aia sync personal-web
aia list --source personal-web
aia search "Rust" --source personal-web --history
aia status
aia verify
```

- 后续只需 `aia sync personal-web`。只读目录顶层的 `aia-*.json`，也可以在 `add` 时指定单个文件。Markdown 仅用于阅读。
- 身份由来源名、站点键、会话编号共同确定。相同内容重复下载只归档一次。标题、消息或采集范围改变会保留新快照。如果新快照只有节选，可用 `aia list --history` 找回早期版本。
- 如果页面缺少可靠的会话编号，脚本会提示并使用临时编号。重新加载后可能保存成另一段会话。为防止误合并，不按标题或首句猜测身份。
- 文件损坏或格式不支持时查看 `status`，修复文件再同步。格式正确的批量文件中，单个无效会话不阻止其他会话导入。`sync` 成功仅说明文件导入成功。
- 网页正文和下载文件可能含有私密信息。JSON、Markdown、数据库和备份均为明文。使用私有目录和加密存储，阅读来自他人的 Markdown 时请关闭 HTML 和远程资源加载。

## 隐私与保真度

脚本只匹配列出的 HTTPS 站点及相应旧入口。只申请油猴菜单命令权限，无第三方脚本依赖，不读取 Cookie、浏览器存储或请求头，不上传聊天内容。普通预览从页面读取。滚动和打开历史链接会触发网站自身的正常加载。

脚本保留实际识别出的文字、代码、列表、表格和部分公式，尽量保留页面提供的消息编号和时间。链接保留显示文字，图片只可能留下文字标记。不会提取页面 HTML、隐藏链接地址、附件二进制、未显示的分支或被删除的内容。对话中本来就有的秘密、网址和代码会原样出现在正文里。

## 开发与验证

油猴脚本本身无需 npm。新增来源时在 `aia.user.js` 顶部添加精确的 `@match`，在 `providers` 注册站点键、域名、路由和两类消息容器，按需添加正文选择器。在 [sites.mjs](tests/sites.mjs) 增加脱敏的问答结构即可测试。浏览器侧不要通过序号奇偶推断发言人。

[网页样例](../tests/fixtures/aia-web.json) 与 [Rust web 读取器](../src/adapters/web.rs) 共用 `aia.web.v1`。文件顶层包含 `format`、`exported_at` 和非空 `conversations` 数组。每个会话有 `provider`、`id`、`title`、`scope` 和非空 `messages`，脚本还写入 `host`。站点键使用小写 ASCII 字母、数字和连字符。`scope` 为 `page`、`scroll` 或 `selection`。消息至少包含 `role` 和 `text`。导出时间不进入会话摘要，额外的会话字段保留在 `raw` 中。

从仓库根目录运行测试。需要 Node.js 20 或更新版本和 Playwright 所需的浏览器依赖。若使用自定义 Cargo 输出路径，请设置 `AIA_BIN` 为 CLI 的绝对路径。

```sh
cargo build --locked
cargo test --locked --all-targets
cd browser
npm ci
npx playwright install chromium firefox
npm test
BROWSER=firefox npm test
```

测试在浏览器里加载合成页面，验证提问和回答的顺序、页面控件过滤、手动摘录、长对话拼接、侧栏读取与中止、实际下载和 Rust 导入恢复。站点规则还参考了公开页面样式及 [Ophel](https://github.com/urzeye/ophel/tree/main/src/adapters)、[VESTI](https://github.com/abraxas914/VESTI/tree/main/frontend/src/lib/core/parser)、[SessionTalk Export](https://github.com/ElaineRosa6/sessiontalk-export/blob/master/src/platforms/chatglm.js) 对页面结构的记录。

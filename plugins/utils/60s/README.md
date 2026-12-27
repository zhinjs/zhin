# @zhin.js/plugin-60s

60s API 聚合插件 —— 基于 [60s](https://github.com/vikiboss/60s) 项目，为 Zhin.js 提供 17 种实用 API 工具。

每个功能同时注册为 **聊天命令** 和 **AI 工具**，支持命令触发和 AI Agent 智能调用。

## 安装

```bash
pnpm exec zhin install @zhin.js/plugin-60s
```

## 配置

在应用目录运行安装命令，会安装依赖并挂载到 主配置 `plugins` 映射，实例名为 `60s`。在 `zhin.config.yml` 的实例节点修改配置：

```yaml
configVersion: 2
plugins:
  60s: "@zhin.js/plugin-60s"
60s:
  apiBase: https://60s.viki.moe # 可选，默认官方地址
```

每个插件实例拥有独立的 API Client。配置更新由当前 generation 的 Client 即时读取，多个实例不会共享或覆盖运行时地址。

## 分层配置（ADR 0050 / 0055）

`apiBase` 只能在全局层修改；启停开关支持适配器、账号与会话四级，可在 Console「功能」区或群内 `功能 关闭 60s`（需开启 `features.selfService.enabled` 且有 `admin` 角色）按群关闭。插件没有主动推送。

## 功能列表

| 命令 | 别名 | 说明 |
|------|------|------|
| `/60s` | 每日早报 | 每日60秒新闻 |
| `/weather <城市>` | 查天气 | 天气查询 |
| `/weibo [数量]` | 微博热搜 | 微博热搜榜 |
| `/zhihu [数量]` | 知乎热榜 | 知乎热榜 |
| `/douyin [数量]` | 抖音热搜 | 抖音热搜榜 |
| `/toutiao [数量]` | 头条热搜 | 头条热搜榜 |
| `/hitokoto [类型]` | 随机一言 | 随机一言 |
| `/moyu` | 摸鱼日历 | 摸鱼日历 |
| `/ip [地址]` | 查IP | IP 地理位置查询 |
| `/bing` | 每日壁纸、必应壁纸 | Bing 每日壁纸 |
| `/gold` | 今日金价 | 今日金价 |
| `/fuel [省份]` | 今日油价 | 今日油价 |
| `/exchange [源] [目标]` | 查汇率 | 货币汇率查询 |
| `/fanyi <文本> [语言]` | 翻译 | 文本翻译 |
| `/history` | 历史上的今天 | 历史上的今天 |
| `/kfc` | 疯狂星期四 | KFC 疯狂星期四文案 |
| `/duanzi` | 讲个段子 | 随机段子 |

账号没有设置指令前缀时，中文说法后面跟空格和别的字也会触发，所以这里没有收「天气」「金价」这类闲聊常用词。

「翻译」后面的字整句翻译；最后写语言代码可以指定译文语言，如 `翻译 你好 ja`。

## AI 工具集成

所有工具均标记了 `tags` 和 `keywords`，支持 Agent 栈的程序化工具过滤（`@zhin.js/ai` `filterTools`）。用户通过自然语言即可触发对应工具，无需记忆命令格式：

- "今天的新闻是什么" → 自动调用 60s 新闻
- "北京天气怎么样" → 自动调用天气查询
- "微博有什么热搜" → 自动调用微博热搜

## API 来源

本插件使用 [60s API](https://60s.viki.moe) 提供的公开接口，感谢 [vikiboss](https://github.com/vikiboss) 的开源项目。

## License

MIT

## Language / 语言

命令说明和执行反馈跟随当前操作语言（简体中文或英文）；用户输入与第三方内容保持原样，不进行自动翻译。语言与时区、权限和实际执行行为独立。参见[官方插件语言说明](../../README.md#语言与内容)。

Command feedback follows the operation language. User input and third-party content remain unchanged. See the [localization guide](../../../docs/en/configuration/localization.md).

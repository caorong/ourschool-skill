# Our School 作业助手（ourschool-skill）

**每天问 AI 一句“孩子今天有什么作业”，不用再逐条翻 App。**

自动汇总 Our School 家长端的作业，按日期和学科整理，标出截止时间；老师写在图片里的要求，也能让 AI 读出来。

<img src="assets/demo.png" width="720" alt="对话示例：问孩子今天有什么作业，AI 按语文、数学、英语列出要求和截止时间">

*图为示例，内容均为虚构。*

- **只读**：不提交作业，不给老师发消息。
- **登录信息存在自己电脑上**：本项目没有服务器，详见[隐私](#隐私)。
- **支持多种 AI 工具**：Claude Code、Codex、Antigravity、DeepSeek Harness、WorkBuddy。

**[三步安装](#新手指南)** · [日常怎么问](#日常怎么问) · [常见问题](#常见问题)

> 非官方个人项目，与 Our School 无隶属或合作关系。请只查询自己账号下孩子的作业。

## 功能

- 按发布日期或截止日期汇总作业，保留老师原文、截止时间及补充说明。
- 下载图片等附件，供支持看图的 AI 读取其中的作业要求。
- 查看未完成或需要订正的作业，按标题关键词搜索。
- 导出 Markdown、HTML 和 JSON；读取失败或日期不明的作业会明确列出。
- 保存登录 session，支持多个孩子切换。

仅支持读取，不提交、发布、删除作业，也不给老师发送消息。

## 新手指南

按顺序做完三步即可，之后每天直接问 AI。需要在**电脑**上使用，手机 App 或网页版聊天无法运行。

### 第 1 步：安装 Node.js

打开 [nodejs.org](https://nodejs.org/)，下载 LTS 版本，一路点“下一步”。已安装的话，确认版本是 22 或更高。

### 第 2 步：把 skill 装到你用的 AI 工具

先打开终端：Mac 按 `Command + 空格`，搜索“终端”；Windows 在开始菜单搜索“PowerShell”。然后按你用的工具，复制对应命令，粘贴后回车。Mac 和 Windows 命令相同。

| 你用的工具 | 安装方式 | 在对话里怎么调用 |
|---|---|---|
| Claude Code | 命令 A | `/ourschool-skill 今天有什么作业` |
| Codex | 命令 B | `$ourschool-skill 今天有什么作业` |
| Antigravity（`agy`） | 命令 B | `/ourschool-skill 今天有什么作业` |
| DeepSeek Harness | 命令 B | `/ourschool-skill 今天有什么作业` |
| WorkBuddy | 在界面中上传，见下方 | 用 ourschool-skill 技能查一下今天的作业 |

**命令 A**：Claude Code

```sh
git clone https://github.com/caorong/ourschool-skill.git "$HOME/.claude/skills/ourschool-skill"
```

**命令 B**：Codex、Antigravity、DeepSeek Harness 共用，装一次三个都能用

```sh
git clone https://github.com/caorong/ourschool-skill.git "$HOME/.agents/skills/ourschool-skill"
```

**WorkBuddy**：

1. [下载 ZIP 压缩包](https://github.com/caorong/ourschool-skill/archive/refs/heads/main.zip)。
2. 在 WorkBuddy 左侧点“专家·技能·连接器”，切换到“技能”。
3. 点“添加技能”→“上传技能”，选择刚下载的压缩包，并确认技能已启用。

装好后，**新开一个对话**；找不到 skill 时重启一次工具。

<details>
<summary>提示找不到 git，或不想用命令？</summary>

1. [下载 ZIP 压缩包](https://github.com/caorong/ourschool-skill/archive/refs/heads/main.zip)并解压，得到 `ourschool-skill-main` 文件夹。
2. 把文件夹改名为 `ourschool-skill`。
3. 放进用户主目录下的 `.claude/skills`（Claude Code）或 `.agents/skills`（Codex、Antigravity、DeepSeek Harness），没有就新建。Mac 访达里按 `Command + Shift + .` 可显示隐藏文件夹。

最终应该能看到 `.agents/skills/ourschool-skill/SKILL.md`，中间不要多一层文件夹。

也可以把解压后的文件夹位置告诉 AI，让它“把这个 skill 安装到个人技能目录”。
</details>

### 第 3 步：登录一次

任选一种，直接对 AI 说。登录信息保存在你的电脑上，过期前不用重复登录。

**短信登录**，步骤最少：

> 用短信登录 ourschool，我的手机号是 138xxxxxxxx

收到验证码后发给 AI。手机号和验证码会出现在与 AI 的对话中；介意的话用下面的方式，或[自己在终端登录](references/auth.md)。

**网页登录后导入**，适合短信登录失败或需要安全验证时：

1. 用 Chrome 或 Edge 打开 [Our School](https://app.ourschool.cc/#/login)，以家长身份登录并选择孩子。
2. 按 `F12`（Mac 按 `Command + Option + I`），点“网络 / Network”，然后打开或刷新作业列表。
3. 在筛选框输入 `list_homework`，右键该请求，选“复制 / Copy”→“Copy as cURL (bash)”。
4. 对 AI 说下面这句话，不用把复制的内容粘贴进聊天：

> 我已把 ourschool 作业请求的 cURL 复制到剪贴板，请直接从剪贴板导入并保存登录。

有多个孩子时，AI 会列出来让你选。

## 日常怎么问

直接问就行。没有自动用到这个 skill 时，在问题里带上 `ourschool`，例如“ourschool 今天有什么作业”；仍不行，再用[安装表格](#第-2-步把-skill-装到你用的-ai-工具)里的调用方式。

- 孩子今天有什么作业？图片里的要求也帮我读出来。
- 明天要交哪些作业？
- 还有哪些作业没完成？哪些需要订正？
- 汇总最近七天的作业，按学科整理。
- 切换到另一个孩子。

AI 询问是否允许运行 `node` 命令或访问网络时，选择允许，否则无法查询。读图片需要所选模型支持看图；不支持时，可以打开导出的 `homework.html` 自己看。

## 更新

用命令安装的，在终端运行对应的一行：

```sh
git -C "$HOME/.claude/skills/ourschool-skill" pull
git -C "$HOME/.agents/skills/ourschool-skill" pull
```

用 ZIP 安装的，重新下载并替换原文件夹；WorkBuddy 重新上传。更新不会影响已保存的登录。

## 直接使用命令行

不通过 AI 也可以用。在项目目录执行，完整参数见 [使用说明](references/usage.md)：

```sh
node scripts/ourschool.cjs --help
node scripts/ourschool.cjs export --by both --download
```

## 隐私

- **查询**：由你的电脑直接向 Our School 及附件所在网站发起，本项目没有服务器，不收集数据。
- **AI 工具**：AI 读到的作业内容、图片和孩子姓名，以及你在对话里发的手机号和验证码，会发送给你所用工具的模型服务商，按其隐私政策处理。
- **登录信息**：Session 含 Token，以未加密 JSON 保存在 `~/.config/ourschool/session.json`（macOS/Linux 权限为 `600`）。不要把 session、cURL 文件、AI 会话记录或作业报告提交到 Git。

## 常见问题

| 情况 | 处理方式 |
|---|---|
| AI 说找不到 ourschool-skill | 新开对话或重启工具；检查文件夹里是否直接有 `SKILL.md`，没有多套一层 |
| 提示找不到 `node` | 完成第 1 步后，关闭并重新打开终端和 AI 工具 |
| `401` 或登录失效 | 重新短信登录，或导入新的 cURL |
| `challenge_required` | 在官方网页完成安全验证及登录，再导入 cURL |
| 发送短信超时 | 先确认是否收到；若已收到可继续登录，不要立即重发 |
| 尚未选择孩子 | 执行 `auth children`，再运行 `auth select-child --child ID` |
| cURL 导入失败 | 确认是家长作业 GET 请求、bash 格式，且包含 `Token`、`School-Id`、`Child-Id` |
| 导出退出码为 2 | 部分作业读取失败，其余已保存；查看报告末尾的失败列表 |

## 文档与开发

| 文件 | 内容 |
|---|---|
| [SKILL.md](SKILL.md) | AI 的任务流程和操作边界 |
| [使用说明](references/usage.md) | 对话示例、命令参数和输出文件 |
| [登录与会话](references/auth.md) | 登录步骤、认证来源顺序及保存方式 |
| [环境与本机配置](references/setup.md) | skill 安装、依赖及客户端/浏览器配置 |
| [接口说明](references/api.md) | 已定位接口、分页规则及字段 |

`npm test` 使用模拟接口，不会发送短信或访问真实账号。真实环境的验证范围见登录、环境两份说明。

遇到问题或有建议，欢迎[提交 Issue](https://github.com/caorong/ourschool-skill/issues)。请先去掉 Token、手机号、孩子姓名和学校等信息。

## 许可证

[MIT](LICENSE)

# ourschool 使用说明

`ourschool` 是 Our School 家长端作业查询 skill。它支持导入网页登录 cURL、手机号短信登录并保存本地 session，读取选定孩子的作业，可查看原文、搜索标题、列出未完成或需订正作业，并生成 HTML/JSON 报告。

## 第一次使用

准备 Node.js 22+，然后选择一种登录方式。cURL 导入和短信登录无需安装额外依赖。

| 方式 | 对 AI 说 |
|---|---|
| 已在网页登录 | 读取当前项目 SKILL.md，我已把作业请求的 cURL 复制到剪贴板，帮我导入并保存 session。 |
| 短信交互登录 | 读取当前项目 SKILL.md，用短信登录 ourschool，我的手机号是……，登录后保存 session。 |
| 已有客户端/浏览器记录 | 读取当前项目 SKILL.md，按 references/setup.md 检查本机 Our School 登录状态。 |

网页 cURL 的复制位置、终端命令、短信验证和多孩子选择步骤见 [登录与会话](auth.md)。短信登录由你提供收到的验证码；有网页安全验证时，需在浏览器完成登录后导入 cURL。成功后通常不需要每次重新登录，Token 过期时再登录。

若希望在其他项目也能直接调用，把完整 skill 安装到技能发现目录。可以让具有本地命令执行能力的 AI 直接使用项目源码，并说：

> 请将当前项目的 ourschool skill 链接到个人技能目录，按照 SKILL.md 检查运行环境和登录状态。

`auth status` 只检查已保存的 session，`doctor` 检查当前选用的本机认证配置；`list --page 1` 成功才表示账号当前可访问作业接口。换电脑后在目标电脑重新登录或导入，不把 session 放进 skill 源码。

## 日常用法

安装并被 Codex 发现后，直接在对话中使用 `$ourschool`。以下是可复制的请求：

| 需求 | 对话示例 |
|---|---|
| 登录状态 | 使用 $ourschool 查看本地 session 是否已保存，并验证能否读取作业。 |
| 切换孩子 | 使用 $ourschool 列出我账号绑定的孩子，等我选择后再切换。 |
| 今天的作业 | 使用 $ourschool 汇总今天各科作业，保留页码、题号、截止时间和附件入口。 |
| 最近一周 | 使用 $ourschool 汇总最近七天的作业，按日期和学科排列。 |
| 未完成 | 使用 $ourschool 列出所有未完成作业，并查看每条的具体要求。 |
| 需订正 | 使用 $ourschool 查看所有需要订正的作业。 |
| 搜索标题 | 使用 $ourschool 查找标题包含“口算”的作业。 |
| 导出文件 | 使用 $ourschool 导出 2026-10-22 至 2026-10-28 的作业，生成 HTML 和 JSON。 |

将示例日期替换成需要的范围。日期筛选依据是发布时间，包含起止两天；“未完成”与“需订正”依据服务器返回的状态。未指定日期的一般汇总默认最近七天。

查看某一学科时，AI 可在日期范围结果中按学科整理；脚本没有 `--subject` 参数。完整状态查询或关键词搜索需要翻完所有结果页，单次 `list` 只读取一页。

## 直接运行脚本

以下命令在 skill 根目录运行。也可在任务工作区使用脚本的绝对路径；报告输出到任务工作区，避免写入 skill 安装目录。

```sh
# 本机检查与在线验证
node scripts/ourschool.cjs doctor
node scripts/ourschool.cjs list --page 1 --type 0

# 未完成 / 需订正 / 标题搜索：单次只取一页
node scripts/ourschool.cjs list --page 1 --type 1
node scripts/ourschool.cjs list --page 1 --type 2
node scripts/ourschool.cjs list --page 1 --keywords "口算"

# 详情 ID 必须来自列表，123 仅为示例
node scripts/ourschool.cjs detail 123

# 完整日期范围导出；--out 替换成任务工作区的绝对路径
node scripts/ourschool.cjs export --from 2026-10-22 --to 2026-10-28 --out /absolute/path/to/workspace/outputs/homework
```

`export` 会自动翻完列表、筛选日期、读取详情；`--type` 和 `--keywords` 仅供 `list` 使用，不能用于过滤导出。

选择直接读取浏览器数据库时，在 `chrome://version` 或 `edge://version` 查看“个人资料路径”，为每次业务命令添加同一个 `--profile`。cURL 和短信登录不需要这一步。Mac Chrome 示例：

```sh
node scripts/ourschool.cjs doctor --profile "$HOME/Library/Application Support/Google/Chrome/Default"
node scripts/ourschool.cjs list --page 1 --profile "$HOME/Library/Application Support/Google/Chrome/Default"
```

这里的 `Default` 必须替换为实际个人资料目录。也可设置 `OURSCHOOL_USER_DATA_DIR`，其他配置方式见 [安装与登录](setup.md)。

## 输出与限制

- `homework.html`：在浏览器打开查看或打印，保留作业正文和附件入口。
- `homework.json`：完整查询结果，供 AI 汇总或后续处理。
- 未指定 `--out` 时，输出到当前工作目录的 `outputs/ourschool/日期范围_时间戳/`。指定同一输出目录再次导出会覆盖同名文件。
- 图片、音视频内容仅保留链接；脚本不下载附件、不做 OCR 或转写。附件中的要求仍需查看附件。
- 作业能力为读取和汇总，不支持提交、发布、删除作业或给老师发消息。短信发送只在你要求登录时执行。
- 找不到配置、登录过期、权限不足或接口报错时需要先解决问题，不能把失败理解为“没有作业”。

# ourschool

Our School 家长端作业助手，可作为 AI skill 使用，也可直接通过命令行查询。支持导入网页登录后的 cURL、交互式短信登录和本地 session 保存，登录后可持续查询孩子的作业。

## 功能

- 按日期和学科汇总作业，保留老师原文、页码、题号、截止时间及补充说明。
- 查看全部、未完成或需要订正的作业，按标题关键词搜索。
- 获取作业详情及附件链接，按日期范围导出 HTML 和 JSON。
- 保存和复用登录 session，查看账号绑定的孩子并切换。

作业操作仅支持读取，不支持提交、发布、删除作业或给老师发送消息。附件保留链接，不自动下载、识别图片文字或转写音视频。

## 快速开始

需要 **Node.js 22 或更新版本**，以及可使用 Our School 的家长账号。以下命令均在项目根目录执行：

```sh
node --version
node scripts/ourschool.cjs --help
```

**cURL 导入、短信登录及 session 查询不需要安装额外依赖。** 只有选择读取客户端或浏览器本地数据库时，才需要安装 `classic-level`，详见 [环境与本机配置](references/setup.md)。

选择下面任意一种方式登录，成功后即可执行：

```sh
node scripts/ourschool.cjs list --page 1
```

## 登录方式一：网页登录后导入 cURL

适合已经能在网页查看作业的用户，无需查找浏览器个人资料目录。

1. 在 Chrome 或 Edge 打开 [Our School 登录页](https://app.ourschool.cc/#/login)，用家长手机号和短信验证码登录，选择“我是家长”，再选择孩子。
2. 打开浏览器开发者工具的 **Network（网络）** 面板，刷新作业列表。
3. 搜索 `list_homework`，找到成功的作业列表请求，右键选择 **Copy → Copy as cURL**。若有平台选项，选择 **bash**。
4. 导入复制的请求。macOS 可以直接读取剪贴板：

```sh
pbpaste | node scripts/ourschool.cjs auth import-curl
```

也可将 cURL 文本保存到本地文件，再导入：

```sh
node scripts/ourschool.cjs auth import-curl --file /absolute/path/to/request.curl.txt
```

请求应来自 `https://d.ourschool.cc/go/parent/api/homework/list_homework`，包含 `Token`、`School-Id` 和 `Child-Id` 请求头；家长作业详情 `get_homework` 请求也支持。

导入器只解析 cURL 文本中的必要登录信息，**不会执行原 cURL 命令**。它会请求一次作业列表，验证成功后保存 session；验证失败不会覆盖已有 session。暂不支持 PowerShell/cmd 格式的 cURL。

源 cURL 含有登录信息，不要提交到 Git。导入器不会自动删除用户提供的源文件。

## 登录方式二：手机号与短信验证码

将下面的“你的手机号”替换为家长账号实际使用的手机号，发送一次短信：

```sh
node scripts/ourschool.cjs auth send-code --phone 你的手机号
```

返回 `code_sent` 后，收到短信再执行登录：

```sh
node scripts/ourschool.cjs auth login --phone 你的手机号
```

在提示后输入六位短信验证码并回车。终端不会回显验证码；验证码不作为命令行参数，也不会保存到磁盘。

登录后，只有一个孩子时会自动选中并验证作业读取。多个孩子时，需要查看列表并选择：

```sh
node scripts/ourschool.cjs auth children
node scripts/ourschool.cjs auth select-child --child 孩子ID
```

将“孩子ID”替换为列表中实际返回的 ID。切换孩子也使用这两个命令，学校 ID 由服务器结果确定。

如果返回 `challenge_required`，请在官方网页完成安全验证和登录，再使用 cURL 导入。脚本不会绕过网页验证，也不会自动重发短信。同一 session 路径下发送间隔至少 60 秒，本地等待验证码窗口为 10 分钟。

详细流程和错误处理见 [登录与 session](references/auth.md)。

## 在 AI 对话中使用

在当前项目中，可以直接让具备本地命令执行能力的 AI 读取 [SKILL.md](SKILL.md)：

> 读取当前项目的 SKILL.md。我已把作业请求的 cURL 复制到剪贴板，帮我导入并保存 session，然后汇总今天的作业。

也可以用交互方式登录：

> 读取当前项目的 SKILL.md。用短信登录 ourschool，我的手机号是……，登录后保存 session。

随后按提示完成验证码输入。如果希望在其他项目中调用，将完整项目目录复制或链接到所用 AI 的技能发现目录，具体见 [安装说明](references/setup.md)。技能被发现后，可以直接使用：

```text
使用 $ourschool 汇总今天各科作业，保留老师要求和附件入口。
使用 $ourschool 列出所有未完成的作业。
使用 $ourschool 查看所有需要订正的作业。
使用 $ourschool 查找标题包含“口算”的作业。
使用 $ourschool 导出最近七天的作业，生成 HTML 和 JSON。
```

## 命令行查询与导出

```sh
# 全部 / 未完成 / 需订正
node scripts/ourschool.cjs list --page 1 --type 0
node scripts/ourschool.cjs list --page 1 --type 1
node scripts/ourschool.cjs list --page 1 --type 2

# 搜索作业标题
node scripts/ourschool.cjs list --page 1 --keywords "口算"

# 查看详情：123 必须替换为列表实际返回的作业 ID
node scripts/ourschool.cjs detail 123

# 导出指定日期范围，日期及输出路径按需要替换
node scripts/ourschool.cjs export --from 2026-10-22 --to 2026-10-28 --out /absolute/path/to/workspace/outputs/homework
```

`list` 每次只读取一页，完整查询需要按返回的 `data.next` 继续翻页。`export` 会自动扫描全部列表页，再按日期获取详情；它不支持 `--type` 或 `--keywords` 筛选。

日期按作业发布时间筛选，包含起止两天。省略日期时，脚本默认导出 **Asia/Shanghai 时区最近七天**。AI 处理“今天”“本周”时会按会话日期和时区换算后传入明确日期。

导出生成两个文件：

| 文件 | 用途 |
|---|---|
| `homework.html` | 在浏览器中查看或打印，包含正文、截止时间和附件链接 |
| `homework.json` | 保留查询结果，供 AI 汇总或进一步处理 |

省略 `--out` 时，文件保存在当前工作目录的 `outputs/ourschool/日期范围_时间戳/`。重复使用同一输出目录会覆盖同名报告。安装为 skill 后，应在任务工作区运行脚本或指定工作区输出路径。

## Session 管理

默认 session 保存在用户目录的 `~/.config/ourschool/session.json`。没有显式配置其他认证来源时，后续查询自动复用它，浏览器无需保持打开。服务端决定登录有效期，脚本不自动续期；过期后重新登录或导入新的 cURL。

```sh
# 查看已保存的 session，仅检查本地文件
node scripts/ourschool.cjs auth status

# 检查查询命令实际使用的本地认证配置
node scripts/ourschool.cjs doctor

# 在线验证是否仍能访问作业
node scripts/ourschool.cjs list --page 1

# 删除 skill 保存的本地 session 和短信临时记录
node scripts/ourschool.cjs auth logout
```

`auth logout` 不会退出网页账号，也不会清除客户端登录状态。`auth status` 或 `doctor` 成功只说明本地配置存在，不能代替在线验证。

多个账号可以使用不同的 session 文件，登录和查询时保持传入同一路径：

```sh
node scripts/ourschool.cjs auth import-curl --file /absolute/path/to/request.curl.txt --session "$HOME/.config/ourschool/family.json"
node scripts/ourschool.cjs list --page 1 --session "$HOME/.config/ourschool/family.json"
```

也可设置 `OURSCHOOL_SESSION_FILE` 指定文件。客户端/浏览器配置和环境变量认证仍受支持，选择顺序见 [认证来源说明](references/auth.md)。

Session 包含 Token，使用本地 JSON 保存，并非加密存储；macOS/Linux 文件权限为 `600`。请保存在仓库之外，不提交 Git 或放入作业报告。短信流程另有临时文件保存手机号和请求状态，不保存验证码。

## 常见问题

| 情况 | 处理方式 |
|---|---|
| `401` 或登录失效 | 重新短信登录，或从已登录网页复制新的作业请求 cURL 导入 |
| `challenge_required` | 在官方网页完成安全验证及登录，再导入 cURL |
| 发送短信超时 | 先确认是否收到；若已收到可继续登录，不要立即重复发送 |
| 已登录但尚未选择孩子 | 执行 `auth children`，再运行 `auth select-child --child ID` |
| cURL 导入失败 | 确认复制的是家长作业 GET 请求、bash 格式，且包含三个必要请求头 |
| 找不到客户端配置或缺少 `classic-level` | 使用 cURL/短信方式，或按环境说明安装依赖并指定正确的 `--profile` |
| 查询报错或返回结构变化 | 保留错误并排查，不能把失败视为“没有作业” |

## 开发与文档

运行认证流程的模拟接口测试，不会发送真实短信或访问真实账号：

```sh
npm test
```

当前测试覆盖 cURL 解析与导入、session 持久化和复用、短信成功与失败、多孩子选择、错误脱敏及本地退出。短信接口依据公开前端实现，真实手机号收取短信和实际 Token 导入仍需使用用户账号验证。客户端及跨平台验证范围见环境说明。

| 文件 | 内容 |
|---|---|
| [SKILL.md](SKILL.md) | AI 的任务流程、调用入口和操作边界 |
| [scripts/ourschool.cjs](scripts/ourschool.cjs) | CLI 入口、作业读取和报告导出 |
| [scripts/auth.cjs](scripts/auth.cjs) | cURL 导入、短信登录与 session 管理 |
| [登录与会话](references/auth.md) | 登录操作、认证来源顺序及保存方式 |
| [使用说明](references/usage.md) | 对话示例和命令用法 |
| [环境与本机配置](references/setup.md) | skill 安装、依赖及客户端/浏览器配置 |
| [接口说明](references/api.md) | 已定位接口、分页规则及字段 |
| [认证测试](tests/auth.test.cjs) | 本地模拟测试 |

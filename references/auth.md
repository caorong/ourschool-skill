# 登录与 session

支持两种不依赖浏览器数据库的登录方式：导入网页已登录请求的 cURL，或手机号与短信验证码交互登录。都需要 Node.js 22+，不需要安装 `classic-level`。

## 方式一：网页登录后导入 cURL

1. 在 Chrome/Edge 打开 [Our School 登录页](https://app.ourschool.cc/#/login)，用家长手机号、短信验证码登录，选“我是家长”并选择孩子。
2. 打开开发者工具的 Network（网络）面板，再打开或刷新作业列表。搜索 `list_homework`。
3. 选中成功的家长作业列表请求，右键选择 Copy → Copy as cURL；若有平台选项，选择 bash。复制的请求应来自 `https://d.ourschool.cc/go/parent/api/homework/list_homework`，并包含 `Token`、`School-Id`、`Child-Id` 请求头。详情 `get_homework` 请求也支持。
4. 将 cURL 交给导入器。Mac 上可直接从剪贴板导入，不必把 Token 粘贴进聊天或命令行：

```sh
pbpaste | node scripts/ourschool.cjs auth import-curl
```

Windows PowerShell：

```powershell
Get-Clipboard -Raw | node scripts/ourschool.cjs auth import-curl
```

也可把文本保存在本机受限目录的文件中，然后提供文件路径：

```sh
node scripts/ourschool.cjs auth import-curl --file /absolute/path/to/request.curl.txt
```

用户可说：“我已把作业请求的 cURL 复制到剪贴板，请导入 ourschool 并保存 session。”只有用户明确表示剪贴板内容用于此任务时才读取剪贴板。用户主动粘贴 cURL 时，使用结构化工具输入或标准输入传入，避免将内容拼接为 shell 命令、打印出来或写入仓库。不要执行原 cURL。

导入器只提取三个必要请求头，固定向正式环境请求一次作业列表，验证成功后才替换 session。随后尝试读取孩子列表以保存姓名，失败时只保留 ID，不影响导入。Cookie、其他请求头、URL 中的查询条件不会保存或重放。无效 cURL、账号验证失败不会覆盖原 session。只支持单条 Copy as cURL (bash)，不支持 PowerShell/cmd 转义、shell 变量或请求头文件引用。源 cURL 文件包含登录信息，导入器不自动删除用户提供的源文件。

## 方式二：手机号与验证码交互

用户可以直接说：“用短信登录 ourschool，我的手机号是……，登录后保存 session。”按以下流程执行：

1. 用用户明确提供的手机号发送一次短信：

```sh
node scripts/ourschool.cjs auth send-code --phone 用户手机号
```

2. `code_sent` 表示服务端允许发送，等待用户收到验证码。用户可在本机终端输入，或在其选择的对话交互中提供验证码。只用于本次登录，不回显或记录。
3. 执行登录，在提示后输入验证码；代理调用时通过标准输入传递，不使用 `--code` 或 shell 插值：

```sh
node scripts/ourschool.cjs auth login --phone 用户手机号
```

终端输入不会回显。验证码通过校验后，脚本用一次性 `verification_token` 发起家长登录；随后读取孩子列表。只有一个孩子时自动选择并验证作业读取，多个孩子时返回 `select_child`，由用户选择；没有绑定孩子时返回 `no_children`。

```sh
node scripts/ourschool.cjs auth children
node scripts/ourschool.cjs auth select-child --child 列表中选定的ID
```

`select-child` 会重新从服务器核对孩子与学校，不接受当前账号列表以外的 ID。没有选择孩子前不能查询作业。

同一 session 路径下，短信发送请求至少间隔 60 秒；本地等待验证码窗口为 10 分钟。脚本不自动重发或重试验证码。发送超时可能已经收到短信：用户确认收到后可继续 `auth login`；不能把网络超时当成“肯定没发出”而立即重发。

若返回 `challenge_required`，不要绕过或自动完成安全验证，也不要继续声称短信已发送。让用户通过官方网页完成验证和登录，再走 cURL 导入。验证码校验失败时显示脱敏错误，等待用户更正；不要猜验证码。校验成功后的登录请求失败，需要重新发起登录流程，一次性校验令牌不保存或自动重试。

## 保存与复用

默认文件为 `~/.config/ourschool/session.json`，位于 skill 仓库之外。只保存版本、家长身份、Token、选定孩子/学校 ID、孩子姓名和保存时间。旧 session 没有姓名，重新导入或执行一次 `auth select-child` 即可补上。没有选定孩子时只保存家长 Token，供后续查询孩子并选择。

macOS/Linux 新建目录权限为 `700`、session 文件为 `600`。Windows 依赖用户目录的访问权限。Token 以本地 JSON 保存，并非加密存储；不打印、不提交 Git、不放入作业报告。短信流程临时在同目录的 `session.json.pending.json` 保存手机号、请求标识及时间，不保存验证码；验证码校验成功或退出本地 session 时删除该临时记录。

后续直接调用查询即可复用 session，不要求浏览器保持打开；有效期由服务端决定，没有实现自动续期。遇到 401，重新短信登录或导入新的 cURL。

```sh
node scripts/ourschool.cjs auth status
node scripts/ourschool.cjs auth logout
```

`auth status` 仅检查已保存的本地 session；`doctor` 检查查询命令实际选用的认证来源，都不联网。`auth logout` 仅删除指定的本地 session 和短信临时记录，不调用服务端退出、不清除浏览器登录状态。使用环境变量或浏览器登录配置的查询不会因此退出。

所有 `auth` 和作业命令都支持 `--session 文件路径`；也可设置 `OURSCHOOL_SESSION_FILE`。自定义路径应在仓库之外。多个账号使用不同文件，并在后续命令保持使用同一文件。

查询认证来源顺序：显式 `--session` 或 `--profile` → Token 环境变量 → `OURSCHOOL_USER_DATA_DIR` → 本地 session → 自动发现客户端。`--session` 与 `--profile` 不能同时使用；显式 `--profile` 与环境变量 Token 同时存在也会报错。指定 session 不存在、损坏、未选孩子或已过期时停止，不偷偷回退其他账号。`auth` 子命令只管理本地 session，不从环境变量或浏览器自动导入账号。

## 验证范围

短信发送、验证、登录、孩子列表的路径及参数来自 2026-10-28 的公开登录前端代码。cURL 导入、持久化、短信成功/失败/安全验证、账号选择、错误脱敏和查询复用已通过模拟接口测试。真实手机号短信收取和实际 Token 导入仍需使用用户账号完成验证；不能声称已发送短信或已登录，除非对应命令返回成功。

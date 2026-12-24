# 环境、客户端与浏览器配置

## 安装 skill

面向普通用户的安装步骤见 [README 新手指南](../README.md#新手指南)。各工具扫描的个人技能目录（核对日期 2026-12-23）：

| 工具 | 目录 | 依据 |
|---|---|---|
| Claude Code | `~/.claude/skills` | [官方文档](https://code.claude.com/docs/en/skills) |
| Codex | `~/.agents/skills` | [官方文档](https://learn.chatgpt.com/docs/build-skills) |
| Antigravity App / CLI（`agy`） | `~/.agents/skills` 或 `~/.gemini/config/skills`，同名时后者优先；IDE 只用后者 | [官方文档](https://antigravity.google/docs/skills) |
| DeepSeek Harness | `~/.agents/skills` 或 `~/.dsh/skills`，同名时后者优先 | 0.2.0-rc.2 安装包内的说明和代码 |
| WorkBuddy | 界面“上传技能” | [官方文档](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Skills-Market)；未说明压缩包格式。社区文章称也可放入 `~/.workbuddy/skills`，未验证 |

同一工具只装一份，避免同名 skill 重复出现。维护源码时可用符号链接代替复制；Claude Code 和 Codex 的官方文档明确支持。在项目根目录执行，目标已存在时先检查，不直接覆盖：

```sh
mkdir -p "$HOME/.claude/skills" "$HOME/.agents/skills"
[ -e "$HOME/.claude/skills/ourschool-skill" ] || ln -s "$PWD" "$HOME/.claude/skills/ourschool-skill"
[ -e "$HOME/.agents/skills/ourschool-skill" ] || ln -s "$PWD" "$HOME/.agents/skills/ourschool-skill"
```

让 AI 直接读取根目录的 `SKILL.md` 也能开始工作，不依赖自动发现。若技能列表未刷新，重启对应的 AI 工具。调用示例与命令用法见 [使用说明](usage.md)。

其他支持 Agent Skills 的本地 AI 使用它自己的安装目录，但需要具备本地命令执行与网络访问能力。单纯云端聊天无法自动读取 Mac 的登录状态。

## 运行时与依赖

需要 Node.js 22+。cURL 导入、短信登录与 session 复用只用 Node.js 内置模块，直接按 [登录与会话](auth.md) 操作即可。只有读取本机客户端/浏览器数据库时，才需要在 skill 根目录安装依赖：

```sh
node --version
pnpm install --frozen-lockfile --ignore-scripts
node scripts/ourschool.cjs doctor
```

依赖版本以 `pnpm-lock.yaml` 为准。如果宿主提供 Node/pnpm 的运行时发现工具，优先使用已提供的可执行文件。缺少 Node 时说明依赖缺口，按用户/宿主允许的方式安装，不伪装成已完成。

`classic-level` 包含平台相关原生模块，换电脑或操作系统后在目标机器重新安装依赖，不复制其他平台的 `node_modules`。迁移源码时排除依赖目录、登录数据和作业报告。

## 登录方式说明

首次使用可以选择 [cURL 导入或交互式短信登录](auth.md)，成功后 session 会保存在本机，后续直接复用。这两种方式无需查找浏览器配置目录。

以下是已有客户端/浏览器登录状态的读取方式，供用户选择。它们不会自动把数据库中的 Token 复制到 session 文件。仅在手机上登录不能提供电脑浏览器的本地登录记录。

## 登录路线 A：客户端

先在目标电脑的 Our School 客户端登录家长账号并选择孩子。自动尝试的用户数据目录：

| 系统 | 根目录 | 目录名候选 |
|---|---|---|
| Windows | `%APPDATA%` | `ourschool-electron`、`Our School`、`ourschool` |
| macOS | `~/Library/Application Support` | 同上 |
| Linux | `$XDG_CONFIG_HOME` 或 `~/.config` | 同上，仅路径实现，未实机验证 |

每个候选必须包含 `Local Storage/leveldb/CURRENT` 才视为存在。多个候选存在时需要指定 `--profile`，不会猜哪个账号。Windows 的 `ourschool-electron` 已实测；Mac 路径是针对同样 Electron 架构的适配，不保证 App Store/iOS 版本使用该存储格式。

```sh
node scripts/ourschool.cjs doctor --profile "$HOME/Library/Application Support/ourschool-electron"
```

## 登录路线 B：Mac 上使用网页版

没有同款 Electron 客户端时，在本机 Chrome 或 Edge 的普通窗口中完成登录：

1. 打开 [Our School 登录页](https://app.ourschool.cc/#/login)。
2. 输入家长账号使用的手机号，点击“发送验证码”，若出现额外验证则按页面提示完成。
3. 在网页填写收到的短信验证码，选择“我是家长”，点击“登录”。页面可能默认选中“我是教师”，须检查身份。
4. 登录后选择对应孩子，进入作业页面确认能看到作业。
5. 按下面的方法取得这个浏览器的个人资料路径，再运行 `doctor` 和一次 `list` 验证 skill。

2026-10-28 从 [登录入口代码](https://app.ourschool.cc/login/main.js) 及其桌面登录组件确认：页面提供手机号、短信验证码和“我是家长”选项。登录由用户在网页完成；脚本只读取这个站点的指定 localStorage 记录，不提取其他网站的 Cookie/密码。

在 Chrome 的 `chrome://version` 或 Edge 的 `edge://version` 看“个人资料路径 / Profile Path”，把精确路径传给工具。常见位置如下，不能假定用户一定使用 Default：

```sh
node scripts/ourschool.cjs doctor --profile "$HOME/Library/Application Support/Google/Chrome/Default"
node scripts/ourschool.cjs list --page 1 --profile "$HOME/Library/Application Support/Google/Chrome/Default"
# Edge 示例：~/Library/Application Support/Microsoft Edge/Default
# 其他个人资料可能是 Profile 1、Profile 2。
```

本路线依赖该网页版沿用 `persist:__OURSCHOOL_STORE` 的登录存储格式；已用合成 Chromium 数据库测试读取与清理，真实 Mac 浏览器登录尚未实测。找不到记录时先检查网站、个人资料和登录状态，不扩大到全盘凭据搜索。

也可设置 `OURSCHOOL_USER_DATA_DIR` 为确定的配置目录，便于后续命令省略 `--profile`。先在进程内设置；仅在用户希望持久化时才修改 shell 配置。

## 登录路线 C：已有 API 配置

如果用户已配置秘密环境变量，使用 `OURSCHOOL_TOKEN`、`OURSCHOOL_SCHOOL_ID`、`OURSCHOOL_CHILD_ID`。三项须齐全，Token 不加 `Bearer`。该方式不需要 LevelDB 依赖。

不要回显 Token，也不要把它写进 skill、历史命令、日志或作业报告。环境变量方式优先于自动配置目录和默认 session；显式 `--session` 优先使用指定文件，同时传显式 `--profile` 与 Token 时脚本拒绝执行，避免误用账号。完整来源顺序见 [登录与会话](auth.md)。

## 故障与输出

- `doctor` 只检查本地记录，不表示令牌仍有效。`list --page 1` 成功后才完成在线验证。
- 401：按当前认证来源重新短信登录、导入 cURL，或在所选客户端/网页重新登录，再运行一次。
- 复制数据库时发生文件轮换：重试一次；仍失败可请用户正常退出相关应用后再读取，不强制结束进程。
- 数据格式变化或权限不足：停止并说明，不能返回空作业结果。
- 数据库临时副本含登录信息，默认放在系统临时目录，也可用 `OURSCHOOL_WORK_DIR` 指定。当前调用结束时删除自己的副本；异常中断可能留下名为 `ourschool-session-*` 的目录，可手动删除。
- 报告默认在当前任务 `outputs/ourschool/日期范围_时间戳`，可用 `--out` 指定。它们包含孩子的作业资料，迁移 skill 时不包含报告。

## 平台验证范围

原有验证记录：Windows 客户端登录读取及家长作业列表、详情 API 已实测；macOS 路径、Chromium 字符串解码与副本清理已做合成数据库测试。真实 Mac 客户端和浏览器数据库读取仍需在目标电脑验证，不能将路径适配表述为已完成 Mac 在线验证。新增认证方式的验证范围见 [登录与会话](auth.md)。

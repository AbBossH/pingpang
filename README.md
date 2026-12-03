# 球台 · 乒乓球俱乐部

首版由徐州卡派商贸有限公司主办单打赛事，举办场地为广盛家具城。公司指定的管理员负责发布、报名资格审核和赛果确认。创建赛事时默认公开组，限分赛事可选甲、乙、丙、丁组。比赛和积分保存在 PostgreSQL。

## 积分规则

首次注册自选 600、900、1200、1500、1800 分，审核通过后参赛。每场按赛前积分结算 Elo，K = 32，胜方增加的分数等于负方扣除的分数。同分交手胜方加 16 分。首场已确认赛果计入长期排行榜，同分并列。选手可在小程序或网页的「积分规则」查看分组边界、当前称号和计算示例，在个人主页查看历史最高分及距离下一档的分差。

## 本地启动

安装 Node.js 22 或更高版本及 npm。准备 PostgreSQL，或用 Docker Compose 启动随项目提供的本地数据库。

```sh
docker compose up -d db
cp .env.example .env
npm ci
npm start
```

使用现有 PostgreSQL 时，在 `.env` 中设置 `DATABASE_URL`。首次启动会创建数据表。打开 [本地站点](http://127.0.0.1:3000)，注册组织者账号，再在终端授予管理员权限。刷新页面后即可发布赛事。

```sh
npm run grant-admin -- organizer@example.com
```

## 俱乐部试运行

1. 选手填写姓名、手机号，按水平自选 600、900、1200、1500 或 1800 分并提交注册申请。管理员在个人主页（小程序「我的」）查看申请并通过或填写原因退回。被退回的选手可以修改并重新提交。审核通过后，管理员发布一场短报名窗口的赛事，两名选手用手机报名。
2. 截止后管理员安排对阵。按选手显示顺序录入各局比分并确认。在榜单和个人主页核对胜负及 Elo 变化。
3. 由管理员更正一场较早的已计分比赛，核对后续战绩中的积分变化。

在同一 Wi‑Fi 上试运行时，设置 `HOST=0.0.0.0`，手机用运行主机的局域网地址访问。正式部署使用 HTTPS、设置 `COOKIE_SECURE=true`，并为 PostgreSQL 配置持久化和备份。`compose.yaml` 中的凭据用于本地开发。

## 测试

`npm test` 运行比分和 Elo 规则测试。设置 `TEST_DATABASE_URL` 可一并运行 PostgreSQL 集成测试。测试账号需要在目标数据库创建临时 schema 的权限。

```sh
TEST_DATABASE_URL=postgresql://pingpang:pingpang_local@127.0.0.1:5432/pingpang npm test
```

## 微信小程序

使用微信开发者工具导入 `wechat` 目录，选择测试号或填写自己的小程序 AppID。本地启动上述后端后编译，小程序模拟器默认连接 `http://127.0.0.1:3000/api/`。模拟器本地联调使用项目的关闭域名校验设置。账号与网页通用，管理员登录后可发布赛事、排赛和处理赛果。

小程序的访问配置在 `wechat/config.js`。本地模拟器使用默认配置。通过云托管接入时，按下节填写云环境 ID；使用自有服务器时，填写 HTTPS 接口地址 `apiBase` 并配置对应的 request 合法域名。发布前恢复开发者工具中的域名校验。

## 小程序云托管

1. 将公司小程序与目标云开发环境关联。使用可从云托管访问的 PostgreSQL，给比赛服务单独的数据库或私有 schema，允许服务账号建表。数据库连接信息仅填写在云端服务配置中。
2. 部署容器型服务 `pingpang-api`，监听端口设为 `3000`。部署包中以项目根目录为构建上下文，并把 `deploy/Dockerfile` 放在包根目录。构建所需内容为 `package*.json`、`public/`、`scripts/`、`server.js`、`rules.js` 和 `schema.sql`。设置服务端环境变量 `DATABASE_URL` 和 `COOKIE_SECURE=true`。仅通过小程序访问时可以关闭服务的公网入口。
3. 在 `wechat/config.js` 填入实际的 `cloudEnv` 和 `cloudService`，重新编译。小程序通过 `wx.cloud.callContainer` 访问服务。注册组织者后，在已配置数据库连接的受控服务环境执行 `npm run grant-admin -- 组织者邮箱`。
4. 在微信体验版验证两台手机能看到同一场赛事，并走通注册审核、报名、计分和退出登录。

## 小程序 HTTPS 后端

在带有 Docker Compose 的公网服务器上，将 API 子域名解析到该服务器，开放 TCP 80、443 端口。在 deploy/.env 中设置 API_DOMAIN（仅主机名）和 DB_PASSWORD（独立随机密码），然后从项目根目录运行：

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml up -d --build
```

Caddy 使用配置的域名自动申请和续期证书。数据库仅在容器网络内可访问。首次部署会建立独立数据库。访问 HTTPS 域名下的 /api/rankings 验证响应后，在微信后台添加 request 合法域名，并更新 wechat/config.js 中的接口地址。

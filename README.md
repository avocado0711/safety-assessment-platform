# 安全生产检查考核平台

用于广安置业所属公司安全生产检查、评分、整改、照片留证和审核销项的网页工作台。

## GitHub 仓库

<https://github.com/avocado0711/safety-assessment-platform>

仓库为私有仓库。在其他电脑下载时需要先登录有访问权限的 GitHub 账户：

```sh
git clone https://github.com/avocado0711/safety-assessment-platform.git
cd safety-assessment-platform
npm start
```

## 功能

- 6 家公司、6 个检查内容、每项 2 分，自动换算为 10 分制。
- 集团管理员和检查人员录入问题、扣分和评分状态。
- 考核标准页提供检查要求、细分扣分口径和验收材料，可搜索、定位并跳转评分。
- 有扣分时自动生成整改措施初稿和完成期限。
- 企业账户只能查看本公司数据，可补充责任人、整改期限并上传整改照片。
- 企业提交后，检查人员可审核通过或退回补充。
- 问题图册可下载单条问题图片。
- 分析页生成公司排名、检查项热力图和扣分分布图，并支持下载图片。
- 支持导出评分表和整改台账 CSV。
- 支持创建企业账户、检查人员账户及重置临时密码。

## 运行依赖

本项目使用 Node.js 内置模块运行，没有第三方 npm 依赖。

- Node.js：`24.x LTS` 或更高版本
- 操作系统：Windows、macOS 或 Linux
- 浏览器：Chrome、Edge、Firefox 或 Safari 的近期版本
- 数据库：Node.js 内置 `node:sqlite`，无需另外安装
- 文件存储：本机 `data/uploads` 目录，无需对象存储

Node.js 官方下载地址：

<https://nodejs.org/>

## Windows 启动

1. 安装 Node.js 24 LTS。
2. 下载或克隆本项目。
3. 双击 `启动网页.bat`。
4. 浏览器打开 <http://localhost:8787>。

也可以在项目目录执行：

```powershell
npm start
```

由于没有第三方 npm 依赖，运行 `npm install` 不是必需步骤。

## macOS / Linux 启动

```sh
chmod +x start.sh
./start.sh
```

或直接运行：

```sh
npm start
```

然后访问 <http://localhost:8787>。

## 首次启动账户

首次启动且数据库中还没有用户时，系统会自动生成独立初始密码，并写入：

`data/initial-accounts.txt`

集团管理员的登录账号固定为 `admin`。检查人员和企业账户的账号如下：

| 角色 | 账号 |
|---|---|
| 集团管理员 | `admin` |
| 安全检查员 | `inspector` |
| 广安融盛 | `rongsheng` |
| 广安融信 | `rongxin` |
| 广安置地 | `zhidi` |
| 广安融丰 | `rongfeng` |
| 广安融通 | `rongtong` |
| 广安融达 | `rongda` |

初始密码不会提交到 Git 仓库。所有账户首次登录后必须修改密码。

如果希望第一次启动使用指定密码，可在启动前设置环境变量：

```powershell
$env:ADMIN_PASSWORD="请替换为强密码"
$env:INSPECTOR_PASSWORD="请替换为强密码"
$env:COMPANY_PASSWORD="请替换为强密码"
npm start
```

`COMPANY_PASSWORD` 设置后，六家公司首次创建时会共用该初始密码，登录后仍须修改。

## 端口和局域网访问

默认监听所有网卡的 `8787` 端口：

```powershell
$env:PORT="8787"
$env:HOST="0.0.0.0"
npm start
```

同一局域网的其他电脑可以访问：

`http://运行服务器电脑的局域网IP:8787`

Windows 防火墙需要允许 Node.js 或该端口入站。外网访问必须配置 HTTPS，建议使用正式服务器或受控的反向代理，不要直接公开本机端口。

## 数据与备份

- 数据库：`data/safety-assessment.db`
- 整改照片：`data/uploads/`
- 首次账号密码：`data/initial-accounts.txt`

备份时关闭网页服务，并复制整个 `data` 文件夹。`data` 已被 `.gitignore` 排除，不会上传到 GitHub。

## 评分规则

- 条目得分 = `MAX(0, 2 - 条目扣分)`。
- 原始得分 = 6 个条目得分之和。
- 最终得分 = `原始得分 ÷ 12 × 10`。
- 未确认评分的条目保持“待录入”，不参与最终得分计算。

## 安全设计

- 密码使用 Node.js `scrypt` 加盐哈希保存，后台不能读取原密码。
- 登录状态 12 小时有效。
- 所有写操作需要 CSRF 校验令牌。
- 每个企业账户只能访问本公司评分、整改和照片。
- 审核通过后的整改任务不能继续修改或删除照片。
- 数据库、上传照片和初始密码目录均未纳入 Git。

## 项目结构

```text
.
├── public/
│   ├── index.html
│   ├── styles.css
│   ├── app.js
│   └── assets/
├── data/                  # 运行时自动生成，不提交到 Git
├── server.mjs             # HTTP 服务、认证、评分与上传接口
├── package.json
├── 启动网页.bat
└── start.sh
```

## 常见问题

### 页面脚本没有更新

服务器对 HTML、CSS 和 JavaScript 使用禁止缓存响应。若浏览器仍保留旧页面，请按 `Ctrl + F5` 强制刷新。

### 无法找到考核标准

登录后点击左侧“考核标准”。首次登录必须先完成密码修改。搜索支持按“责任、培训、台账、预案、值班、相关方”等关键词筛选。

### 端口被占用

设置其他端口后重新启动：

```powershell
$env:PORT="8790"
npm start
```

启动后访问 `http://localhost:8790`。

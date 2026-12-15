<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../public/melos-brand/offbeat-night.svg" />
    <source media="(prefers-color-scheme: light)" srcset="../public/melos-brand/offbeat-day.svg" />
    <img alt="Melos Logo" src="../public/melos-brand/offbeat-day.svg" width="180" />
  </picture>
</p>

# Melos 3 分钟极速部署指南（Docker）

无需安装 Node.js，无需克隆源码，只需 **3 步** 即可跑起带 [Aria · 咏叹](https://github.com/daniellauyu/melos-theme-aria) 旗舰主题的完整 Melos 博客。

---

## 第 1 步：启动 Melos 容器（1 分钟）

新建一个空目录，保存以下 `docker-compose.yml`：

```yaml
services:
  melos:
    image: ghcr.io/daniellauyu/melos:latest
    container_name: melos
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      PORT: "3000"
      HOST: "0.0.0.0"
      CONTENT_DIR: /app/content
      STATE_DIR: /app/state
      TRUST_PROXY: "true"
    volumes:
      - ./content:/app/content
      - ./state:/app/state
```

在该目录执行一行命令启动：

```bash
docker compose up -d
```

> **提示**：
> - 所有文章、配置与图片都在 `./content`，账号、统计与热更新主题都在 `./state`，备份和迁移只需拷贝这两个文件夹。
> - 如果服务器访问 `ghcr.io` 较慢，也可以从 [GitHub Releases](https://github.com/daniellauyu/melos/releases/latest) 下载离线包，或直接克隆源码构建：`git clone https://github.com/daniellauyu/melos.git && cd melos && docker compose up -d --build`。

---

## 第 2 步：浏览器 30 秒完成初始化

1. 打开 `http://你的服务器IP:3000/admin/setup`（本机体验打开 `http://127.0.0.1:3000/admin/setup`），填写站点标题、管理员用户名和强密码：

![填写初始化信息](./images/quickstart/01-setup-form.png)

2. 提交后，请保存页面仅展示一次的**专属随机后台入口地址**与 `API_TOKEN`：

![安装完成与专属后台入口](./images/quickstart/02-setup-done.png)

3. 进入后台「外观管理 → 主题库」，点击 **Aria · 咏叹** 的 **「启用」** 即刻生效（无需重启容器）：

![在主题库启用 Aria 主题](./images/quickstart/05-theme-library.png)

---

## 第 3 步：后续更新（核心与主题分开更）

### 更新 Aria 主题（3 秒热更新，不用重启容器）

登录后台 → **系统管理 → 版本与更新（`/admin/updates`）** → 点击 **「一键热更新 Aria」**，自动从 GitHub Releases 拉取最新主题并校验生效，随时可一键回滚：

![后台版本与更新管理页](./images/quickstart/06-updates-page.png)

![Aria 主题热更新完成并支持一键回滚](./images/quickstart/07-aria-hot-updated.png)

同一个 Aria 版本重新打包后，资源地址会随包内容更新。刷新前台页面即可加载更新后的资源。

### 更新 Melos 核心（2 行命令）

```bash
docker compose pull
docker compose up -d
```

---

发布流程为 Linux AMD64 和 ARM64 生成 GHCR 镜像与离线部署包。使用离线包、宿主机升级脚本或宝塔部署时，按[运维手册](./DEPLOYMENT.md#升级与回滚镜像)操作。

## 最终效果

配置完成后打开博客首页，即可看到完整的 Aria 主题界面：

![配置完成后的 Aria 主题博客首页](./images/quickstart/08-blog-home.png)

---

## 进阶配置（按需查看）

- **绑定域名与 HTTPS（宝塔面板 / Nginx）**：将域名反代到 `http://127.0.0.1:3000` 并开启 SSL 即可（关闭反代缓存），随后在后台「博客设置 → 常规设置」更新「博客地址」。
- **升级期间展示 503 升级页、全量备份与迁移**：详见 [完整生产运维与迁移手册](./DEPLOYMENT.md)。

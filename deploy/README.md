# 生产部署速查

上线时最短的操作路径。完整说明（含公网托管取舍、域名与备案）见 [../docs/deployment.md](../docs/deployment.md)。

## 部署形态

```text
浏览器 ──HTTPS──▶ Caddy（自动证书、安全响应头） ──内网──▶ Next.js standalone ──▶ SQLite 命名卷
```

- 应用只监听 `127.0.0.1:3000`，公网只开 80 与 443。
- SQLite 落在命名卷 `smartai_data:/app/data`。不要多副本共用同一个库。
- Caddy 只做反向代理、证书与响应头，不做缓存或负载均衡。

## 前置条件

| 项 | 要求 |
|---|---|
| 服务器 | Ubuntu 22.04 或 24.04，2 核 2 GB，磁盘 20 GB |
| 网络 | 安全组放行 22、80、443 |
| 域名 | 解析到服务器 IP。中国大陆服务器使用域名需备案，香港与海外不需要 |
| Docker | 20.10 以上，含 Compose v2；未安装时先装 |

## 上线

```bash
git clone https://github.com/Git-985/Smart-AI.git /opt/smart-ai
cd /opt/smart-ai/deploy
cp .env.example .env            # 至少填 DOMAIN，按需填模型 Key
curl -fsSL https://get.docker.com | sh   # 仅首次，已装可跳过
docker compose -f docker-compose.prod.yml up -d --build
curl -s https://$DOMAIN/api/health
```

`bootstrap.sh` 把上述步骤串起来执行，并在 `ADMIN_TOKEN` 为空时自动生成一个。
`deploy.ps1` 用于在本地 Windows 上远程编排同一套流程。

容器带健康检查：应用连续 3 次探测 `/api/health` 失败会重启；Caddy 等应用健康后才启动。

## 变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `DOMAIN` | 是 | Caddy 申请证书用，必须是解析到本机的域名 |
| `ADMIN_TOKEN` | 建议 | 政策库写接口口令。留空时写接口一律 403；`bootstrap.sh` 会自动生成 |
| `DEEPSEEK_API_KEY` | 否 | 留空则跑规则模式，功能完整 |
| `DEEPSEEK_BASE_URL`、`DEEPSEEK_MODEL` | 否 | 指向兼容端点，如本地 Ollama、vLLM |

`.env` 只存在于服务器，不进仓库，`bootstrap.sh` 写入后会改成 `600` 权限。

## 更新与备份

```bash
cd /opt/smart-ai
git pull
docker compose -f deploy/docker-compose.prod.yml up -d --build
docker run --rm -v smartai_data:/data -v $PWD:/backup alpine \
  tar czf /backup/smartai-$(date +%F).tgz -C /data .
```

备份文件包含 SQLite 主库与 WAL。恢复时停掉 app 服务，把归档解回卷内再启动。

## 排错

| 现象 | 原因 | 处理 |
|---|---|---|
| Caddy 一直申请证书失败 | 域名未解析到本机，或 80/443 未放行 | `dig $DOMAIN` 核对解析，检查安全组 |
| 页面 502 | app 容器未通过健康检查 | `docker compose logs app`，确认卷可写、端口未被占用 |
| `/api/health` 返回 `modelConfigured:false` | 未配置 Key 或端点 | 属预期；需要模型能力就补 Key，否则继续用规则模式 |
| 政策库写接口 403 | 未配置 `ADMIN_TOKEN` | 属预期，默认只读 |

## 回滚

```bash
git checkout <上一个可用提交>
docker compose -f deploy/docker-compose.prod.yml up -d --build
```

数据库按增量方式迁移：缺列时补列，内置政策条目按 `policy_id` 增量入库，已有条目不会被覆盖。
回滚到旧版本一般不需要改数据；遇到不兼容时用上文备份归档恢复。

# deploy.ps1
# Package the Smart AI project and deploy it to an Ubuntu server over SSH.
#
# Package only:
#   powershell -ExecutionPolicy Bypass -File .\deploy\deploy.ps1 -Server 127.0.0.1 -Domain test.example.com -PackageOnly
#
# Deploy (password prompt):
#   powershell -ExecutionPolicy Bypass -File .\deploy\deploy.ps1 -Server 1.2.3.4 -User root -Domain demo.example.com
#
# Deploy with a key:
#   powershell -ExecutionPolicy Bypass -File .\deploy\deploy.ps1 -Server 1.2.3.4 -Domain demo.example.com -KeyPath C:\keys\smartai.pem
#
# Deploy with secrets (recommended: keeps them out of the command line of the remote host):
#   powershell -ExecutionPolicy Bypass -File .\deploy\deploy.ps1 -Server 1.2.3.4 -Domain demo.example.com `
#     -AdminToken 'a-long-random-string' -DeepseekKey 'sk-xxxx'
#
# 完整密钥（大模型 + 百炼 + 联网核对通道），一次带全：
#   powershell -ExecutionPolicy Bypass -File .\deploy\deploy.ps1 -Server 1.2.3.4 -Domain demo.example.com `
#     -AdminToken '...' -DeepseekKey 'sk-...' -DashscopeKey 'sk-...' -BochaKey 'sk-...'
#   说明：只写本次传入的键；没传的键保留服务器 /opt/smartai/deploy/.env 里的原值。
#
# Cloud VMs that disallow root login (Oracle Cloud, AWS, GCP) use a normal user + sudo:
#   powershell -ExecutionPolicy Bypass -File .\deploy\deploy.ps1 -Server 152.70.x.x -User ubuntu -Sudo `
#     -Domain 152.70.x.x.sslip.io -KeyPath C:\keys\ssh-key.key

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Server,
  [string]$User = 'root',
  [Parameter(Mandatory = $true)][string]$Domain,
  [int]$SshPort = 22,
  [string]$KeyPath = '',
  [string]$Project = '',
  [string]$AdminToken = '',
  [string]$DeepseekKey = '',
  # 百炼（DashScope）：图片字段抽取 / 检索重排 / 政策向量化
  [string]$DashscopeKey = '',
  # 联网核对通道：任填一个即可；都不填时用无需 Key 的搜狗检索
  [string]$BochaKey = '',
  [string]$TavilyKey = '',
  [string]$SerperKey = '',
  [string]$SearchProvider = '',
  [switch]$Sudo,
  [switch]$PackageOnly
)

$ErrorActionPreference = 'Stop'

$deployDir = $PSScriptRoot
$project = if ($Project) { $Project } else { Split-Path $deployDir -Parent }
$stage = Join-Path $env:TEMP 'smartai-deploy-stage'
$zip = Join-Path $deployDir 'smartai-src.zip'

if ($Domain -notmatch '^[a-zA-Z0-9.-]+$') { throw "Invalid domain: $Domain" }
if ($Server -notmatch '^[a-zA-Z0-9.:-]+$') { throw "Invalid server: $Server" }

Write-Host '==> Staging source (excluding node_modules, .next, .git)'
if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
New-Item -ItemType Directory -Path $stage | Out-Null

$roboArgs = @(
  $project, $stage, '/E',
  # 目录排除：依赖 / 构建产物 / 版本库 / 本地数据 / 平台标记 / 测试与 CI
  # tests、.github 只在本机跑，服务器不需要，Dockerfile 的 .dockerignore 也不会把它们打进镜像。
  '/XD', 'node_modules', '.next', '.git', '.data', '.workbuddy', '.idea', 'playwright-report', 'test-results', 'deploy', 'tests', '.github', 'docs', '.vscode',
  # 文件排除：密钥 / 数据库 / 构建缓存 / 平台标记 / 临时文件 / 测试配置
  # start.*（本机启动脚本）与根目录 docker-compose.yml（本地单机编排）在 Docker 服务器上没有用途，
  # 留着反而容易被误执行；服务器统一用 deploy/docker-compose.prod.yml。
  '/XF', '.env', '.env.*', '*.sqlite', '*.sqlite-shm', '*.sqlite-wal', '*.tsbuildinfo', '.wbapp_*.genie', 'tmp-*', '.tmp-*', 'playwright.config.ts', 'vitest.config.ts', '*.log', 'start.bat', 'start.ps1', 'start.sh', 'docker-compose.yml',
  '/NFL', '/NDL', '/NJH', '/NJS', '/NP'
)
robocopy @roboArgs | Out-Null

$stageDeploy = Join-Path $stage 'deploy'
New-Item -ItemType Directory -Path $stageDeploy -Force | Out-Null
Copy-Item (Join-Path $deployDir 'docker-compose.prod.yml') $stageDeploy -Force
Copy-Item (Join-Path $deployDir 'Caddyfile') $stageDeploy -Force

# Force LF for the shell script: a CRLF shebang fails on Linux with
# "/usr/bin/env bash^M: bad interpreter".
$bootstrapText = [IO.File]::ReadAllText((Join-Path $deployDir 'bootstrap.sh')) -replace "`r`n", "`n"
[IO.File]::WriteAllText(
  (Join-Path $stageDeploy 'bootstrap.sh'),
  $bootstrapText,
  (New-Object System.Text.UTF8Encoding($false))
)

if (Test-Path $zip) { Remove-Item $zip -Force }

# Use Windows tar (bsdtar) when available: it writes forward-slash zip entries,
# which Linux unzip needs. Compress-Archive on PowerShell 5.1 writes backslashes.
$tar = Get-Command tar.exe -ErrorAction SilentlyContinue
if ($tar) {
  & tar.exe -a -c -f $zip -C $stage .
  if ($LASTEXITCODE -ne 0) { throw 'tar failed to create the zip' }
} else {
  Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal
}

$zipMb = [math]::Round((Get-Item $zip).Length / 1MB, 1)
Write-Host "==> Package: $zip ($zipMb MB)"

if ($PackageOnly) {
  Write-Host '==> PackageOnly: skip upload'
  return
}

foreach ($cmd in 'ssh', 'scp') {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
    throw "$cmd not found. Install OpenSSH Client in Windows Optional Features."
  }
}

# 保活参数：构建要跑好几分钟，期间终端没有输入输出，容易被网络中间设备判定为空闲连接而重置。
# 开启应用层心跳后，连接会一直保持，不会再出现 client_loop: send disconnect: Connection reset。
$keepAlive = @(
  '-o', 'ServerAliveInterval=20',
  '-o', 'ServerAliveCountMax=6',
  '-o', 'TCPKeepAlive=yes'
)
$sshOpts = @('-p', "$SshPort", '-o', 'StrictHostKeyChecking=accept-new') + $keepAlive
$scpOpts = @('-P', "$SshPort", '-o', 'StrictHostKeyChecking=accept-new') + $keepAlive
if ($KeyPath) {
  if (-not (Test-Path $KeyPath)) { throw "Key not found: $KeyPath" }
  $sshOpts += @('-i', $KeyPath)
  $scpOpts += @('-i', $KeyPath)
}

$envFile = Join-Path $env:TEMP 'smartai.env'
# 只把“本次明确传入”的值写进环境文件；没传的键不会被写，
# 服务器上已有 .env 里的同名值由 bootstrap.sh 原样保留。
$envLines = @("DOMAIN=$Domain")
if ($AdminToken) { $envLines += "ADMIN_TOKEN=$AdminToken" }
if ($DeepseekKey) { $envLines += "DEEPSEEK_API_KEY=$DeepseekKey" }
if ($DashscopeKey) { $envLines += "DASHSCOPE_API_KEY=$DashscopeKey" }
if ($BochaKey) { $envLines += "BOCHA_API_KEY=$BochaKey" }
if ($TavilyKey) { $envLines += "TAVILY_API_KEY=$TavilyKey" }
if ($SerperKey) { $envLines += "SERPER_API_KEY=$SerperKey" }
if ($SearchProvider) { $envLines += "WEB_SEARCH_PROVIDER=$SearchProvider" }
[IO.File]::WriteAllText(
  $envFile,
  (($envLines -join "`n") + "`n"),
  (New-Object System.Text.UTF8Encoding($false))
)

Write-Host "==> Uploading package, bootstrap and environment to ${User}@${Server}"
$remoteBase = '/root'
if ($Sudo -or $User -ne 'root') { $remoteBase = "/home/$User" }
& scp @scpOpts $zip (Join-Path $deployDir 'bootstrap.sh') $envFile "${User}@${Server}:${remoteBase}/"
if ($LASTEXITCODE -ne 0) { throw 'scp failed' }

Write-Host '==> Running bootstrap on the server (5-10 minutes)'
$remote = "DOMAIN='$Domain' bash ${remoteBase}/bootstrap.sh ${remoteBase}/smartai-src.zip"
if ($Sudo -or $User -ne 'root') {
  # Cloud images (Oracle, AWS, GCP) disallow root login; bootstrap needs root for
  # apt/ufw/docker, so escalate with sudo and point it at the uploaded env file.
  $remote = "sudo env SMART_AI_ENV_FILE='${remoteBase}/smartai.env' DOMAIN='$Domain' bash ${remoteBase}/bootstrap.sh ${remoteBase}/smartai-src.zip"
}
& ssh @sshOpts "${User}@${Server}" $remote
if ($LASTEXITCODE -ne 0) {
  # 区分两种失败：真构建错了，还是 SSH 被掐断。
  # 后者构建仍在服务器后台继续（bootstrap 用 setsid 脱离了会话），重连即可看结果。
  Write-Host ''
  Write-Host '==> remote bootstrap failed. 排查顺序：' -ForegroundColor Yellow
  Write-Host '    1) 若上面出现 Connection reset / client_loop，说明是 SSH 断线（构建可能仍在后台继续）：'
  Write-Host ('       ssh {0}@{1} "tail -f /opt/smartai/deploy/build.log"' -f $User, $Server)
  Write-Host '    2) 若构建真的报错（npm / docker），同一个日志里能看全：'
  Write-Host ('       ssh {0}@{1} "tail -40 /opt/smartai/deploy/build.log"' -f $User, $Server)
  Write-Host '    3) 构建成功但容器没起来时，手动拉起：'
  Write-Host ('       ssh {0}@{1} "cd /opt/smartai/deploy && docker compose -f docker-compose.prod.yml up -d"' -f $User, $Server)
  throw 'remote bootstrap failed'
}

Write-Host ''
Write-Host "==> Done. Open: https://$Domain"
Write-Host "==> Health: curl -fsS https://$Domain/api/health"
Write-Host "==> Logs:   ssh -p $SshPort ${User}@${Server} 'cd /opt/smartai/deploy && docker compose -f docker-compose.prod.yml logs -f --tail=100'"

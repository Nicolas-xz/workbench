$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
if (!(Test-Path -LiteralPath '.\uv.lock')) {
    Write-Host '文件不全。请右键 ZIP 选「全部解压」，再到新文件夹双击 start.cmd。'
    exit 1
}

$uv = (Get-Command uv.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
$bin = Join-Path $env:LOCALAPPDATA 'Workbench\uv'
if (!$uv) {
    $uv = Join-Path $bin 'uv.exe'
    if (!(Test-Path -LiteralPath $uv)) {
        Write-Host '工作台需要 uv 来准备 Python 和运行文件。将从官网 https://astral.sh/uv/install.ps1 下载，只装给当前用户，不需要管理员权限。'
        if ((Read-Host '同意安装吗？输入 Y 同意，N 取消') -ne 'Y') {
            Write-Host '已取消。想继续时再双击 start.cmd。'
            exit 0
        }
        $env:UV_UNMANAGED_INSTALL = $bin
        try {
            & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "`$ErrorActionPreference = 'Stop'; irm https://astral.sh/uv/install.ps1 | iex"
            if ($LASTEXITCODE -or !(Test-Path -LiteralPath $uv)) { throw 'uv' }
        } catch {
            Write-Host 'uv 没装成。请检查网络和下载权限，或从 https://docs.astral.sh/uv/ 安装后重试。'
            exit 1
        }
    }
}

Write-Host '正在准备工作台，第一次需要联网下载，请稍等几分钟。'
$env:UV_PROJECT_ENVIRONMENT = '.venv-start'
& $uv sync --no-dev --frozen
if ($LASTEXITCODE) {
    Write-Host '准备失败。请检查网络和磁盘空间，把解压后的文件夹放到可写的位置再双击。'
    exit 1
}
do { $choice = Read-Host '1 先看演示 / 2 用我自己的数据（输入 1 或 2 后按回车）' } until ($choice -in '1','2')
$env:WORKBENCH_ZONE = [TimeZoneInfo]::Local.Id
$env:WORKBENCH_DOCUMENTS = [Environment]::GetFolderPath('MyDocuments')
& '.\.venv-start\Scripts\python.exe' -X utf8 tools\launch.py $choice
if ($LASTEXITCODE) {
    Write-Host '未能正常运行。请确认文件已全部解压、数据盘已接好，按上方提示重试。'
    exit 1
}

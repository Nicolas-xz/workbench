param(
    [string]$UvInstallUrl = 'https://astral.sh/uv/install.ps1'
)
$ErrorActionPreference = 'Stop'
$EXPLAINED_EXIT = 42
$ALREADY_RUNNING_EXIT = 43

function Exit-Explained([string]$Message) {
    Write-Host $Message
    exit $EXPLAINED_EXIT
}

try {
    Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
    if (!(Test-Path -LiteralPath '.\uv.lock')) {
        Exit-Explained '文件不全。请右键 ZIP 选「全部解压」，再到新文件夹双击 start.cmd。'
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
            $safeBin = $bin.Replace("'", "''")
            $safeUrl = $UvInstallUrl.Replace("'", "''")
            try {
                & powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "`$ErrorActionPreference = 'Stop'; Remove-Item Env:UV_INSTALL_DIR -ErrorAction SilentlyContinue; `$env:UV_UNMANAGED_INSTALL = '$safeBin'; irm '$safeUrl' | iex"
                if ($LASTEXITCODE -or !(Test-Path -LiteralPath $uv)) { throw 'uv' }
            } catch {
                Exit-Explained 'uv 没装成。请检查网络和下载权限，或从 https://docs.astral.sh/uv/ 安装后重试。'
            }
        }
    }

    if (Test-Path -LiteralPath '.\.venv-start' -PathType Container) {
        Write-Host '正在启动工作台，请稍等。'
    } else {
        Write-Host '正在准备工作台，第一次需要联网下载，请稍等几分钟。'
    }
    $env:UV_PROJECT_ENVIRONMENT = '.venv-start'
    & $uv sync --no-dev --frozen
    if ($LASTEXITCODE) {
        Exit-Explained '准备失败。请检查网络和磁盘空间，把解压后的文件夹放到可写的位置再双击。'
    }
    do { $choice = Read-Host '1 先看演示 / 2 用我自己的数据（输入 1 或 2 后按回车）' } until ($choice -in '1','2')
    $env:WORKBENCH_ZONE = [TimeZoneInfo]::Local.Id
    $env:WORKBENCH_DOCUMENTS = [Environment]::GetFolderPath('MyDocuments')
    $env:WORKBENCH_LAUNCH_NOTICE = '1'
    & '.\.venv-start\Scripts\python.exe' -X utf8 tools\launch.py $choice
    if ($LASTEXITCODE -eq $ALREADY_RUNNING_EXIT) {
        Write-Host '按回车键关闭窗口…'
        $null = Read-Host
        exit 0
    }
    if ($LASTEXITCODE -eq $EXPLAINED_EXIT) {
        exit $EXPLAINED_EXIT
    }
    if ($LASTEXITCODE) {
        Exit-Explained '未能正常运行。请确认文件已全部解压、数据盘已接好，按上方提示重试。'
    }
} catch {
    $detail = $_.Exception.Message
    if ($detail) {
        Write-Host "启动过程出错：$detail"
    } else {
        Write-Host '启动过程出错。请确认文件已全部解压且文件夹可写后重试。'
    }
    exit $EXPLAINED_EXIT
}

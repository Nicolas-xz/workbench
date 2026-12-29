[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$EXPLAINED_EXIT = 42
$ALREADY_RUNNING_EXIT = 43

function Exit-Explained([string]$Message) {
    Write-Host $Message
    exit $EXPLAINED_EXIT
}

function Test-IsReparsePoint([string]$Path) {
    if (!(Test-Path -LiteralPath $Path)) { return $false }
    $item = Get-Item -LiteralPath $Path -Force
    return [bool]($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)
}

function Assert-SafeChildPath([string]$Root, [string]$ChildPath, [string]$ExpectedName) {
    $rootFull = [System.IO.Path]::GetFullPath($Root).TrimEnd('\', '/')
    $childFull = [System.IO.Path]::GetFullPath($ChildPath).TrimEnd('\', '/')
    $parentFull = [System.IO.Path]::GetDirectoryName($childFull).TrimEnd('\', '/')
    $leaf = [System.IO.Path]::GetFileName($childFull)
    if (($parentFull -ine $rootFull) -or ($leaf -ine $ExpectedName)) {
        Exit-Explained '运行环境路径异常，已停止。请重新解压后再双击 start.cmd。'
    }
}

function Test-VenvComplete([string]$VenvPath, [string]$ReadyMarker) {
    return (Test-Path -LiteralPath $VenvPath -PathType Container) -and
           (-not (Test-IsReparsePoint $VenvPath)) -and
           (Test-Path -LiteralPath $ReadyMarker -PathType Leaf) -and
           (-not (Test-IsReparsePoint $ReadyMarker)) -and
           (Test-Path -LiteralPath (Join-Path $VenvPath 'Scripts\python.exe') -PathType Leaf)
}

function Test-UvSynced([string]$UvExe) {
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $null = & $UvExe sync --no-dev --frozen --check 2>&1
        return ($LASTEXITCODE -eq 0)
    } finally {
        $ErrorActionPreference = $prevEap
    }
}

function Move-VenvAside([string]$VenvPath, [string]$AsideName) {
    for ($i = 0; $i -lt 10; $i++) {
        try {
            Rename-Item -LiteralPath $VenvPath -NewName $AsideName
            return
        } catch {
            if ($i -eq 9) {
                Exit-Explained '上次未完成的运行环境正被占用，无法重命名。请关闭相关窗口后再双击 start.cmd。'
            }
            Start-Sleep -Milliseconds 200
        }
    }
}

$venvUseLock = $null
try {
    $root = (Get-Item -LiteralPath (Split-Path -Parent $PSScriptRoot)).FullName
    Set-Location -LiteralPath $root
    if (!(Test-Path -LiteralPath '.\uv.lock')) {
        Exit-Explained '文件不全。请右键 ZIP 选「全部解压」，再到新文件夹双击 start.cmd。'
    }

    $uv = (Get-Command uv.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (!$uv) {
        if ([string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
            Exit-Explained '启动过程出错：电脑没有设置 LOCALAPPDATA 环境变量，找不到存放 uv 的位置。请先按 https://docs.astral.sh/uv/ 手动安装 uv，或在系统环境变量中设置 LOCALAPPDATA 后再双击 start.cmd。'
        }
        $bin = Join-Path $env:LOCALAPPDATA 'Workbench\uv'
        $uv = Join-Path $bin 'uv.exe'
        if (!(Test-Path -LiteralPath $uv)) {
            Write-Host '工作台需要 uv 来准备 Python 和运行文件。将从官网 https://astral.sh/uv/install.ps1 下载，只装给当前用户，不需要管理员权限。'
            if ((Read-Host '同意安装吗？输入 Y 同意，N 取消') -ne 'Y') {
                Write-Host '已取消。想继续时再双击 start.cmd。'
                exit 0
            }
            try {
                $psi = New-Object System.Diagnostics.ProcessStartInfo
                $psi.FileName = 'powershell.exe'
                $psi.Arguments = '-NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference = ''Stop''; irm ''https://astral.sh/uv/install.ps1'' | iex"'
                $psi.UseShellExecute = $false
                $psi.EnvironmentVariables.Remove('UV_INSTALL_DIR')
                $psi.EnvironmentVariables['UV_UNMANAGED_INSTALL'] = $bin
                $proc = [System.Diagnostics.Process]::Start($psi)
                try {
                    $proc.WaitForExit()
                    $installExit = $proc.ExitCode
                } finally {
                    if ($null -ne $proc) { $proc.Dispose() }
                }
                if ($installExit -or !(Test-Path -LiteralPath $uv)) { throw 'uv' }
            } catch {
                Exit-Explained 'uv 没装成。请检查网络和下载权限，或从 https://docs.astral.sh/uv/ 安装后重试。'
            }
        }
    }

    $venvPath = Join-Path $root '.venv-start'
    $readyMarker = Join-Path $venvPath '.workbench-ready'
    $prepLockPath = Join-Path $root '.workbench-prepare.lock'
    Assert-SafeChildPath $root $venvPath '.venv-start'
    Assert-SafeChildPath $root $prepLockPath '.workbench-prepare.lock'
    if (Test-IsReparsePoint $venvPath) {
        Exit-Explained '.venv-start 是链接，工作台不会改动链接指向的文件夹。请把它移走再试。'
    }
    if (Test-IsReparsePoint $prepLockPath) {
        Exit-Explained '.workbench-prepare.lock 是链接，工作台不会写入链接指向的位置。请把它移走再试。'
    }

    $env:UV_PROJECT_ENVIRONMENT = '.venv-start'
    $announcedPrepWait = $false
    $justPrepared = $false
    while ($null -eq $venvUseLock) {
        $shared = $null
        try {
            if (Test-Path -LiteralPath $prepLockPath -PathType Leaf) {
                $shared = [System.IO.File]::Open(
                    $prepLockPath,
                    [System.IO.FileMode]::Open,
                    [System.IO.FileAccess]::Read,
                    [System.IO.FileShare]::Read
                )
            }
        } catch [System.IO.IOException] {
            if (-not $announcedPrepWait) {
                Write-Host '另一个窗口正在准备，请稍等。'
                $announcedPrepWait = $true
            }
            Start-Sleep -Milliseconds 200
            continue
        }

        if ($null -ne $shared) {
            if ((Test-VenvComplete $venvPath $readyMarker) -and (Test-UvSynced $uv)) {
                if (-not $justPrepared) {
                    Write-Host '正在启动工作台，请稍等。'
                }
                $venvUseLock = $shared
                break
            }
            $shared.Dispose()
            $shared = $null
            if ($justPrepared) {
                Exit-Explained '准备完成但运行环境未通过校验。请检查文件夹权限或杀毒软件拦截后再双击 start.cmd。'
            }
        }

        $excl = $null
        try {
            $excl = [System.IO.File]::Open(
                $prepLockPath,
                [System.IO.FileMode]::OpenOrCreate,
                [System.IO.FileAccess]::ReadWrite,
                [System.IO.FileShare]::None
            )
        } catch [System.IO.IOException] {
            $probeShared = $null
            try {
                $probeShared = [System.IO.File]::Open(
                    $prepLockPath,
                    [System.IO.FileMode]::Open,
                    [System.IO.FileAccess]::Read,
                    [System.IO.FileShare]::Read
                )
            } catch [System.IO.IOException] {
                if (-not $announcedPrepWait) {
                    Write-Host '另一个窗口正在准备，请稍等。'
                    $announcedPrepWait = $true
                }
                Start-Sleep -Milliseconds 200
                continue
            }
            if ((Test-VenvComplete $venvPath $readyMarker) -and (Test-UvSynced $uv)) {
                if (-not $justPrepared) {
                    Write-Host '正在启动工作台，请稍等。'
                }
                $venvUseLock = $probeShared
                break
            }
            $probeShared.Dispose()
            Exit-Explained '另一个工作台窗口正在使用当前环境，无法重新准备。请先关闭那个工作台窗口再试。'
        }

        try {
            if (Test-IsReparsePoint $venvPath) {
                Exit-Explained '.venv-start 是链接，工作台不会改动链接指向的文件夹。请把它移走再试。'
            }
            if ((Test-VenvComplete $venvPath $readyMarker) -and (Test-UvSynced $uv)) {
                continue
            }
            $venvExists = Test-Path -LiteralPath $venvPath
            $markerExists = $venvExists -and (Test-Path -LiteralPath $readyMarker -PathType Leaf)
            if ($venvExists -and -not $markerExists) {
                Write-Host '上次没有装完，正在重新准备，可能需要联网，请稍等几分钟。'
                $prevEap = $ErrorActionPreference
                $ErrorActionPreference = 'Continue'
                try {
                    $null = & $uv venv --clear '.venv-start' 2>&1
                    $clearExit = $LASTEXITCODE
                } finally {
                    $ErrorActionPreference = $prevEap
                }
                if ($clearExit -ne 0) {
                    $asideName = ".venv-start-old-$(Get-Date -Format 'yyyyMMdd-HHmmss')-$PID-$([guid]::NewGuid().ToString('N').Substring(0,6))"
                    Move-VenvAside $venvPath $asideName
                }
            } elseif ($venvExists -and $markerExists) {
                Remove-Item -LiteralPath $readyMarker -Force -ErrorAction SilentlyContinue
                if (!(Test-Path -LiteralPath (Join-Path $venvPath 'Scripts\python.exe') -PathType Leaf)) {
                    Write-Host '上次没有装完，正在重新准备，可能需要联网，请稍等几分钟。'
                    $asideName = ".venv-start-old-$(Get-Date -Format 'yyyyMMdd-HHmmss')-$PID-$([guid]::NewGuid().ToString('N').Substring(0,6))"
                    Move-VenvAside $venvPath $asideName
                } else {
                    Write-Host '正在启动工作台，请稍等。'
                }
            } else {
                Write-Host '正在准备工作台，第一次需要联网下载，请稍等几分钟。'
            }

            & $uv sync --no-dev --frozen
            if ($LASTEXITCODE -or !(Test-Path -LiteralPath (Join-Path $venvPath 'Scripts\python.exe') -PathType Leaf)) {
                Exit-Explained '准备失败。请检查网络和磁盘空间，把解压后的文件夹放到可写的位置再双击。'
            }
            Set-Content -LiteralPath $readyMarker -Value 'ok' -Encoding UTF8
            $justPrepared = $true
        } finally {
            if ($null -ne $excl) {
                $excl.Dispose()
                $excl = $null
            }
        }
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
    Write-Host '启动过程遇到未预料的错误。请确认文件已全部解压、文件夹可写且没有被杀毒软件拦截后重新双击 start.cmd；如果仍失败，请把下面这行信息截图或复制出来排查。'
    if ($detail) {
        Write-Host $detail
    }
    exit $EXPLAINED_EXIT
} finally {
    if ($null -ne $venvUseLock) {
        $venvUseLock.Dispose()
    }
}

param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('codex', 'agy')]
    [string]$Provider
)

$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8

function Find-CollectorExecutable {
    param([string]$Name, [string]$DefaultLocation)

    foreach ($directory in ($env:PATH -split ';')) {
        $directory = $directory.Trim('"')
        if ($directory -notmatch '^(?:[A-Za-z]:[\\/]|\\\\)') { continue }
        $path = Join-Path $directory $Name
        if ([IO.File]::Exists($path)) { return $path }
    }
    if ($DefaultLocation -and [IO.File]::Exists($DefaultLocation)) { return $DefaultLocation }
    throw 'Quota executable unavailable.'
}

function Read-CollectorChunk {
    param($Collector)

    $remaining = $Collector.Timeout - [int]$Collector.Clock.ElapsedMilliseconds
    if ($remaining -le 0) { throw 'Quota request timed out.' }
    $task = $Collector.Process.StandardOutput.ReadAsync($Collector.Chunk, 0, $Collector.Chunk.Length)
    if (-not $task.Wait($remaining)) { throw 'Quota request timed out.' }
    $count = $task.Result
    $Collector.Read += $count
    if ($Collector.Read -gt 1MB) { throw 'Quota response too large.' }
    if ($count -gt 0) {
        $Collector.Pending += [string]::new($Collector.Chunk, 0, $count)
    }
    return $count
}

function Send-CodexRequest {
    param($Collector, [string]$Method, [hashtable]$Params, [int]$Id = 0)

    $message = @{ method = $Method; params = $Params }
    if ($Id) { $message.id = $Id }
    $Collector.Process.StandardInput.WriteLine((ConvertTo-Json -InputObject $message -Depth 5 -Compress))
    $Collector.Process.StandardInput.Flush()
}

function Read-CodexReply {
    param($Collector, [int]$Id)

    while ($true) {
        $newline = $Collector.Pending.IndexOf("`n")
        if ($newline -lt 0) {
            if ((Read-CollectorChunk $Collector) -eq 0) { throw 'Codex closed its response stream.' }
            continue
        }
        $message = ConvertFrom-Json -InputObject ($Collector.Pending.Substring(0, $newline))
        $Collector.Pending = $Collector.Pending.Substring($newline + 1)
        if ($message.method -or $message.id -ne $Id) { continue }
        if ($message.error -or $null -eq $message.result) { throw 'Codex request failed.' }
        return $message.result
    }
}

function Get-CodexSnapshot {
    param($Collector)

    Send-CodexRequest $Collector 'initialize' @{ clientInfo = @{
        name = 'herdr_agent_quota'; title = 'Herdr Agent Quota'; version = '1.0.0'
    } } 1
    $null = Read-CodexReply $Collector 1
    Send-CodexRequest $Collector 'initialized' @{}
    Send-CodexRequest $Collector 'account/read' @{ refreshToken = $false } 2
    $account = (Read-CodexReply $Collector 2).account
    if ($account.type -ne 'chatgpt') { return $null }
    Send-CodexRequest $Collector 'account/rateLimits/read' @{} 3
    $limits = Read-CodexReply $Collector 3

    $now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $windows = @{}
    $legacy = $limits.rateLimits
    if ($legacy.limitId -and $legacy.limitId -ne 'codex') { $legacy = $null }
    foreach ($bucket in @($limits.rateLimitsByLimitId.codex, $legacy)) {
        foreach ($window in @($bucket.primary, $bucket.secondary)) {
            $kind = switch ($window.windowDurationMins) {
                { $_ -in 299, 300 } { 'five_hour' }
                { $_ -in 10079, 10080 } { 'weekly' }
                default { $null }
            }
            if (-not $kind -or $windows.ContainsKey($kind)) { continue }
            $used = $window.usedPercent
            $reset = $window.resetsAt
            if ($used -isnot [ValueType] -or $used -is [bool] -or $used -lt 0 -or $used -gt 100 -or
                $reset -isnot [ValueType] -or $reset -is [bool] -or $reset -le $now -or $reset -ge 9007199254740992) { continue }
            $windows[$kind] = @{ kind = $kind; remaining_percent = 100 - $used; resets_at = $reset }
        }
    }
    if (-not $windows.Count) { return $null }
    return @{
        fetched_at_unix = $now
        windows = @('five_hour', 'weekly' | ForEach-Object { if ($windows.ContainsKey($_)) { $windows[$_] } })
    }
}

$process = $null
$started = $false
try {
    $local = [Environment]::GetFolderPath('LocalApplicationData')
    $startInfo = [Diagnostics.ProcessStartInfo]::new()
    $startInfo.UseShellExecute = $false
    $startInfo.CreateNoWindow = $true
    $startInfo.RedirectStandardInput = $true
    $startInfo.RedirectStandardOutput = $true
    $startInfo.RedirectStandardError = $true
    $startInfo.StandardOutputEncoding = $utf8
    $startInfo.WorkingDirectory = [Environment]::GetFolderPath('UserProfile')
    if ($Provider -eq 'codex') {
        $startInfo.FileName = Find-CollectorExecutable 'codex.exe' (Join-Path $local 'Programs\OpenAI\Codex\bin\codex.exe')
        $startInfo.Arguments = 'app-server --listen stdio://'
        $timeout = 24000
    } else {
        $startInfo.FileName = Find-CollectorExecutable 'agy.exe' (Join-Path $local 'agy\bin\agy.exe')
        $startInfo.Arguments = 'usage --json'
        $timeout = 12500
    }

    $process = [Diagnostics.Process]::new()
    $process.StartInfo = $startInfo
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $started = $process.Start()
    $process.BeginErrorReadLine()
    $collector = @{ Process = $process; Clock = $clock; Timeout = $timeout; Chunk = [char[]]::new(4096); Pending = ''; Read = 0 }
    if ($Provider -eq 'codex') {
        $snapshot = Get-CodexSnapshot $collector
        ConvertTo-Json -InputObject $snapshot -Depth 5 -Compress
    } else {
        $process.StandardInput.Close()
        while ((Read-CollectorChunk $collector) -ne 0) {}
        $remaining = $timeout - [int]$clock.ElapsedMilliseconds
        if ($remaining -le 0 -or -not $process.WaitForExit($remaining) -or $process.ExitCode -ne 0) {
            throw 'Antigravity quota request failed.'
        }
        $collector.Pending
    }
} catch {
    [Console]::Error.WriteLine('Agent Quota request failed.')
    exit 1
} finally {
    if ($started) {
        $process.StandardInput.Close()
        if (-not $process.WaitForExit(250)) {
            try { $process.Kill() } catch [InvalidOperationException] {}
            $null = $process.WaitForExit(1000)
        }
    }
    if ($process) { $process.Dispose() }
}

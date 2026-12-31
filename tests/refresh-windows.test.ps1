$ErrorActionPreference = 'Stop'
$helper = Join-Path $env:AGENT_QUOTA_INSTALL_PATH 'refresh-windows.ps1'
$fixtureRoot = Join-Path ([IO.Path]::GetTempPath()) ('agent quota fixture ' + [Guid]::NewGuid().ToString('N'))
$bin = New-Item -ItemType Directory -Path $fixtureRoot
$previousPath = $env:PATH

try {
    $codex = Join-Path $bin.FullName 'codex.exe'
    Add-Type -OutputAssembly $codex -OutputType ConsoleApplication -TypeDefinition @'
using System;

public static class QuotaFixture {
    public static int Main(string[] args) {
        if (args.Length == 2 && args[0] == "usage" && args[1] == "--json") {
            Console.WriteLine("{\"status\":\"SUCCESS\",\"command\":{\"name\":\"usage\",\"data\":{\"groups\":[]}}}");
            return 0;
        }
        if (args.Length != 3 || args[0] != "app-server" || args[1] != "--listen" || args[2] != "stdio://") return 2;

        if (!ReadMethod("initialize")) return 3;
        Console.WriteLine("{\"id\":1,\"result\":{}}");
        if (!ReadMethod("initialized") || !ReadMethod("account/read")) return 4;
        Console.WriteLine("{\"id\":2,\"result\":{\"account\":{\"type\":\"chatgpt\",\"email\":\"fake@example.invalid\"}}}");
        if (!ReadMethod("account/rateLimits/read")) return 5;
        Console.WriteLine("{\"id\":3,\"result\":{\"rateLimits\":{\"primary\":{\"windowDurationMins\":300,\"usedPercent\":40,\"resetsAt\":4070908800},\"secondary\":{\"windowDurationMins\":10080,\"usedPercent\":8,\"resetsAt\":4070908800}}}}");
        return 0;
    }

    private static bool ReadMethod(string name) {
        string line = Console.ReadLine();
        return line != null && line.Contains("\"" + name + "\"");
    }
}
'@
    Copy-Item -LiteralPath $codex -Destination (Join-Path $bin.FullName 'agy.exe')
    $env:PATH = "$($bin.FullName);$previousPath"

    $raw = & powershell.exe -NoLogo -NoProfile -NonInteractive -File $helper codex
    if ($LASTEXITCODE -ne 0) { throw 'Windows Codex fixture failed.' }
    $snapshot = $raw | ConvertFrom-Json
    if ($raw -match 'fake@example' -or $snapshot.windows.Count -ne 2 -or
        $snapshot.windows[0].kind -ne 'five_hour' -or $snapshot.windows[0].remaining_percent -ne 60 -or
        $snapshot.windows[1].kind -ne 'weekly' -or $snapshot.windows[1].remaining_percent -ne 92) {
        throw 'Unexpected Windows Codex snapshot.'
    }

    $raw = & powershell.exe -NoLogo -NoProfile -NonInteractive -File $helper agy
    if ($LASTEXITCODE -ne 0) { throw 'Windows Antigravity fixture failed.' }
    $report = $raw | ConvertFrom-Json
    if ($report.status -ne 'SUCCESS' -or $report.command.name -ne 'usage') {
        throw 'Unexpected Windows Antigravity report.'
    }
} finally {
    $env:PATH = $previousPath
    foreach ($name in @('codex.exe', 'agy.exe')) {
        $file = Join-Path $bin.FullName $name
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    Remove-Item -LiteralPath $bin.FullName
}

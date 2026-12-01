# Unit test for scripts/ci/redis-ping.ps1. Not run by CI (no Windows unit job); run it
# by hand on any machine with a Redis-compatible server:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/ci/redis-ping.test.ps1 -RedisPort 56379
# Exit 0 when every case holds, 1 otherwise.
param([int]$RedisPort = 6379)

. (Join-Path $PSScriptRoot 'redis-ping.ps1')
$failures = 0
function Check([string]$name, [bool]$ok, [string]$detail = '') {
  if ($ok) { Write-Output "PASS  $name $detail" } else { Write-Output "FAIL  $name $detail"; $script:failures++ }
}

# A port nothing listens on: take a free ephemeral port, then release it.
$probe = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
$probe.Start(); $closedPort = $probe.LocalEndpoint.Port; $probe.Stop()

# 1. A live Redis answers +PONG.
$sw = [Diagnostics.Stopwatch]::StartNew()
$r = Test-RedisPing -Port $RedisPort
Check "live Redis on 127.0.0.1:$RedisPort answers PING" ($r -eq $true) "($($sw.ElapsedMilliseconds) ms)"

# 2. A closed port is false, promptly.
$sw.Restart()
$r = Test-RedisPing -Port $closedPort
Check "closed port $closedPort is not ready" ($r -eq $false) "($($sw.ElapsedMilliseconds) ms)"
Check "closed port answers within the 2 s connect bound" ($sw.ElapsedMilliseconds -lt 3000)

# 3. An open port that never answers PING (not Redis) is false, bounded by the read timeout.
$silent = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
$silent.Start(); $silentPort = $silent.LocalEndpoint.Port
try {
  $sw.Restart()
  $r = Test-RedisPing -Port $silentPort -TimeoutMs 1000
  Check "open but silent port $silentPort is not ready" ($r -eq $false) "($($sw.ElapsedMilliseconds) ms)"
  Check "silent port is bounded by the read timeout" ($sw.ElapsedMilliseconds -lt 3000)
} finally { $silent.Stop() }

# 4. Wait-RedisPing: true at once on the live server, false after the deadline on a closed port.
$sw.Restart()
$r = Wait-RedisPing -Port $RedisPort -TimeoutSeconds 5
Check "Wait-RedisPing on the live server" ($r -eq $true) "($($sw.ElapsedMilliseconds) ms)"
$sw.Restart()
$r = Wait-RedisPing -Port $closedPort -TimeoutSeconds 3
$ms = $sw.ElapsedMilliseconds
Check "Wait-RedisPing on a closed port gives up" ($r -eq $false) "($ms ms)"
Check "Wait-RedisPing honours its deadline (3 s, < 6 s)" ($ms -ge 2500 -and $ms -lt 6000)

if ($failures -gt 0) { Write-Output "$failures case(s) failed"; exit 1 }
Write-Output 'all cases passed'
exit 0

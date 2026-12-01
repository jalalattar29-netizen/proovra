# Redis readiness probe over a raw TCP socket: sends the inline command "PING\r\n"
# and requires the reply "+PONG". No redis-cli / memurai-cli path is needed, so the
# probe works the moment the port answers, whatever the Redis-compatible server is.
#
# Dot-source it:   . scripts/ci/redis-ping.ps1
#   Test-RedisPing -Port 6379                  -> $true / $false (one attempt)
#   Wait-RedisPing -Port 6379 -TimeoutSeconds 30 -> $true / $false (retries until the deadline)
#
# Used by .github/workflows/uc1-browser-acceptance.yml (windows-acceptance, step
# "Native infrastructure"). Works in Windows PowerShell 5.1 and pwsh 7.
# Tested by scripts/ci/redis-ping.test.ps1.

function Test-RedisPing {
  param(
    [string]$HostName = '127.0.0.1',
    [int]$Port = 6379,
    [int]$TimeoutMs = 2000
  )
  $client = $null
  try {
    $client = New-Object System.Net.Sockets.TcpClient
    $connect = $client.ConnectAsync($HostName, $Port)
    if (-not $connect.Wait($TimeoutMs)) { return $false }
    if (-not $client.Connected) { return $false }
    $stream = $client.GetStream()
    $stream.ReadTimeout = $TimeoutMs
    $stream.WriteTimeout = $TimeoutMs
    $ping = [System.Text.Encoding]::ASCII.GetBytes("PING`r`n")
    $stream.Write($ping, 0, $ping.Length)
    $reply = ''
    $buf = New-Object byte[] 64
    # A reply can arrive split; read until the first line ends (bounded by ReadTimeout).
    while ($reply -notmatch "`n" -and $reply.Length -lt 256) {
      $n = $stream.Read($buf, 0, $buf.Length)
      if ($n -le 0) { break }
      $reply += [System.Text.Encoding]::ASCII.GetString($buf, 0, $n)
    }
    return $reply.StartsWith('+PONG')
  } catch {
    return $false
  } finally {
    if ($client) { $client.Close() }
  }
}

function Wait-RedisPing {
  param(
    [string]$HostName = '127.0.0.1',
    [int]$Port = 6379,
    [int]$TimeoutSeconds = 30
  )
  $deadline = [DateTime]::UtcNow.AddSeconds($TimeoutSeconds)
  do {
    $left = [int][Math]::Max(1, ($deadline - [DateTime]::UtcNow).TotalMilliseconds)
    if (Test-RedisPing -HostName $HostName -Port $Port -TimeoutMs ([Math]::Min(2000, $left))) { return $true }
    if ([DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 1000 }
  } while ([DateTime]::UtcNow -lt $deadline)
  return $false
}

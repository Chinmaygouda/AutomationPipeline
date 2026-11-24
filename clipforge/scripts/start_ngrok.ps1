# ClipForge ngrok Tunnel Starter
Write-Host "Checking ngrok status for ClipForge Media Bridge..." -ForegroundColor Cyan

$running = Get-Process ngrok -ErrorAction SilentlyContinue
if (-not $running) {
    Write-Host "Starting ngrok daemon on port 8000..." -ForegroundColor Yellow
    Start-Process ngrok -ArgumentList "http 8000" -WindowStyle Hidden
    Start-Sleep -Seconds 2
}

try {
    $tunnels = (Invoke-RestMethod -Uri "http://127.0.0.1:4040/api/tunnels").tunnels
    if ($tunnels) {
        $publicUrl = $tunnels[0].public_url
        Write-Host "ngrok tunnel is ACTIVE: $publicUrl" -ForegroundColor Green
        Write-Host "MEDIA_BRIDGE_BASE_URL=$publicUrl" -ForegroundColor Gray
    }
} catch {
    Write-Host "ngrok started but web API not responding yet. Check 'ngrok http 8000' manually." -ForegroundColor Red
}


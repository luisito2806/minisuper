# Activa HTTPS para entrar a la tienda desde la ciudad con Tailscale.
#
# Ejecutar en la computadora de la tienda, en PowerShell COMO ADMINISTRADOR:
#   powershell -ExecutionPolicy Bypass -File scripts\certificado-tailscale.ps1
#
# Antes, en https://login.tailscale.com/admin/dns activa "MagicDNS" y
# "HTTPS Certificates" (una sola vez por cuenta).
#
# Lo que hace:
#   1. Pide a Tailscale un certificado para el nombre de esta computadora
#      (por ejemplo tienda.tu-red.ts.net). Es un certificado real: el
#      navegador no muestra avisos.
#   2. Anota HTTPS_CERT, HTTPS_KEY, HTTPS_PORT, HTTPS_NOMBRE y HOST=0.0.0.0 en .env.
#   3. Abre el puerto 3443 en el firewall SOLO para la red de Tailscale.
#   4. Crea una tarea programada que renueva el certificado cada semana
#      (dura 90 dias); el servidor lo vuelve a leer solo, sin reiniciar.
#
# Con HTTPS activo, desde la ciudad se entra a https://<nombre>:3443 y el
# HTTP normal (puerto 3000) queda solo para esta computadora.
#
# -SoloRenovar: solo pide el certificado otra vez (lo usa la tarea programada).
# -Datos <carpeta>: carpeta del .env (si no, se busca sola).

param([switch]$SoloRenovar, [string]$Datos)

$ErrorActionPreference = 'Stop'

function Buscar-CarpetaDatos {
    if ($Datos) { return $Datos }
    if ($env:MINISUPER_DATOS) { return $env:MINISUPER_DATOS }
    $instalada = Join-Path $env:ProgramData 'MiniSuper'
    if (Test-Path (Join-Path $instalada '.env')) { return $instalada }
    return (Split-Path -Parent $PSScriptRoot)
}

$carpeta = Buscar-CarpetaDatos
$envFile = Join-Path $carpeta '.env'
if (-not (Test-Path $envFile)) {
    Write-Host "No se encontro el archivo .env en $carpeta. Instala primero el Mini Super." -ForegroundColor Red
    exit 1
}

$tailscale = Get-Command tailscale -ErrorAction SilentlyContinue
if (-not $tailscale) {
    $tailscale = Join-Path $env:ProgramFiles 'Tailscale\tailscale.exe'
    if (-not (Test-Path $tailscale)) {
        Write-Host 'No se encontro Tailscale. Instalalo e inicia sesion (paso 2 de INSTALACION.md).' -ForegroundColor Red
        exit 1
    }
} else {
    $tailscale = $tailscale.Source
}

$estado = & $tailscale status --json | ConvertFrom-Json
$nombre = "$($estado.Self.DNSName)".TrimEnd('.')
if (-not $nombre) {
    Write-Host 'Tailscale no tiene nombre para esta computadora. Activa MagicDNS en la consola de Tailscale.' -ForegroundColor Red
    exit 1
}

$certDir = Join-Path $carpeta 'certificado'
New-Item -ItemType Directory -Force -Path $certDir | Out-Null
$cert = Join-Path $certDir 'minisuper.crt'
$llave = Join-Path $certDir 'minisuper.key'

& $tailscale cert --cert-file $cert --key-file $llave $nombre
if ($LASTEXITCODE -ne 0) {
    Write-Host 'Tailscale no entrego el certificado. Revisa que "HTTPS Certificates" este activo en la consola de Tailscale.' -ForegroundColor Red
    exit 1
}
Write-Host "Certificado listo para $nombre"
if ($SoloRenovar) { exit 0 }

# La llave solo la leen los administradores, el sistema y este usuario
# (SID en lugar de nombres: en Windows en espanol se llaman distinto).
icacls $llave /inheritance:r /grant:r '*S-1-5-32-544:F' '*S-1-5-18:F' "${env:USERDOMAIN}\${env:USERNAME}:R" | Out-Null

# .env: se reemplazan las lineas de HTTPS y HOST.
$quitar = '^\s*(HTTPS_CERT|HTTPS_KEY|HTTPS_PORT|HTTPS_NOMBRE|HOST)\s*='
$lineas = @(Get-Content $envFile | Where-Object { $_ -notmatch $quitar })
$lineas += '# HTTPS con el certificado de Tailscale (scripts\certificado-tailscale.ps1)'
$lineas += "HTTPS_CERT=$cert"
$lineas += "HTTPS_KEY=$llave"
$lineas += 'HTTPS_PORT=3443'
$lineas += "HTTPS_NOMBRE=$nombre"
$lineas += 'HOST=0.0.0.0'
Set-Content -Path $envFile -Value $lineas -Encoding ascii

# Firewall: 3443 solo para Tailscale (100.64.0.0/10).
Remove-NetFirewallRule -DisplayName 'Mini Super HTTPS (Tailscale)' -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName 'Mini Super HTTPS (Tailscale)' -Direction Inbound -Protocol TCP -LocalPort 3443 `
    -RemoteAddress '100.64.0.0/10' -Action Allow | Out-Null

# Renovacion semanal (domingo 3:30 a. m.), como SYSTEM.
$accion = New-ScheduledTaskAction -Execute 'powershell.exe' `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -SoloRenovar -Datos `"$carpeta`""
$cuando = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At '3:30AM'
Register-ScheduledTask -TaskName 'MiniSuper - renovar certificado' -Action $accion -Trigger $cuando `
    -User 'SYSTEM' -RunLevel Highest -Force | Out-Null

Write-Host ''
Write-Host 'HTTPS configurado.' -ForegroundColor Green
Write-Host "Reinicia la computadora (o el Mini Super) y entra desde la ciudad a: https://${nombre}:3443"

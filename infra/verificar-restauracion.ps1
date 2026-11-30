<#
.SYNOPSIS
  Prueba de recuperacion (Fase 11): copia y restauracion de una BD y
  re-aplicacion de migraciones, sobre BDs temporales que se borran al final.

.DESCRIPTION
  1. pg_dump (formato custom) de la BD de origen (por defecto erp_dev).
  2. Crea erp_restore_<sello> y restaura la copia (pg_restore --no-owner).
  3. Aplica `npm run db:migrate` sobre la restaurada: no debe quedar ninguna
     migracion pendiente (mismo numero antes y despues).
  4. Compara recuentos de tablas clave y las cabeceras de la cadena de
     auditoria (ultimo numero y hash por empresa) entre origen y restaurada.
  5. Crea erp_migrate_<sello> vacia y aplica TODAS las migraciones desde
     cero: deben quedar tantas como entradas tiene drizzle/meta/_journal.json.
  Limpieza en `finally`: borra las dos BDs temporales y la copia (salvo
  -ConservarCopia). Solo toca lo que crea; nunca modifica la BD de origen.
  (Fichero solo ASCII: Windows PowerShell 5.1 lee los .ps1 sin BOM como ANSI.)

.EXAMPLE
  .\infra\verificar-restauracion.ps1
  .\infra\verificar-restauracion.ps1 -Origen erp_dev -ConservarCopia
#>
param(
  [string]$Origen = 'erp_dev',
  [string]$Usuario = 'erp',
  [string]$Clave = 'erp',
  [string]$Servidor = 'localhost',
  [int]$Puerto = 5432,
  [switch]$ConservarCopia
)

$ErrorActionPreference = 'Stop'
$Raiz = Split-Path $PSScriptRoot -Parent

function Ruta-BinPg([string]$Exe) {
  $c = Get-Command $Exe -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  $p = Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending |
    ForEach-Object { Join-Path $_.FullName "bin\$Exe" } |
    Where-Object { Test-Path $_ } |
    Select-Object -First 1
  if (-not $p) { throw "No encuentro $Exe (instala PostgreSQL o anadelo al PATH)" }
  return $p
}

$Psql = Ruta-BinPg 'psql.exe'
$PgDump = Ruta-BinPg 'pg_dump.exe'
$PgRestore = Ruta-BinPg 'pg_restore.exe'

$Sello = Get-Date -Format 'yyyyMMddHHmmss'
$Restaurada = "erp_restore_$Sello"
$Vacia = "erp_migrate_$Sello"
$Copia = Join-Path $env:TEMP "erp_backup_$Sello.dump"
$Tablas = @(
  'companies', 'users', 'projects', 'invoices', 'journal_entries',
  'journal_entry_lines', 'fiscal_periods', 'audit_log', 'audit_chain_heads',
  'close_checklist_items', 'close_policies', 'allocation_runs'
)
$Creadas = @()
$script:Fallos = @()

function Sql([string]$Bd, [string]$Consulta) {
  $out = & $Psql -h $Servidor -p $Puerto -U $Usuario -d $Bd -v ON_ERROR_STOP=1 -tAc $Consulta
  if ($LASTEXITCODE -ne 0) { throw "psql fallo en $Bd" }
  return ($out | Out-String).Trim()
}

function Migraciones([string]$Bd) {
  [int](Sql $Bd 'select count(*) from drizzle.__drizzle_migrations')
}

function Migrar([string]$Bd) {
  $env:DATABASE_URL = "postgres://${Usuario}:${Clave}@${Servidor}:${Puerto}/${Bd}"
  Push-Location $Raiz
  try {
    npm run db:migrate --silent 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "db:migrate fallo sobre $Bd" }
  } finally {
    Pop-Location
    Remove-Item Env:DATABASE_URL -ErrorAction SilentlyContinue
  }
}

function Comprobar([string]$Nombre, $Esperado, $Obtenido) {
  $ok = "$Esperado" -eq "$Obtenido"
  if (-not $ok) { $script:Fallos += $Nombre }
  [pscustomobject]@{ Control = $Nombre; Origen = $Esperado; Copia = $Obtenido; OK = $ok }
}

$env:PGPASSWORD = $Clave
$inicio = Get-Date
try {
  Write-Host "1/5 Copia de $Origen (pg_dump -Fc)..." -ForegroundColor Cyan
  & $PgDump -h $Servidor -p $Puerto -U $Usuario -Fc -f $Copia $Origen
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump fallo' }
  $tam = [math]::Round((Get-Item $Copia).Length / 1MB, 2)
  Write-Host "    copia: $Copia ($tam MB)"

  Write-Host "2/5 Restauracion en $Restaurada..." -ForegroundColor Cyan
  Sql 'postgres' "create database $Restaurada" | Out-Null
  $Creadas += $Restaurada
  & $PgRestore -h $Servidor -p $Puerto -U $Usuario --no-owner --exit-on-error -d $Restaurada $Copia
  if ($LASTEXITCODE -ne 0) { throw 'pg_restore fallo' }

  Write-Host '3/5 Re-aplicacion de migraciones sobre la restaurada...' -ForegroundColor Cyan
  $antes = Migraciones $Restaurada
  Migrar $Restaurada
  $despues = Migraciones $Restaurada

  Write-Host '4/5 Comparacion origen <-> restaurada...' -ForegroundColor Cyan
  $informe = @()
  $informe += Comprobar 'migraciones (sin pendientes)' $antes $despues
  $informe += Comprobar 'migraciones origen = copia' (Migraciones $Origen) $despues
  foreach ($t in $Tablas) {
    $q = "select count(*) from $t"
    $informe += Comprobar "filas $t" (Sql $Origen $q) (Sql $Restaurada $q)
  }
  $cab = "select coalesce(string_agg(company_id::text || ':' || last_sequence_number || ':' || last_entry_hash, ',' order by company_id), '') from audit_chain_heads"
  $informe += Comprobar 'cabeceras cadena de auditoria' (Sql $Origen $cab) (Sql $Restaurada $cab)

  Write-Host '5/5 Migracion completa desde cero sobre una BD vacia...' -ForegroundColor Cyan
  Sql 'postgres' "create database $Vacia" | Out-Null
  $Creadas += $Vacia
  Migrar $Vacia
  $diario = (Get-Content (Join-Path $Raiz 'packages\db\drizzle\meta\_journal.json') -Raw | ConvertFrom-Json).entries.Count
  $informe += Comprobar 'migraciones desde cero = _journal' $diario (Migraciones $Vacia)
  $informe += Comprobar 'tabla de la ultima migracion' 'close_policies' (Sql $Vacia "select coalesce(to_regclass('public.close_policies')::text, '')")

  $informe | Format-Table -AutoSize | Out-String | Write-Host
  $seg = [math]::Round(((Get-Date) - $inicio).TotalSeconds, 1)
  if ($script:Fallos.Count -gt 0) {
    Write-Host "FALLO: $($script:Fallos -join '; ') ($seg s)" -ForegroundColor Red
    exit 1
  }
  Write-Host "OK: copia restaurable, migraciones al dia y desde cero ($seg s)" -ForegroundColor Green
} finally {
  foreach ($bd in $Creadas) {
    try { Sql 'postgres' "drop database if exists $bd with (force)" | Out-Null } catch { Write-Host "No se pudo borrar $bd" -ForegroundColor Yellow }
  }
  if (-not $ConservarCopia -and (Test-Path $Copia)) { Remove-Item $Copia -Force }
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
}

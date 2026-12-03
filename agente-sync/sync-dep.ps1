<#
.SYNOPSIS
  Agente local de sincronizacao da pasta de rede -> plataforma Prospeccao Starlink.

.DESCRIPTION
  O sistema roda num Cloudflare Worker (nuvem) que NAO enxerga a pasta de rede
  (U:\Matriz\Back office\Dep / \\192.168.172.145\Documentos\...). Este agente roda
  DENTRO da rede da Bradel, le a pasta, detecta se algum ARQUIVO OFICIAL mudou
  (hash) e, se mudou, EMPURRA o arquivo para o Worker (/api/sync/ingest), que
  reimporta na base. Sao DOIS oficiais na raiz (cada um enviado so quando o SEU
  hash muda):
    - "Cadastros Starlink - consolidado Oficial.xlsx" -> import das fichas (o
      CADASTRAL da planilha PREVALECE; comercial/status do app fica protegido).
    - "Vivensis_Instaladores_Status_Bradel.xlsx" -> ingestao por aba (Capilaridade
      VSM autoritativa, status de cadastro e enriquecimento de contato).
  Em dias uteis (seg-sex) as 09:00, 13:00 e 17:00 (BRT), via Agendador de Tarefas
  do Windows (ver instalar-tarefa.ps1). Ver LEIA-ME.md.

  Incremental: so calcula o hash SHA-256 de arquivos cujo tamanho/data mudou
  (nao re-hasheia tudo) e so envia um oficial quando ele realmente muda. Resiliente:
  se a pasta estiver indisponivel, registra a falha no servidor, MANTEM o ultimo
  estado valido e sai (o Agendador re-tenta); um envio que falha preserva o hash
  anterior daquele arquivo para re-tentar na proxima execucao.

.PARAMETER Now
  Execucao manual imediata (testes / necessidade extraordinaria). Marca origem='manual'.

.PARAMETER ConfigPath
  Caminho de um JSON de configuracao (padrao: config.local.json ao lado do script).
#>
[CmdletBinding()]
param(
  [switch]$Now,
  [string]$ConfigPath
)

$ErrorActionPreference = 'Stop'
# TLS 1.2 explicito (necessario no Windows PowerShell 5.1 para falar com o Worker).
try { [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12 } catch {}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

# --------------------------------------------------------------------------
# Configuracao
# --------------------------------------------------------------------------
# Defaults (podem ser sobrescritos pelo config.local.json ou variaveis de ambiente).
$cfg = [ordered]@{
  # UNC e preferido: funciona mesmo quando o drive U: nao esta mapeado (ex.: tarefa
  # agendada rodando sem a sessao do usuario). O U: entra como fallback.
  PastaOrigem   = '\\192.168.172.145\Documentos\Matriz\Back office\Dep'
  PastaFallback = 'U:\Matriz\Back office\Dep'
  # Arquivos OFICIAIS (raiz da pasta) que alimentam a base. Cada um e enviado de
  # forma independente e so quando o SEU hash muda. O Worker roteia pelo nome:
  # o consolidado -> import de fichas; a planilha Vivensis -> ingestao por aba.
  ArquivosOficiais = @(
    'Cadastros Starlink - consolidado Oficial.xlsm',
    'Vivensis_Instaladores_Status_Bradel.xlsx'
  )
  # Compat retro: se um config antigo so tiver "ArquivoMestre", ele e usado.
  ArquivoMestre = 'Cadastros Starlink - consolidado Oficial.xlsm'
  ApiBase       = 'https://prospeccao-starlink.bradel.workers.dev'
  Token         = ''
}

if (-not $ConfigPath) { $ConfigPath = Join-Path $ScriptDir 'config.local.json' }
if (Test-Path -LiteralPath $ConfigPath) {
  try {
    $json = Get-Content -LiteralPath $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($k in @($cfg.Keys)) { if ($json.PSObject.Properties.Name -contains $k -and $json.$k) { $cfg[$k] = $json.$k } }
  } catch { Write-Warning "config.local.json invalido: $($_.Exception.Message)" }
}
# Variavel de ambiente tem a ultima palavra no token (nao fica em disco).
if ($env:SYNC_TOKEN) { $cfg.Token = $env:SYNC_TOKEN }

$Origem = if ($Now) { 'manual' } else { 'agendado' }

# --------------------------------------------------------------------------
# Estado + log (persistem entre execucoes; sobrevivem a reinicios)
# --------------------------------------------------------------------------
$StateDir  = Join-Path $env:ProgramData 'ProspeccaoStarlink'
if (-not (Test-Path -LiteralPath $StateDir)) { New-Item -ItemType Directory -Path $StateDir -Force | Out-Null }
$StateFile = Join-Path $StateDir 'sync-state.json'
$LogFile   = Join-Path $StateDir 'sync.log'

function Write-Log {
  param([string]$Msg, [string]$Nivel = 'INFO')
  $linha = "{0} [{1}] {2}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Nivel, $Msg
  Write-Host $linha
  try {
    Add-Content -LiteralPath $LogFile -Value $linha -Encoding UTF8
    # Log rolante simples: trunca se passar de ~2 MB.
    if ((Get-Item -LiteralPath $LogFile).Length -gt 2MB) {
      $tail = Get-Content -LiteralPath $LogFile -Tail 500
      Set-Content -LiteralPath $LogFile -Value $tail -Encoding UTF8
    }
  } catch {}
}

function Load-State {
  if (Test-Path -LiteralPath $StateFile) {
    try {
      $raw = Get-Content -LiteralPath $StateFile -Raw -Encoding UTF8 | ConvertFrom-Json
      $map = @{}
      foreach ($p in $raw.PSObject.Properties) { $map[$p.Name] = $p.Value }
      return $map
    } catch { Write-Log "sync-state.json ilegivel, recomecando do zero: $($_.Exception.Message)" 'WARN' }
  }
  return @{}
}

function Save-State {
  param([hashtable]$Map)
  # Salvo SO apos ack do servidor (integridade: um envio que falhou nao "consome"
  # a mudanca — na proxima execucao o agente tenta de novo).
  ($Map | ConvertTo-Json -Depth 5) | Set-Content -LiteralPath $StateFile -Encoding UTF8
}

# --------------------------------------------------------------------------
# HTTP (com retentativa) — §6 politica de retentativa
# --------------------------------------------------------------------------
function Invoke-WithRetry {
  param([scriptblock]$Acao, [int]$Tentativas = 3)
  for ($t = 1; $t -le $Tentativas; $t++) {
    try { return & $Acao }
    catch {
      if ($t -eq $Tentativas) { throw }
      $espera = [Math]::Pow(2, $t) # 2s, 4s
      Write-Log "Tentativa $t falhou ($($_.Exception.Message)). Nova tentativa em ${espera}s." 'WARN'
      Start-Sleep -Seconds $espera
    }
  }
}

# Executa um scriptblock com TIMEOUT rigido. Motivo: a varredura da pasta de rede
# (Get-ChildItem sobre SMB) pode PENDURAR indefinidamente quando a tarefa agendada
# roda com a sessao bloqueada/ociosa — foi a causa das execucoes 9h/13h/17h "nao
# rodarem" (travavam ANTES do log "Varredura" e seguravam o proximo gatilho ate o
# limite de 1h).
#
# Roda o bloco num RUNSPACE proprio (outra thread, MESMO processo) e espera no
# maximo $TimeoutSec. No timeout, ABANDONA o runspace: NAO chama Stop()/Dispose()
# porque uma thread presa em I/O NATIVO de SMB nao responde ao cancelamento e esses
# metodos tambem pendurariam (foi exatamente onde Start-Job/Stop-Job travou numa
# tentativa anterior). A thread orfa morre quando o processo encerra (segundos
# depois); guardamos a referencia para o GC nao finaliza-la (finalizar bloquearia).
# NAO usa processo-filho: evita o custo de spawn por chamada e o erro 0xC0000142
# (DLL init) ao criar processos em sessao nao-interativa. O bloco e auto-contido
# (so enxerga os -ArgumentList e tipos .NET — nenhuma funcao/var deste script).
function Invoke-ComTimeout {
  param([scriptblock]$Acao, [int]$TimeoutSec = 90, [object[]]$ArgumentList = @())
  $ps = [System.Management.Automation.PowerShell]::Create()
  $null = $ps.AddScript($Acao.ToString())
  foreach ($a in $ArgumentList) { $null = $ps.AddArgument($a) }
  $handle = $ps.BeginInvoke()
  if ($handle.AsyncWaitHandle.WaitOne([TimeSpan]::FromSeconds($TimeoutSec))) {
    try {
      # NAO desembrulhar via .BaseObject: as note-properties de um PSCustomObject
      # vivem no wrapper PSObject, nao no BaseObject (extrai-lo zera as propriedades).
      $arr = @($ps.EndInvoke($handle))
      if ($arr.Count -eq 1) { return $arr[0] }
      return $arr
    } finally { try { $ps.Dispose() } catch {} }
  }
  # Timeout: abandona o runspace (ver cabecalho) e guarda a referencia viva.
  if (-not $script:RunspacesAbandonados) { $script:RunspacesAbandonados = New-Object System.Collections.ArrayList }
  [void]$script:RunspacesAbandonados.Add($ps)
  throw [System.TimeoutException]::new("Operacao de rede excedeu ${TimeoutSec}s (conexao SMB travada?).")
}

function Post-Run {
  # Registra uma execucao SEM arquivo (falha / sem alteracao). Nunca lanca:
  # o monitoramento nao pode derrubar o agente nem o sistema (§6).
  param([hashtable]$Payload)
  try {
    $uri = ($cfg.ApiBase.TrimEnd('/')) + '/api/sync/run'
    Invoke-WithRetry { Invoke-RestMethod -Method Post -Uri $uri -Headers @{ 'X-Sync-Token' = $cfg.Token } `
        -ContentType 'application/json; charset=utf-8' -Body ($Payload | ConvertTo-Json -Compress) -TimeoutSec 60 } | Out-Null
    Write-Log "Execucao registrada no servidor (status=$($Payload.status))."
  } catch { Write-Log "Nao consegui registrar a execucao no servidor: $($_.Exception.Message)" 'WARN' }
}

# Le os bytes de um arquivo tolerando que ele esteja ABERTO por outro processo
# (ex.: o mestre aberto no Excel). FileShare.ReadWrite evita o erro "esta sendo
# usado por outro processo".
function Get-FileBytesShared {
  param([string]$Path)
  $fs = [System.IO.File]::Open($Path, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::ReadWrite)
  try { $ms = [System.IO.MemoryStream]::new(); $fs.CopyTo($ms); return $ms.ToArray() }
  finally { $fs.Dispose() }
}

function Get-Sha256 {
  param([string]$Path)
  $bytes = Get-FileBytesShared $Path
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($sha.ComputeHash($bytes))).Replace('-', '').ToLower() }
  finally { $sha.Dispose() }
}

function Post-Ingest {
  # Envia o arquivo-mestre (multipart) via System.Net.Http — funciona tanto no
  # Windows PowerShell 5.1 quanto no PowerShell 7+ (nao depende de -Form). Os nomes
  # das partes vao com ASPAS (name="x"), exigidas pelo parser de FormData do workerd.
  param([string]$FilePath, [string]$Sha, [hashtable]$Counts)
  Add-Type -AssemblyName System.Net.Http
  $uri = ($cfg.ApiBase.TrimEnd('/')) + '/api/sync/ingest'
  return Invoke-WithRetry {
    $client = [System.Net.Http.HttpClient]::new()
    try {
      $client.Timeout = [TimeSpan]::FromMinutes(5)
      $content = [System.Net.Http.MultipartFormDataContent]::new()
      $addCampo = {
        param($parte, $nome, $arquivo)
        $cd = [System.Net.Http.Headers.ContentDispositionHeaderValue]::new('form-data')
        $cd.Name = '"' + $nome + '"'
        if ($arquivo) { $cd.FileName = '"' + $arquivo + '"' }
        $parte.Headers.ContentDisposition = $cd
        $content.Add($parte)
      }
      $bytes = Get-FileBytesShared $FilePath
      $fc = [System.Net.Http.ByteArrayContent]::new($bytes)
      $fc.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::new('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      & $addCampo $fc 'arquivo' ([System.IO.Path]::GetFileName($FilePath))
      & $addCampo ([System.Net.Http.StringContent]::new($Sha)) 'sha256' $null
      & $addCampo ([System.Net.Http.StringContent]::new($Origem)) 'origem' $null
      foreach ($k in $Counts.Keys) { & $addCampo ([System.Net.Http.StringContent]::new([string]$Counts[$k])) $k $null }
      $req = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Post, $uri)
      $req.Headers.Add('X-Sync-Token', $cfg.Token)
      $req.Content = $content
      $resp = $client.SendAsync($req).GetAwaiter().GetResult()
      $body = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
      if (-not $resp.IsSuccessStatusCode) { throw "HTTP $([int]$resp.StatusCode): $body" }
      return $body
    } finally { $client.Dispose() }
  }
}

# Casa um arquivo oficial na RAIZ da pasta de forma INSENSIVEL A EXTENSAO: o
# nome-base (sem extensao) tem de bater e a extensao tem de ser de Excel. Assim a
# troca de formato (.xlsx <-> .xlsm <-> .xls <-> .xlsb) NAO quebra o sync. O Worker
# ja roteia pelo conteudo do nome (nao pela extensao) e o SheetJS le os 4 formatos.
# Preferencia: (1) nome EXATO igual ao da config; (2) unico Excel com o mesmo
# nome-base na raiz; se houver mais de um, usa o mais recente (mtime) e avisa.
$ExtsExcel = @('.xlsx', '.xlsm', '.xlsb', '.xls')
function Find-OficialKey {
  param([hashtable]$Estado, [string]$NomeOficial, [string[]]$Exts)
  $exato = $Estado.Keys | Where-Object { $_ -ieq $NomeOficial } | Select-Object -First 1
  if ($exato) { return $exato }
  $base = [System.IO.Path]::GetFileNameWithoutExtension($NomeOficial)
  $cands = @($Estado.Keys | Where-Object {
      ($_ -notmatch '\\') -and
      ([System.IO.Path]::GetFileNameWithoutExtension($_) -ieq $base) -and
      ($Exts -contains ([System.IO.Path]::GetExtension($_)).ToLower())
    })
  if ($cands.Count -eq 0) { return $null }
  if ($cands.Count -eq 1) { return $cands[0] }
  $escolha = $cands | Sort-Object { [DateTime]$Estado[$_].mtime } -Descending | Select-Object -First 1
  Write-Log ("Mais de um Excel com nome-base '{0}' na raiz ({1}). Usando o mais recente: {2}." -f $base, ($cands -join ', '), $escolha) 'WARN'
  return $escolha
}

# --------------------------------------------------------------------------
# Execucao
# --------------------------------------------------------------------------
Write-Log "===== Sincronizacao ($Origem) ====="

if (-not $cfg.Token) {
  Write-Log "SYNC_TOKEN nao configurado (config.local.json ou variavel de ambiente). Abortando." 'ERROR'
  exit 2
}

# 1) Resolve a pasta (UNC -> fallback U:). Pasta indisponivel = falha registrada,
#    estado preservado, saida limpa (Agendador re-tenta). §6
$pasta = $null
foreach ($cand in @($cfg.PastaOrigem, $cfg.PastaFallback)) {
  if (-not $cand) { continue }
  # Test-Path tambem sob timeout: numa conexao SMB travada ele pendura igual.
  $existe = $false
  try { $existe = [bool](Invoke-ComTimeout -TimeoutSec 30 -ArgumentList @($cand) -Acao { param($p) Test-Path -LiteralPath $p }) }
  catch { Write-Log "Checagem de '$cand' excedeu o timeout (rede travada?): $($_.Exception.Message)" 'WARN' }
  if ($existe) { $pasta = $cand; break }
}
if (-not $pasta) {
  $msg = "Pasta de rede indisponivel (tentei: $($cfg.PastaOrigem) e $($cfg.PastaFallback))."
  Write-Log $msg 'ERROR'
  Post-Run @{ origem = $Origem; status = 'falha'; mensagem = $msg }
  exit 1
}
Write-Log "Pasta: $pasta"

$estadoAnterior = Load-State
$estadoNovo = @{}
$novos = 0; $modificados = 0; $inalterados = 0

# 2) Varredura. A RAIZ (onde vivem os arquivos oficiais) e lida primeiro, barato e
#    SOB TIMEOUT. O censo recursivo das subpastas (ex.: BKP\, Backups\) e
#    BEST-EFFORT, tambem sob timeout: se a rede travar, desiste das subpastas (a
#    contagem fica parcial, logado abaixo) mas os oficiais da raiz garantem a
#    importacao. Assim um SMB pendurado nunca segura o agente por 1h — era a causa
#    das execucoes agendadas "nao rodarem". As subpastas so alimentam contadores
#    informativos (nenhum arquivo delas e enviado).
try {
  $raiz = @(Invoke-ComTimeout -TimeoutSec 60 -ArgumentList @($pasta) -Acao {
    param($p)
    Get-ChildItem -LiteralPath $p -File -Force -ErrorAction Stop |
      ForEach-Object { [PSCustomObject]@{ Name = $_.Name; FullName = $_.FullName; Length = $_.Length; LastWriteTimeUtc = $_.LastWriteTimeUtc } }
  })
} catch {
  $msg = "Falha/timeout ao ler a raiz da pasta: $($_.Exception.Message)"
  Write-Log $msg 'ERROR'
  Post-Run @{ origem = $Origem; status = 'falha'; mensagem = $msg }
  exit 1
}
$censoParcial = $false
$subs = @()
try {
  $subs = @(Invoke-ComTimeout -TimeoutSec 90 -ArgumentList @($pasta) -Acao {
    param($p)
    foreach ($d in (Get-ChildItem -LiteralPath $p -Directory -Force -ErrorAction Stop)) {
      Get-ChildItem -LiteralPath $d.FullName -Recurse -File -Force -ErrorAction SilentlyContinue |
        ForEach-Object { [PSCustomObject]@{ Name = $_.Name; FullName = $_.FullName; Length = $_.Length; LastWriteTimeUtc = $_.LastWriteTimeUtc } }
    }
  })
} catch {
  $censoParcial = $true
  Write-Log "Censo das subpastas excedeu o timeout/falhou ($($_.Exception.Message)); seguindo so com a raiz. Os oficiais estao na raiz, entao a IMPORTACAO nao e afetada (so os contadores ficam parciais)." 'WARN'
}
$arquivos = @($raiz) + @($subs)

$prefixo = $pasta.TrimEnd('\') + '\'
foreach ($a in $arquivos) {
  # Ignora arquivos de bloqueio/temporarios do Office (~$...): transitorios e
  # normalmente inacessiveis; so geram ruido na varredura.
  if ($a.Name.StartsWith('~$')) { continue }
  $rel = $a.FullName
  if ($rel.StartsWith($prefixo, [StringComparison]::OrdinalIgnoreCase)) { $rel = $rel.Substring($prefixo.Length) }
  $mtime = $a.LastWriteTimeUtc.ToString('o')
  $size = $a.Length
  $ant = $estadoAnterior[$rel]
  $hash = $null
  if ($ant -and ([long]$ant.size -eq $size) -and ([string]$ant.mtime -eq $mtime) -and $ant.sha256) {
    $hash = [string]$ant.sha256   # inalterado: reaproveita hash (nao re-hasheia)
  } else {
    try { $hash = Get-Sha256 $a.FullName } catch { Write-Log "Nao consegui ler $rel ($($_.Exception.Message))" 'WARN'; continue }
  }
  if (-not $ant) { $novos++ }
  elseif ([string]$ant.sha256 -ne $hash) { $modificados++ }
  else { $inalterados++ }
  $estadoNovo[$rel] = [ordered]@{ size = $size; mtime = $mtime; sha256 = $hash }
}
# Censo parcial (subpastas puladas por timeout): preserva o estado anterior das
# chaves de SUBPASTA que nao foram varridas, para nao marca-las como "removidas"
# nem perder seus hashes (serao reavaliadas num ciclo com a rede saudavel). A raiz
# e sempre varrida, entao remocoes de arquivo na raiz continuam sendo detectadas.
if ($censoParcial) {
  foreach ($k in @($estadoAnterior.Keys)) {
    if (($k -match '\\') -and (-not $estadoNovo.ContainsKey($k))) { $estadoNovo[$k] = $estadoAnterior[$k] }
  }
}
# Removidos: estavam no estado anterior e nao aparecem agora.
$removidos = @($estadoAnterior.Keys | Where-Object { -not $estadoNovo.ContainsKey($_) }).Count
$encontrados = $estadoNovo.Count

$counts = @{
  arquivos_encontrados = $encontrados; novos = $novos; modificados = $modificados
  removidos = $removidos; inalterados = $inalterados
}
Write-Log ("Varredura: {0} arquivos | novos={1} modificados={2} removidos={3} inalterados={4}{5}" -f `
    $encontrados, $novos, $modificados, $removidos, $inalterados, $(if ($censoParcial) { ' (censo PARCIAL: subpastas puladas por timeout)' } else { '' }))
if ($censoParcial) { $counts.censo_parcial = 1 }

# 3) Arquivos OFICIAIS: envia cada um que mudou (hash != ultimo enviado). Casa
#    SOMENTE o arquivo na RAIZ da pasta (Find-OficialKey ignora homonimos em
#    subpastas, ex.: BKP\...), de forma INSENSIVEL A EXTENSAO (xlsx/xlsm/xls/xlsb)
#    — a config pode listar qualquer uma. Cada arquivo e independente: um pode
#    mudar e o outro nao.
$oficiais = @($cfg.ArquivosOficiais | Where-Object { $_ })
if (-not $oficiais -or $oficiais.Count -eq 0) { $oficiais = @($cfg.ArquivoMestre) }  # compat retro

$algoMudou = $false; $algumErro = $false; $enviados = 0
foreach ($nomeOficial in $oficiais) {
  $chave = Find-OficialKey -Estado $estadoNovo -NomeOficial $nomeOficial -Exts $ExtsExcel
  if (-not $chave) {
    Write-Log "Arquivo oficial nao encontrado na raiz da pasta: $nomeOficial (nenhum Excel com esse nome-base)" 'WARN'
    $algumErro = $true
    continue
  }
  $hAtual = [string]$estadoNovo[$chave].sha256
  $hAnt   = if ($estadoAnterior[$chave]) { [string]$estadoAnterior[$chave].sha256 } else { '' }
  if ($hAtual -eq $hAnt -and $hAnt) {
    Write-Log "[$nomeOficial] sem alteracao (hash igual ao ultimo). Nada a importar."
    continue
  }
  $algoMudou = $true
  $caminho = Join-Path $pasta $chave
  # 4) Mudou (ou 1a execucao): envia o arquivo cru. O Worker reimporta e confere
  #    o hash dele (defesa dupla contra reprocesso).
  Write-Log "[$nomeOficial] mudou. Enviando para importacao ($caminho)..."
  try {
    $resp = Post-Ingest -FilePath $caminho -Sha $hAtual -Counts $counts
    Write-Log "[$nomeOficial] Resposta do servidor: $resp"
    $enviados++
  } catch {
    Write-Log "[$nomeOficial] Falha ao enviar/importar: $($_.Exception.Message)" 'ERROR'
    $algumErro = $true
    # Preserva o estado ANTERIOR deste arquivo (restaura o hash antigo) para que a
    # mudanca que falhou seja re-tentada na proxima execucao e nao se perca.
    if ($estadoAnterior.ContainsKey($chave)) { $estadoNovo[$chave] = $estadoAnterior[$chave] }
    else { $estadoNovo.Remove($chave) }
  }
}

# Estado salvo SEMPRE: os arquivos que falharam tiveram o hash anterior restaurado
# acima (serao re-tentados); os que foram OK ou estavam inalterados ficam marcados.
Save-State $estadoNovo

if ($algumErro) {
  Post-Run (@{ origem = $Origem; status = 'falha'; mensagem = "Falha em 1+ arquivo(s) oficial(is) ($enviados enviado(s) com sucesso)." } + $counts)
  Write-Log "===== Fim (com falha em arquivo oficial) ====="
  exit 1
}
if (-not $algoMudou) {
  Post-Run (@{ origem = $Origem; status = 'sem_alteracao'; mensagem = 'Nenhum arquivo oficial mudou.' } + $counts)
  Write-Log "===== Fim (sem alteracao) ====="
  exit 0
}
Write-Log "===== Fim (importado: $enviados arquivo(s)) ====="
exit 0

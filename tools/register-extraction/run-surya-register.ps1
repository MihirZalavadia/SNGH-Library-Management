param(
  [int]$StartPage = 1,
  [int]$EndPage = 0
)

$ErrorActionPreference = 'Stop'
$projectDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$inputDir = (Resolve-Path (Join-Path $projectDir '..\Register images')).Path
$outputDir = Join-Path $projectDir 'register-extraction-output\surya-pages'
$cli = Join-Path $PSScriptRoot '.venv-surya\Scripts\surya_ocr.exe'
$model = Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'local-models') -Recurse -File -Filter 'surya-2.gguf' | Select-Object -First 1
$mmproj = Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot 'local-models') -Recurse -File -Filter 'surya-2-mmproj.gguf' | Select-Object -First 1
$llama = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages') -Recurse -File -Filter 'llama-server.exe' -ErrorAction SilentlyContinue | Select-Object -First 1

if (!(Test-Path -LiteralPath $cli)) { throw "Surya CLI not found: $cli" }
if (!$model) { throw 'Local Surya GGUF model was not found.' }
if (!$mmproj) { throw 'Local Surya multimodal projector was not found.' }
if (!$llama) { throw 'llama-server.exe was not found in the WinGet packages folder.' }

$env:LLAMA_CPP_BINARY = $llama.FullName
$env:SURYA_GGUF_LOCAL_MODEL_PATH = $model.FullName
$env:SURYA_GGUF_LOCAL_MMPROJ_PATH = $mmproj.FullName
$env:SURYA_INFERENCE_PARALLEL = '1'
$env:SURYA_INFERENCE_KEEP_ALIVE = 'true'

$images = @(Get-ChildItem -LiteralPath $inputDir -File | Where-Object Extension -match '^\.(jpg|jpeg|png|webp)$' | Sort-Object `
  @{ Expression = { if ($_.BaseName -match '^(.*?) \(\d+\)$') { $Matches[1] } else { $_.BaseName } } }, `
  @{ Expression = { if ($_.BaseName -match ' \((\d+)\)$') { [int]$Matches[1] } else { 0 } } })
if ($EndPage -le 0 -or $EndPage -gt $images.Count) { $EndPage = $images.Count }
if ($StartPage -lt 1 -or $StartPage -gt $EndPage) { throw "Invalid page range $StartPage-$EndPage." }

New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
Write-Output "Local Surya batch: pages $StartPage-$EndPage of $($images.Count)"

for ($number = $StartPage; $number -le $EndPage; $number++) {
  $image = $images[$number - 1]
  $pageDir = Join-Path $outputDir ('page-{0:D3}' -f $number)
  $existing = Get-ChildItem -LiteralPath $pageDir -Recurse -File -Filter 'results.json' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($existing) {
    Write-Output "[$number/$($images.Count)] checkpoint exists: $($image.Name)"
    continue
  }

  New-Item -ItemType Directory -Path $pageDir -Force | Out-Null
  Write-Output "[$number/$($images.Count)] OCR started: $($image.Name)"
  & $cli $image.FullName --output_dir $pageDir --keep_server
  if ($LASTEXITCODE -ne 0) { throw "Surya failed on page $number ($($image.Name))." }

  $created = Get-ChildItem -LiteralPath $pageDir -Recurse -File -Filter 'results.json' -ErrorAction SilentlyContinue | Select-Object -First 1
  if (!$created) { throw "Surya returned successfully but no results.json was found for page $number." }
  Write-Output "[$number/$($images.Count)] OCR saved: $($image.Name)"

  & node (Join-Path $PSScriptRoot 'import-surya-results.mjs')
  if ($LASTEXITCODE -ne 0) { throw "Could not convert Surya output for page $number." }
  & node (Join-Path $PSScriptRoot 'extract-register.mjs') --checkpoints-only
  if ($LASTEXITCODE -ne 0) { throw "Could not refresh the review workbook after page $number." }
}

Write-Output 'Local Surya batch complete.'

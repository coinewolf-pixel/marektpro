# Ставит пакеты Store на этот Windows так же, как их поставит магазин, и смотрит, что программы работают.
# Подпись временная: в Store пакет подписывает Microsoft.
$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$out = Join-Path $PWD "store-check"
New-Item -ItemType Directory -Force $out | Out-Null
$kit = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin\10.*\x64\signtool.exe" | Sort-Object FullName | Select-Object -Last 1
$check = "C:\Program Files (x86)\Windows Kits\10\App Certification Kit\appcert.exe"
$publisher = if ($env:STORE_PUBLISHER) { $env:STORE_PUBLISHER } else { "CN=MarketPro Test" }
$cert = New-SelfSignedCertificate -Type Custom -Subject $publisher -KeyUsage DigitalSignature -FriendlyName "MarketPro check" -CertStoreLocation "Cert:\CurrentUser\My" -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.3", "2.5.29.19={text}")
Export-Certificate -Cert $cert -FilePath "$env:TEMP\check.cer" | Out-Null
Import-Certificate -FilePath "$env:TEMP\check.cer" -CertStoreLocation "Cert:\LocalMachine\TrustedPeople" | Out-Null

function Save-Screen([string]$name) {
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $shot = New-Object System.Drawing.Bitmap $area.Width, $area.Height
  [System.Drawing.Graphics]::FromImage($shot).CopyFromScreen($area.Location, [System.Drawing.Point]::Empty, $area.Size)
  $shot.Save((Join-Path $out "$name.png"))
}

foreach ($app in @(
    @{ Name = "pos"; Id = "MarketProPOS"; Exe = "MarketPro POS"; Data = "@marketpro\desktop (Store)"; File = "marketpro.sqlite" },
    @{ Name = "accountant"; Id = "MarketProAccountant"; Exe = "MarketPro Accountant"; Data = "marketpro-accountant (Store)"; File = "Partitions\accountant" })) {
  Write-Host "== $($app.Name)"
  $file = Get-ChildItem "apps/desktop/release-store/$($app.Name)/*.appx" | Select-Object -First 1
  $copy = Join-Path $env:TEMP $file.Name
  Copy-Item $file.FullName $copy -Force
  & $kit.FullName sign /fd SHA256 /sha1 $cert.Thumbprint $copy
  if ($LASTEXITCODE -ne 0) { throw "signtool" }
  Add-AppxPackage -Path $copy
  $package = Get-AppxPackage | Where-Object { $_.Publisher -eq $publisher -and $_.InstallLocation -and (Test-Path (Join-Path $_.InstallLocation "app\$($app.Exe).exe")) } | Select-Object -First 1
  if (-not $package) { throw "Пакет не установился" }
  Write-Host "Версия $($package.Version), семейство $($package.PackageFamilyName)"
  if ($package.Version -match "^0\.") { throw "Store не принимает версию, которая начинается с нуля" }
  (New-Object -ComObject Shell.Application).MinimizeAll()
  Start-Process "shell:AppsFolder\$($package.PackageFamilyName)!$($app.Id)"
  Start-Sleep -Seconds 25
  Save-Screen $app.Name
  $running = @(Get-Process | Where-Object { $_.ProcessName -eq $app.Exe })
  if ($running.Count -lt 2) { throw "Программа не запустилась" }
  $window = $running | Where-Object { $_.MainWindowTitle } | Select-Object -First 1
  Write-Host "Процессов $($running.Count), окно «$($window.MainWindowTitle)»"
  if (-not $window) { throw "Окна нет" }
  # второй запуск показывает то же окно, а не открывает вторую программу
  Start-Process "shell:AppsFolder\$($package.PackageFamilyName)!$($app.Id)"
  Start-Sleep -Seconds 6
  $again = @(Get-Process | Where-Object { $_.ProcessName -eq $app.Exe -and $_.MainWindowTitle })
  if ($again.Count -ne 1) { throw "Открылось окон: $($again.Count)" }
  # данные лежат в хранилище пакета, отдельно от обычной установки
  $own = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalCache\Roaming\$($app.Data)"
  if (-not (Test-Path (Join-Path $own $app.File))) { Get-ChildItem "$env:LOCALAPPDATA\Packages\$($package.PackageFamilyName)" -Recurse -Depth 5 | Select-Object -First 40 FullName | Out-Host; throw "Нет данных в $own" }
  Get-Process | Where-Object { $_.ProcessName -eq $app.Exe } | Stop-Process -Force
  Start-Sleep -Seconds 2
  Remove-AppxPackage -Package $package.PackageFullName
  # тот же набор проверок, который Microsoft запускает при приёме программы
  $report = Join-Path $out "$($app.Name)-certification.xml"
  & $check reset | Out-Null
  & $check test -appxpackagepath $copy -reportoutputpath $report | Select-Object -Last 3 | Out-Host
  if (Test-Path $report) {
    [xml]$result = Get-Content $report -Encoding UTF8
    Write-Host "Сертификация: $($result.REPORT.OVERALL_RESULT)"
    foreach ($test in $result.SelectNodes("//TEST")) {
      $verdict = $test.RESULT.InnerText.Trim()
      if ($verdict -ne "PASS") {
        Write-Host "  $verdict$(if ($test.OPTIONAL -eq 'TRUE') { ' (необязательно)' }): $($test.NAME)"
        foreach ($message in $test.SelectNodes("MESSAGES/MESSAGE")) { Write-Host "      $($message.TEXT)" }
      }
    }
  } else { Write-Host "Отчёта сертификации нет" }
  Write-Host "OK"
}

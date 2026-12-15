param(
  [Parameter(Mandatory = $false)]
  [string]$GitHubUser = "",
  [Parameter(Mandatory = $false)]
  [string]$RepoName = "TellMeFinanceInfomation"
)

Set-Location "C:\Work\TelMeFinaInfo"

if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  Write-Host "Git이 아직 설치되어 있지 않습니다. 먼저 아래 명령으로 Git을 설치한 뒤 PowerShell을 다시 열어 실행해 주세요:" -ForegroundColor Yellow
  Write-Host "  winget install --id Git.Git -e --source winget" -ForegroundColor Cyan
  exit 1
}

if (-not (Test-Path ".git")) {
  git init
  git branch -M main
}

git config user.name "yunminDad"
git config user.email "thkim73@gmail.com"
git add .
git commit -m "feat: initial TellMeFinanceInfomation web app"

if ($GitHubUser) {
  $remoteUrl = "https://github.com/$GitHubUser/$RepoName.git"
  $existing = git remote get-url origin 2>$null
  if ($LASTEXITCODE -eq 0) {
    git remote set-url origin $remoteUrl
  } else {
    git remote add origin $remoteUrl
  }
  Write-Host "원격 저장소 연결 완료: $remoteUrl" -ForegroundColor Green
  Write-Host "GitHub에서 빈 저장소($RepoName)를 만든 뒤 아래 명령으로 푸시하세요:" -ForegroundColor Cyan
  Write-Host "  git push -u origin main" -ForegroundColor White
} else {
  Write-Host "로컬 Git 커밋 완료! GitHub 연결 시 아래처럼 실행하세요:" -ForegroundColor Green
  Write-Host "  .\scripts\setup-github.ps1 -GitHubUser <본인GitHub아이디>" -ForegroundColor Cyan
}

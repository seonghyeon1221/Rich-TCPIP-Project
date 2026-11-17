#!/usr/bin/env bash
# GitHub 에 올리기 (rich-server 폴더에서: bash tools/publish_github.sh https://github.com/<아이디>/<저장소>.git)
#  - 먼저 GitHub 에서 빈 저장소를 만들어 두세요 (README/.gitignore 추가 옵션은 끄기).
#  - 이 컴퓨터의 git 로그인/설정을 그대로 씁니다. 비밀 값(.env)과 생성물(app/, node_modules/)은 올리지 않습니다.
set -euo pipefail
cd "$(dirname "$0")/.."

REMOTE="${1:-}"
if [ -z "$REMOTE" ]; then
  echo "사용법: bash tools/publish_github.sh https://github.com/<아이디>/<저장소>.git" >&2
  exit 1
fi

[ -d .git ] || git init -b main

# 안전 점검: 비밀 값 파일이 추적 대상이 아닌지
if ! git check-ignore -q .env; then
  echo "[중단] .env 가 .gitignore 에 없습니다. 올리면 비밀번호가 공개됩니다." >&2
  exit 1
fi
if git ls-files --error-unmatch .env >/dev/null 2>&1; then
  echo "[중단] .env 가 이미 git 에 추적 중입니다. 'git rm --cached .env' 로 빼고 다시 실행하세요." >&2
  exit 1
fi

# 커밋 작성자 정보가 없으면 안내 (이 저장소에만 적용되게 설정하세요)
if [ -z "$(git config user.name || true)" ] || [ -z "$(git config user.email || true)" ]; then
  echo "[안내] git 작성자 정보가 없습니다. 아래 두 줄을 먼저 실행하세요 (이 저장소에만 적용):" >&2
  echo "  git config user.name \"이름\"" >&2
  echo "  git config user.email \"GitHub 에 등록한 이메일 또는 noreply 주소\"" >&2
  exit 1
fi

git add -A

# 보안 점검 1) .env 의 비밀 값(비밀번호/키/토큰 등)이 올라갈 파일 안에 그대로 들어 있지 않은지 (값은 화면에 출력하지 않음)
if [ -f .env ]; then
  SECRETS_FILE="$(mktemp)"
  trap 'rm -f "$SECRETS_FILE"' EXIT
  grep -E '^[A-Za-z0-9_]*(SECRET|PEPPER|PASSWORD|TOKEN|KEY)[A-Za-z0-9_]*=' .env | sed 's/^[^=]*=//' | awk 'length($0) >= 6' > "$SECRETS_FILE" || true
  if [ -s "$SECRETS_FILE" ]; then
    LEAKED="$(git ls-files -z --cached | xargs -0 grep -IlF -f "$SECRETS_FILE" -- 2>/dev/null | grep -v '^\.env\.example$' || true)"
    if [ -n "$LEAKED" ]; then
      echo "[중단] .env 의 비밀 값이 다음 파일에 들어 있습니다. 지우고 다시 실행하세요:" >&2
      echo "$LEAKED" >&2
      exit 1
    fi
  fi
fi
# 보안 점검 2) 키/인증서/서비스 계정 파일, 개인 경로, 개인키 문구, 토큰 모양 문자열
BADFILES="$(git ls-files | grep -E '\.(pem|key|p8|p12|pfx|jks|keystore)$|google-services\.json|GoogleService-Info\.plist|service-?account.*\.json|firebase-adminsdk|(^|/)\.env$|(^|/)local\.properties$|(^|/)key\.properties$' || true)"
if [ -n "$BADFILES" ]; then
  echo "[중단] 올라가면 안 되는 보안 관련 파일이 있습니다:" >&2
  echo "$BADFILES" >&2
  exit 1
fi
PATTERN='BEGIN [A-Z ]*PRIVATE KEY|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|sk-[A-Za-z0-9_-]{30,}|AIza[0-9A-Za-z_-]{30,}|eyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}|/Users/[A-Za-z0-9._-]+/|/home/[a-z0-9._-]+/'
HITS="$(git ls-files -z --cached | xargs -0 grep -InE -- "$PATTERN" 2>/dev/null | grep -v '^tools/publish_github\.sh:' | head -10 || true)"
if [ -n "$HITS" ]; then
  echo "[중단] 비밀 값이나 개인 경로로 보이는 내용이 있습니다 (값은 가려서 표시):" >&2
  echo "$HITS" | cut -c1-60 >&2
  exit 1
fi
echo "[보안 점검 통과] 비밀 값/키 파일/개인 경로 없음"

echo "---- 올라갈 파일 (처음 30개) ----"
git status --short | head -30
echo "---------------------------------"
if git status --short | grep -E '(^|/)\.env$|node_modules/|^.. app/' >/dev/null; then
  echo "[중단] 올라가면 안 되는 파일이 섞여 있습니다. 위 목록을 확인하세요." >&2
  exit 1
fi

git commit -m "리치 앱: 서버(Node/Express/MySQL) + Flutter 클라이언트" || echo "(커밋할 변경 없음)"
git branch -M main
git remote remove origin 2>/dev/null || true
git remote add origin "$REMOTE"
git push -u origin main
echo "완료: $REMOTE"

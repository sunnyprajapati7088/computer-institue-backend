#!/usr/bin/env bash
# Publish this folder to the two GitHub repositories.
#
#   bash scripts/publish.sh web "Message"   -> github.com/sunnyprajapati7088/computer-institue          (Vercel builds it)
#   bash scripts/publish.sh api "Message"   -> github.com/sunnyprajapati7088/computer-institue-backend  (Render builds it)
#
# One working folder, two git histories kept in .git-web and .git-api (both git-ignored). Each repository gets only
# its own parts plus the shared contract (packages/shared), always at the same paths as here, so no build path
# changes. Both repos are PUBLIC: .gitignore keeps every .env file out, and the script refuses to continue if a
# file that looks like a secret is about to be committed.
set -euo pipefail
cd "$(dirname "$0")/.."

target="${1:-}"
msg="${2:-}"
if [ -z "$target" ] || [ -z "$msg" ]; then
  echo "Usage: bash scripts/publish.sh web|api \"Commit message\"" >&2
  exit 2
fi

common=(.editorconfig .gitignore .nvmrc README.md PROJECT_PLAN.md docs packages/shared scripts/publish.sh)
case "$target" in
  web)
    dir=.git-web
    url=https://github.com/sunnyprajapati7088/computer-institue.git
    paths=("${common[@]}" apps/web tests .github/workflows/ci-web.yml)
    ;;
  api)
    dir=.git-api
    url=https://github.com/sunnyprajapati7088/computer-institue-backend.git
    # backup.yml is left out on purpose: the repo is public, so backup files would be downloadable there.
    paths=("${common[@]}" apps/api infra render.yaml .github/workflows/ci-api.yml .github/workflows/cron.yml)
    ;;
  *)
    echo "First argument must be web or api" >&2
    exit 2
    ;;
esac

g() { git --git-dir="$dir" --work-tree=. "$@"; }

if [ ! -d "$dir" ]; then
  git init -q -b main "$dir.tmp" && mv "$dir.tmp/.git" "$dir" && rmdir "$dir.tmp"
  g config core.bare false
  g remote add origin "$url"
fi
# Commits show GitHub's no-reply address, never a personal email (public repos).
# Store LF line endings and never rewrite the working files (this is a Windows checkout).
g config core.autocrlf input
g config user.name "sunnyprajapati7088"
g config user.email "133100568+sunnyprajapati7088@users.noreply.github.com"

g add -A -- "${paths[@]}"

# Safety net: never publish env files or anything that looks like a live key.
staged=$(g diff --cached --name-only)
if echo "$staged" | grep -E '(^|/)\.env($|\.)' | grep -vE '\.env\.example$' ; then
  echo "Refusing: an .env file is staged (listed above)." >&2
  exit 1
fi
if [ -n "$staged" ] && g diff --cached -U0 | grep -nE '^\+.*(xkeysib-[A-Za-z0-9]{20,}|postgres(ql)?://[^:/@ ]+:[^@ ]{12,}@[a-z0-9.-]*(neon|aws|render)|-----BEGIN [A-Z ]*PRIVATE KEY)' >/dev/null; then
  echo "Refusing: a staged line looks like a real key or database password. Run: git --git-dir=$dir --work-tree=. diff --cached" >&2
  exit 1
fi

if g diff --cached --quiet; then
  echo "Nothing new to commit for $target."
else
  g commit -q -m "$msg"
  echo "Committed: $(g log -1 --format='%h %s')"
fi
g push -u origin main

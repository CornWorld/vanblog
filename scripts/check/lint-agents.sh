#!/usr/bin/env bash
# Validate AGENTS.md & docker/agent-AGENTS.md references — mimic .github/workflows/lint-agents.yml locally.
set -e

if git rev-parse --show-toplevel >/dev/null 2>&1; then
  cd "$(git rev-parse --show-toplevel)"
else
  echo "⚠ not a git repo, running from $PWD"
fi

check_agent_file() {
  local target="$1"
  echo "=== ${target} size ==="
  wc -l "$target"
  echo ""

  local missing=0
  local known_prefixes='^(docs|app|sdk|vault|themes|packs|hooks|scripts|docker|models\.config)'
  while IFS= read -r ref; do
    case "$ref" in
      \$*|http*|*=*|*\**|*\$*) continue ;;
    esac
    case "$ref" in
      *\<*\>*) continue ;;
    esac
    case "$ref" in
      */*) ;;
      *) continue ;;
    esac
    [[ "$ref" =~ $known_prefixes ]] || continue
    if [ ! -e "$ref" ]; then
      echo "❌ ${target} references missing path: $ref"
      missing=$((missing + 1))
    fi
  done < <(grep -oE '`[^`]+`' "$target" | tr -d '`' | sort -u)

  if [ "$missing" -gt 0 ]; then
    echo "FAILED (${target}): $missing dangling reference(s)"
    exit 1
  fi
  echo "✓ All paths referenced in ${target} exist."

  while IFS= read -r f; do
    [ -e "$f" ] || { echo "❌ ${target} missing docs file: $f"; missing=$((missing + 1)); }
  done < <(grep -oE 'docs/[a-zA-Z0-9_./-]+\.md' "$target" | sort -u)
  [ "$missing" -eq 0 ] || exit 1
  echo "✓ All docs/ references in ${target} resolve."
  echo ""
}

check_agent_file "AGENTS.md"
if [ -f "docker/agent-AGENTS.md" ]; then
  check_agent_file "docker/agent-AGENTS.md"
fi

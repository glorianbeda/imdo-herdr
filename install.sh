#!/usr/bin/env bash
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERDR_HOME="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
MODE="copy"

if [[ "${1:-}" == "--link" ]]; then
  MODE="link"
elif [[ "${1:-}" == "--copy" ]]; then
  MODE="copy"
elif [[ "${1:-}" == "--uninstall" ]]; then
  rm -rf "$HERDR_HOME/layouts/imdo.json" "$HERDR_HOME/layouts/imdo.svg" "$HERDR_HOME/themes/imdo-dark.json" "$HERDR_HOME/mods/imdo-harness"
  echo "Removed IMDO Harness from $HERDR_HOME"
  exit 0
fi

mkdir -p "$HERDR_HOME/layouts" "$HERDR_HOME/themes" "$HERDR_HOME/mods"

install_item() {
  local src="$1"
  local dst="$2"
  if [[ "$MODE" == "link" ]]; then
    rm -rf "$dst"
    ln -s "$src" "$dst"
    echo "  link  $dst -> $src"
  else
    if [[ -d "$src" ]]; then
      mkdir -p "$dst"
      cp -r "$src/." "$dst/"
    else
      cp -f "$src" "$dst"
    fi
    echo "  copy  $dst"
  fi
}

echo "Installing IMDO Harness ($MODE) into $HERDR_HOME..."
install_item "$REPO_DIR/layouts/imdo.json" "$HERDR_HOME/layouts/imdo.json"
install_item "$REPO_DIR/layouts/imdo.svg" "$HERDR_HOME/layouts/imdo.svg"
install_item "$REPO_DIR/themes/imdo-dark.json" "$HERDR_HOME/themes/imdo-dark.json"
install_item "$REPO_DIR/mods/imdo-harness" "$HERDR_HOME/mods/imdo-harness"

echo "Checking mod..."
if command -v herdr-app >/dev/null 2>&1; then
  herdr-app check "$HERDR_HOME/mods/imdo-harness"
fi

echo "Done! Switch to layout with: herdr-app do layout.switch --name imdo"

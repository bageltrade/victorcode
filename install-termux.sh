#!/data/data/com.termux/files/usr/bin/bash
# VictorCode one-command installer for Android Termux (32-bit armeabi-v7a / armv7l AND 64-bit arm64-v8a)
# Also works on standard Linux distributions.
set -euo pipefail

echo "=== Installing VictorCode (32-bit Termux compatible) ==="

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ARCH="$(uname -m)"
echo "Detected architecture: $ARCH"

if [ -n "${TERMUX_VERSION:-}" ] || [ -d "/data/data/com.termux/files/usr" ]; then
  echo "Termux environment detected!"
  ABI="$(getprop ro.product.cpu.abi 2>/dev/null || echo "$ARCH")"
  echo "Android CPU ABI: $ABI"
  pkg update -y
  pkg install -y nodejs git
  # Optional fast search accelerator (VictorCode has a built-in pure-JS grep fallback if omitted)
  pkg install -y ripgrep 2>/dev/null || true
  INSTALL_DIR="${PREFIX:-/data/data/com.termux/files/usr}/share/victorcode"
  BIN_DIR="${PREFIX:-/data/data/com.termux/files/usr}/bin"
else
  INSTALL_DIR="${HOME}/.local/share/victorcode-app"
  BIN_DIR="${HOME}/.local/bin"
fi

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js (>=18) is required. Install nodejs first."
  exit 1
fi

echo "Node.js version: $(node -v)"
mkdir -p "$INSTALL_DIR" "$BIN_DIR"

# Copy app files cleanly (zero npm install needed!)
rm -rf "$INSTALL_DIR/bin" "$INSTALL_DIR/src" "$INSTALL_DIR/data"
cp -r "$SCRIPT_DIR/bin" "$SCRIPT_DIR/src" "$SCRIPT_DIR/data" "$SCRIPT_DIR/package.json" "$SCRIPT_DIR/README.md" "$SCRIPT_DIR/LICENSE" "$INSTALL_DIR/"
chmod +x "$INSTALL_DIR/bin/victorcode.js"

ln -sf "$INSTALL_DIR/bin/victorcode.js" "$BIN_DIR/victorcode"
ln -sf "$INSTALL_DIR/bin/victorcode.js" "$BIN_DIR/vc"

echo ""
echo "=== Running victorcode doctor ==="
"$BIN_DIR/victorcode" doctor

echo ""
echo "VictorCode is installed!"
echo "  Run TUI:          victorcode   (or: vc)"
echo "  Run Web UI:       victorcode serve   (open http://127.0.0.1:4096 in phone browser)"
echo "  Browser CDP:      bash install-termux.sh --with-browser   (no ADB needed; installs tur-repo + chromium)"
echo "  List free models: victorcode models --free"
echo "  Add free key:     victorcode auth login openrouter   (or google / groq / opencode)"

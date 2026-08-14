#!/usr/bin/env bash
# =============================================================================
# AeroTUI Installation Script
# Installs AeroTUI and all dependencies including OpenVSP
# =============================================================================

set -e  # Exit on error

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Detect OS
detect_os() {
    if [ -f /etc/os-release ]; then
        . /etc/os-release
        OS=$ID
        OS_FAMILY=$ID_LIKE
    elif [ -f /etc/arch-release ]; then
        OS="arch"
        OS_FAMILY="arch"
    elif [ -f /etc/debian_version ]; then
        OS="debian"
        OS_FAMILY="debian"
    elif [ -f /etc/fedora-release ]; then
        OS="fedora"
        OS_FAMILY="fedora"
    else
        OS="unknown"
        OS_FAMILY="unknown"
    fi
}

print_header() {
    echo -e "${BLUE}"
    echo "╭─────────────────────────────────────────────────────────╮"
    echo "│                   AeroTUI Installer                      │"
    echo "│           Airfoil Analysis Terminal UI                   │"
    echo "╰─────────────────────────────────────────────────────────╯"
    echo -e "${NC}"
}

print_step() {
    echo -e "${GREEN}[✓]${NC} $1"
}

print_warn() {
    echo -e "${YELLOW}[!]${NC} $1"
}

print_error() {
    echo -e "${RED}[✗]${NC} $1"
}

# Check if running as root
check_not_root() {
    if [ "$EUID" -eq 0 ]; then
        print_error "Please don't run as root. Use a regular user with sudo privileges."
        exit 1
    fi
}

# Install Bun runtime
install_bun() {
    if command -v bun &> /dev/null; then
        print_step "Bun already installed: $(bun --version)"
        return 0
    fi

    print_error "Bun is required before AeroTUI can be installed."
    print_warn "Install Bun from: https://bun.sh/docs/installation"
    print_warn "Then rerun this installer."
    return 1
}

# Install XFOIL
install_xfoil() {
    if command -v xfoil &> /dev/null; then
        print_step "XFOIL already installed"
        return 0
    fi

    print_step "Installing XFOIL..."

    case $OS in
        arch|manjaro|endeavouros|garuda)
            # Check AUR helpers
            if command -v yay &> /dev/null; then
                yay -S xfoil 2>/dev/null || yay -S xfoil-bin 2>/dev/null || {
                    print_warn "XFOIL is unavailable from the configured AUR sources."
                    print_warn "Install it manually from: https://web.mit.edu/drela/Public/web/xfoil/"
                }
            elif command -v paru &> /dev/null; then
                paru -S xfoil 2>/dev/null || paru -S xfoil-bin 2>/dev/null || {
                    print_warn "XFOIL is unavailable from the configured AUR sources."
                    print_warn "Install it manually from: https://web.mit.edu/drela/Public/web/xfoil/"
                }
            else
                print_warn "No AUR helper found. Install yay or paru first."
                print_warn "Or manually install XFOIL from: https://web.mit.edu/drela/Public/web/xfoil/"
            fi
            ;;
        ubuntu|debian|linuxmint|pop)
            sudo apt-get update
            sudo apt-get install xfoil || {
                print_warn "XFOIL is unavailable from the configured repositories."
                print_warn "Install it manually from: https://web.mit.edu/drela/Public/web/xfoil/"
            }
            ;;
        fedora|rhel|centos)
            sudo dnf install xfoil 2>/dev/null || {
                print_warn "XFOIL is unavailable from the configured repositories."
                print_warn "Install it manually from: https://web.mit.edu/drela/Public/web/xfoil/"
            }
            ;;
        *)
            print_warn "Unknown OS. Please install XFOIL manually."
            print_warn "Download from: https://web.mit.edu/drela/Public/web/xfoil/"
            ;;
    esac
}

# Install OpenVSP
install_openvsp() {
    if command -v vsp &> /dev/null || command -v vspscript &> /dev/null; then
        print_step "OpenVSP already installed"
        return 0
    fi

    # Delegate to the verified openvsp.org installer — the SAME per-user, no-sudo
    # path the in-app `i` action runs (pinned version + sha256, works across Linux
    # distros). The old AUR `openvsp-bin` is stale and the GitHub .deb URLs now 404,
    # so the official openvsp.org binary is the only reliable source.
    local VSP_SCRIPT_DIR
    VSP_SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
    if [ -f "$VSP_SCRIPT_DIR/install-openvsp-linux.sh" ]; then
        print_step "Installing OpenVSP from the official openvsp.org binary (~140 MB, no sudo)..."
        bash "$VSP_SCRIPT_DIR/install-openvsp-linux.sh" \
            || print_warn "OpenVSP install failed — re-run: bash scripts/install-openvsp-linux.sh (or press i in the VSP tab)"
        # Pick up the per-user symlink this script writes.
        export PATH="$HOME/.local/bin:$PATH"
    else
        print_warn "OpenVSP installer not found — install it from the VSP tab (press i)."
    fi

    # Verify installation
    if command -v vsp &> /dev/null || command -v vspscript &> /dev/null; then
        print_step "OpenVSP installed successfully"
    else
        print_warn "OpenVSP installation may have failed. Check manually."
    fi
}

# Install Python dependencies for OpenVSP
install_python_deps() {
    print_step "Installing Python dependencies..."

    if command -v pip3 &> /dev/null; then
        pip3 install --user numpy scipy matplotlib
    elif command -v pip &> /dev/null; then
        pip install --user numpy scipy matplotlib
    else
        print_warn "pip not found. Please install Python dependencies manually."
    fi
}

# Install AeroTUI
install_aerotui() {
    print_step "Installing AeroTUI dependencies..."

    cd "$(dirname "$0")/.."
    bun install

    print_step "Building AeroTUI..."
    bun run build 2>/dev/null || print_warn "No build script found, using source directly"

    # Create symlink for CLI
    if [ -f "src/cli/standalone.ts" ]; then
        print_step "Creating CLI symlink..."
        sudo ln -sf "$(pwd)/aerotui" /usr/local/bin/aerotui 2>/dev/null || {
            mkdir -p "$HOME/.local/bin"
            ln -sf "$(pwd)/aerotui" "$HOME/.local/bin/aerotui"
            print_step "CLI installed to ~/.local/bin/aerotui"
        }
    fi
}

# Create aerotui launcher script
create_launcher() {
    local SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"

    cat > "$SCRIPT_DIR/aerotui" << EOF
#!/usr/bin/env bash
# AeroTUI Launcher
cd "$SCRIPT_DIR"
exec bun run src/cli/standalone.ts "\$@"
EOF
    chmod +x "$SCRIPT_DIR/aerotui"

    print_step "Created launcher: $SCRIPT_DIR/aerotui"
}

# Install Ollama (optional local AI backend for the Chat tab / agent).
# llama.cpp / LM Studio / vLLM also work — point the Chat tab at any of them.
install_ollama() {
    if command -v ollama &> /dev/null; then
        print_step "Ollama already installed"
        return
    fi
    print_step "Installing Ollama (local AI backend)..."
    if [[ "$(uname)" == "Darwin" ]]; then
        if command -v brew &> /dev/null; then
            brew install ollama || print_warn "brew install ollama failed — see https://ollama.com/download"
        else
            print_warn "Install Ollama from https://ollama.com/download"
        fi
    else
        print_warn "Install Ollama manually from: https://ollama.com/download"
        print_warn "Then rerun AeroTUI's environment check."
    fi
    if command -v ollama &> /dev/null; then
        print_step "Ollama installed. Pull a model with: ollama pull llama3.2"
    fi
}

# Install hunk — the review-first git diff viewer. AeroTUI's Git tab embeds it as
# the project's git viewer (sets repo core.pager to "hunk pager"); without it the
# Git tab falls back to its built-in native diff.
install_hunk() {
    if command -v hunk &> /dev/null; then
        print_step "hunk already installed"
        return 0
    fi
    print_step "Installing hunk (git diff viewer for the Git tab)..."
    # Prefer npm — its global bin is usually already on PATH (AeroTUI spawns
    # `hunk` by name, so it MUST be on PATH). bun's global bin frequently isn't.
    if command -v npm &> /dev/null; then
        npm install -g hunkdiff 2>/dev/null || true
    fi
    if ! command -v hunk &> /dev/null && command -v bun &> /dev/null; then
        bun add -g hunkdiff 2>/dev/null || true
        local gbin; gbin="$(bun pm bin -g 2>/dev/null)"
        if [ -n "$gbin" ] && [ -x "$gbin/hunk" ] && ! command -v hunk &> /dev/null; then
            print_warn "hunk installed to $gbin (not on PATH). Add it:"
            print_warn "  export PATH=\"$gbin:\$PATH\"   # add to your shell profile"
        fi
    fi
    if command -v hunk &> /dev/null; then
        print_step "hunk installed — it's now the Git tab's diff viewer"
    else
        print_warn "hunk not on PATH yet — install manually: npm i -g hunkdiff"
        print_warn "  (the Git tab still works with its native diff fallback)"
    fi
}

# Main installation
main() {
    print_header
    check_not_root
    detect_os

    echo -e "Detected OS: ${BLUE}$OS${NC} (family: $OS_FAMILY)"
    echo ""

    echo "This script will install:"
    echo "  1. Bun prerequisite check (install Bun first if missing)"
    echo "  2. XFOIL (aerodynamic analysis)"
    echo "  3. OpenVSP + VSPAERO (verified per-user binary, optional)"
    echo "  4. AeroTUI and dependencies"
    echo "  5. hunk (git diff viewer for the Git tab)"
    echo "  6. Ollama (optional local AI backend, asked separately)"
    echo ""

    read -p "Continue? [Y/n] " -n 1 -r
    echo
    if [[ ! $REPLY =~ ^[Yy]?$ ]]; then
        echo "Aborted."
        exit 0
    fi

    echo ""
    install_bun
    install_xfoil
    install_openvsp
    install_python_deps
    create_launcher
    install_aerotui
    install_hunk

    # Optional: local AI backend for the Chat tab / agent.
    echo ""
    read -p "Install Ollama (optional local AI backend for the Chat tab)? [y/N] " -n 1 -r
    echo
    if [[ $REPLY =~ ^[Yy]$ ]]; then
        install_ollama
    else
        echo "  Skipped — any OpenAI-compatible backend works (llama.cpp, LM Studio, vLLM)."
    fi

    # Show what got installed and what's still missing.
    echo ""
    print_step "Checking your environment (aerotui doctor)..."
    (cd "$(dirname "$0")/.." && bun run src/cli/index.ts doctor) || true

    echo ""
    echo -e "${GREEN}╭─────────────────────────────────────────────────────────╮${NC}"
    echo -e "${GREEN}│             Installation Complete!                       │${NC}"
    echo -e "${GREEN}╰─────────────────────────────────────────────────────────╯${NC}"
    echo ""
    echo "To start AeroTUI:"
    echo "  cd $(dirname "$0")/.."
    echo "  bun run dev"
    echo ""
    echo "Or use the CLI:"
    echo "  aerotui --help"
    echo ""
}

# Run main
main "$@"

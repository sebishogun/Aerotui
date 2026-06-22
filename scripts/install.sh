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

    print_step "Installing Bun runtime..."
    curl -fsSL https://bun.sh/install | bash

    # Add to current session
    export BUN_INSTALL="$HOME/.bun"
    export PATH="$BUN_INSTALL/bin:$PATH"

    if command -v bun &> /dev/null; then
        print_step "Bun installed: $(bun --version)"
    else
        print_error "Failed to install Bun"
        exit 1
    fi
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
                yay -S --noconfirm xfoil 2>/dev/null || yay -S --noconfirm xfoil-bin 2>/dev/null
            elif command -v paru &> /dev/null; then
                paru -S --noconfirm xfoil 2>/dev/null || paru -S --noconfirm xfoil-bin 2>/dev/null
            else
                print_warn "No AUR helper found. Install yay or paru first."
                print_warn "Or manually install XFOIL from: https://web.mit.edu/drela/Public/web/xfoil/"
            fi
            ;;
        ubuntu|debian|linuxmint|pop)
            sudo apt-get update
            sudo apt-get install -y xfoil || {
                print_warn "XFOIL not in repos. Building from source..."
                install_xfoil_from_source
            }
            ;;
        fedora|rhel|centos)
            sudo dnf install -y xfoil 2>/dev/null || {
                print_warn "XFOIL not in repos. Building from source..."
                install_xfoil_from_source
            }
            ;;
        *)
            print_warn "Unknown OS. Please install XFOIL manually."
            print_warn "Download from: https://web.mit.edu/drela/Public/web/xfoil/"
            ;;
    esac
}

install_xfoil_from_source() {
    local XFOIL_DIR="/tmp/xfoil-build"
    mkdir -p "$XFOIL_DIR"
    cd "$XFOIL_DIR"

    # Download XFOIL
    wget -q "https://web.mit.edu/drela/Public/web/xfoil/xfoil6.99.tgz" -O xfoil.tgz
    tar xzf xfoil.tgz
    cd Xfoil

    # Build (requires gfortran)
    if ! command -v gfortran &> /dev/null; then
        case $OS in
            ubuntu|debian|linuxmint|pop)
                sudo apt-get install -y gfortran
                ;;
            fedora|rhel|centos)
                sudo dnf install -y gcc-gfortran
                ;;
        esac
    fi

    cd plotlib && make && cd ..
    cd bin && make xfoil && cd ..

    # Install
    sudo cp bin/xfoil /usr/local/bin/
    sudo chmod +x /usr/local/bin/xfoil

    cd "$OLDPWD"
    rm -rf "$XFOIL_DIR"
}

# Install OpenVSP
install_openvsp() {
    if command -v vsp &> /dev/null || command -v vspscript &> /dev/null; then
        print_step "OpenVSP already installed"
        return 0
    fi

    print_step "Installing OpenVSP (this may take 10-30 minutes for compilation)..."

    case $OS in
        arch|manjaro|endeavouros|garuda)
            # Install from AUR with Python API support
            if command -v yay &> /dev/null; then
                yay -S --noconfirm openvsp
            elif command -v paru &> /dev/null; then
                paru -S --noconfirm openvsp
            else
                print_warn "No AUR helper found. Installing yay first..."
                install_yay
                yay -S --noconfirm openvsp
            fi
            ;;
        ubuntu|debian|linuxmint|pop)
            # Download pre-built binaries
            local VSP_VERSION="3.46.0"
            local UBUNTU_VERSION=$(lsb_release -rs | cut -d. -f1)
            local DOWNLOAD_URL=""

            if [ "$UBUNTU_VERSION" -ge 24 ]; then
                DOWNLOAD_URL="https://github.com/OpenVSP/OpenVSP/releases/download/OpenVSP_${VSP_VERSION}/OpenVSP-${VSP_VERSION}-Ubuntu-24.04_amd64.deb"
            elif [ "$UBUNTU_VERSION" -ge 22 ]; then
                DOWNLOAD_URL="https://github.com/OpenVSP/OpenVSP/releases/download/OpenVSP_${VSP_VERSION}/OpenVSP-${VSP_VERSION}-Ubuntu-22.04_amd64.deb"
            else
                print_warn "Ubuntu version too old. Building from source..."
                install_openvsp_from_source
                return
            fi

            wget -q "$DOWNLOAD_URL" -O /tmp/openvsp.deb
            sudo dpkg -i /tmp/openvsp.deb || sudo apt-get install -f -y
            rm /tmp/openvsp.deb
            ;;
        fedora|rhel|centos)
            print_warn "No pre-built OpenVSP for Fedora/RHEL. Building from source..."
            install_openvsp_from_source
            ;;
        *)
            print_warn "Unknown OS. Attempting source build..."
            install_openvsp_from_source
            ;;
    esac

    # Verify installation
    if command -v vsp &> /dev/null || command -v vspscript &> /dev/null; then
        print_step "OpenVSP installed successfully"
    else
        print_warn "OpenVSP installation may have failed. Check manually."
    fi
}

install_yay() {
    print_step "Installing yay AUR helper..."
    local YAY_DIR="/tmp/yay-build"
    mkdir -p "$YAY_DIR"
    cd "$YAY_DIR"

    sudo pacman -S --needed --noconfirm git base-devel go
    git clone https://aur.archlinux.org/yay.git
    cd yay
    makepkg -si --noconfirm

    cd "$OLDPWD"
    rm -rf "$YAY_DIR"
}

install_openvsp_from_source() {
    print_step "Building OpenVSP from source (this will take a while)..."

    # Install build dependencies
    case $OS in
        ubuntu|debian|linuxmint|pop)
            sudo apt-get install -y \
                cmake build-essential \
                libfreeglut3-dev libglew-dev \
                libxml2-dev libcminpack-dev \
                python3-dev swig \
                doxygen graphviz
            ;;
        fedora|rhel|centos)
            sudo dnf install -y \
                cmake gcc-c++ \
                freeglut-devel glew-devel \
                libxml2-devel cminpack-devel \
                python3-devel swig \
                doxygen graphviz
            ;;
    esac

    local VSP_VERSION="3.46.0"
    local BUILD_DIR="/tmp/openvsp-build"
    mkdir -p "$BUILD_DIR"
    cd "$BUILD_DIR"

    # Download source
    wget -q "https://github.com/OpenVSP/OpenVSP/archive/refs/tags/OpenVSP_${VSP_VERSION}.tar.gz"
    tar xzf "OpenVSP_${VSP_VERSION}.tar.gz"
    cd "OpenVSP-OpenVSP_${VSP_VERSION}"

    # Build Libraries project first
    mkdir -p build_libs && cd build_libs
    cmake ../Libraries -DCMAKE_BUILD_TYPE=Release
    make -j$(nproc)
    cd ..

    # Build main OpenVSP
    mkdir -p build && cd build
    cmake ../src \
        -DCMAKE_BUILD_TYPE=Release \
        -DVSP_LIBRARY_PATH="$BUILD_DIR/OpenVSP-OpenVSP_${VSP_VERSION}/build_libs"
    make -j$(nproc)
    sudo make install

    cd "$OLDPWD"
    rm -rf "$BUILD_DIR"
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
        # Official Linux installer
        curl -fsSL https://ollama.com/install.sh | sh || print_warn "Ollama install failed — see https://ollama.com/download"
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
    echo "  1. Bun (JavaScript runtime)"
    echo "  2. XFOIL (aerodynamic analysis)"
    echo "  3. OpenVSP + VSPAERO (3D geometry, optional — long compile)"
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

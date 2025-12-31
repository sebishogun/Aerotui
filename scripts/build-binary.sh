#!/bin/bash
# AeroTUI Binary Build Script
# Creates a standalone binary for distribution

set -e

VERSION="0.1.0"
BUILD_DIR="dist"
BINARY_NAME="aerotui"

echo "=========================================="
echo "  AeroTUI Binary Build v${VERSION}"
echo "=========================================="

# Check for bun
if ! command -v bun &> /dev/null; then
    echo "Error: bun is required to build. Install from https://bun.sh"
    exit 1
fi

# Clean previous builds
rm -rf "${BUILD_DIR}"
mkdir -p "${BUILD_DIR}"

echo ""
echo "[1/3] Compiling TypeScript..."
bun build src/cli/standalone.ts \
    --compile \
    --minify \
    --outfile "${BUILD_DIR}/${BINARY_NAME}"

# Check if build succeeded
if [ ! -f "${BUILD_DIR}/${BINARY_NAME}" ]; then
    echo "Error: Binary build failed"
    exit 1
fi

echo ""
echo "[2/3] Generating checksums..."
cd "${BUILD_DIR}"
sha256sum "${BINARY_NAME}" > "${BINARY_NAME}.sha256"
cd ..

echo ""
echo "[3/3] Build complete!"
echo ""
echo "Binary created: ${BUILD_DIR}/${BINARY_NAME}"
echo "Size: $(du -h "${BUILD_DIR}/${BINARY_NAME}" | cut -f1)"
echo ""
echo "To install system-wide:"
echo "  sudo cp ${BUILD_DIR}/${BINARY_NAME} /usr/local/bin/"
echo ""
echo "Or install for current user:"
echo "  mkdir -p ~/.local/bin"
echo "  cp ${BUILD_DIR}/${BINARY_NAME} ~/.local/bin/"
echo ""

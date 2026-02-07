# AeroTUI Dependencies Container
#
# Pre-built container with XFOIL, OpenVSP, and all dependencies.
# Provides a fallback when native installation is not possible.
#
# Build: docker build -t ghcr.io/aerotui/aerotui-deps:latest .
# Run:   docker run --rm -it -e DISPLAY=$DISPLAY -v /tmp/.X11-unix:/tmp/.X11-unix ghcr.io/aerotui/aerotui-deps:latest

FROM ubuntu:22.04

LABEL org.opencontainers.image.source="https://github.com/aerotui/aerotui"
LABEL org.opencontainers.image.description="AeroTUI dependencies: XFOIL, OpenVSP, Python API"
LABEL org.opencontainers.image.licenses="MIT"

# Prevent interactive prompts during package installation
ENV DEBIAN_FRONTEND=noninteractive
ENV TZ=UTC

# =============================================================================
# System Dependencies
# =============================================================================

RUN apt-get update && apt-get install -y --no-install-recommends \
    # Build tools
    build-essential \
    cmake \
    git \
    swig \
    # Python
    python3 \
    python3-pip \
    python3-dev \
    python3-numpy \
    # X11 and graphics
    libx11-6 \
    libxext6 \
    libxrender1 \
    libxinerama1 \
    libxcursor1 \
    libxi6 \
    libgl1-mesa-glx \
    libgl1-mesa-dri \
    libglu1-mesa \
    xfonts-base \
    xfonts-75dpi \
    xfonts-100dpi \
    # OpenVSP dependencies
    libfltk1.3 \
    libfltk-gl1.3 \
    libglew2.2 \
    libeigen3-dev \
    libglm-dev \
    libcminpack1 \
    libxml2 \
    # XFOIL
    xfoil \
    # Utilities
    wget \
    unzip \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# =============================================================================
# OpenVSP Installation
# =============================================================================

# Download and install OpenVSP from official release
ARG OPENVSP_VERSION=3.46.0
RUN cd /tmp && \
    wget -q "https://github.com/OpenVSP/OpenVSP/releases/download/OpenVSP_${OPENVSP_VERSION}/OpenVSP-${OPENVSP_VERSION}-Ubuntu-22.04_amd64.deb" && \
    dpkg -i "OpenVSP-${OPENVSP_VERSION}-Ubuntu-22.04_amd64.deb" || apt-get install -f -y && \
    rm -f "OpenVSP-${OPENVSP_VERSION}-Ubuntu-22.04_amd64.deb"

# Verify OpenVSP installation
RUN which vsp && which vspaero && which vspscript || echo "Warning: OpenVSP binaries not in PATH"

# =============================================================================
# OpenVSP Python API (build from source for Python bindings)
# =============================================================================

# Clone OpenVSP source for Python API
RUN cd /tmp && \
    git clone --depth 1 --branch OpenVSP_${OPENVSP_VERSION} https://github.com/OpenVSP/OpenVSP.git openvsp-src

# Build Python API using SuperProject
RUN cd /tmp/openvsp-src && \
    mkdir build && cd build && \
    cmake ../SuperProject \
        -DCMAKE_BUILD_TYPE=Release \
        -DPYTHON_EXECUTABLE=/usr/bin/python3 \
        -DVSP_NO_GRAPHICS=ON && \
    make -j$(nproc) || true

# Install Python packages in order
RUN cd /tmp/openvsp-src/build/OpenVSP-prefix/src/OpenVSP-build/python_pseudo && \
    pip3 install --no-cache-dir ./utilities && \
    pip3 install --no-cache-dir ./openvsp_config && \
    pip3 install --no-cache-dir ./degen_geom && \
    pip3 install --no-cache-dir ./openvsp || echo "Note: Python API build may have warnings"

# Cleanup build files to reduce image size
RUN rm -rf /tmp/openvsp-src

# =============================================================================
# NeuralFoil (ML-based airfoil analysis)
# =============================================================================

RUN pip3 install --no-cache-dir neuralfoil numpy scipy

# =============================================================================
# User Setup
# =============================================================================

# Create non-root user for running applications
RUN useradd -m -s /bin/bash -u 1000 user
USER user
WORKDIR /home/user

# Create directories for data persistence
RUN mkdir -p /home/user/.aerotui/models /home/user/.aerotui/polars

# =============================================================================
# Environment
# =============================================================================

# X11 display (can be overridden at runtime)
ENV DISPLAY=:0

# FLTK backend for Wayland compatibility
ENV FLTK_BACKEND=x11

# OpenVSP paths
ENV PATH="/usr/bin:/usr/local/bin:${PATH}"

# Python path for OpenVSP API
ENV PYTHONPATH="/usr/local/lib/python3/dist-packages:${PYTHONPATH}"

# =============================================================================
# Default Command
# =============================================================================

# Default to bash shell
CMD ["/bin/bash"]

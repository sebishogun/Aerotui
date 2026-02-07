# OpenVSP Wayland/libdecor Crash Bug

## Problem

OpenVSP GUI crashes immediately on Wayland with the error:
```
libdecor-gtk-WARNING: Failed to initialize GTK
Failed to load plugin 'libdecor-gtk.so': failed to init
Error: Unknown error
```

Exit code: 255

## Root Cause

OpenVSP uses FLTK for its GUI. On Wayland systems, FLTK attempts to use libdecor for window decoration, which in turn tries to load GTK. This chain fails on some Wayland compositors.

## Solution

Force X11/XWayland mode by setting these environment variables before launching OpenVSP:

```bash
FLTK_BACKEND=x11 XDG_SESSION_TYPE=x11 vsp
```

## Additional Dependency

OpenVSP also requires `libcminpack.so.1`. If you see:
```
error while loading shared libraries: libcminpack.so.1: cannot open shared object file
```

Install cminpack:
```bash
# Arch Linux
yay -S cminpack

# Or manually extract and copy to ~/.local/lib
```

Then set `LD_LIBRARY_PATH`:
```bash
export LD_LIBRARY_PATH=~/.local/lib:$LD_LIBRARY_PATH
```

## Full Working Command

```bash
FLTK_BACKEND=x11 XDG_SESSION_TYPE=x11 LD_LIBRARY_PATH=~/.local/lib:$LD_LIBRARY_PATH ~/.local/bin/vsp model.vsp3
```

## Implementation

This fix is implemented in:
- `src/mcp/server.ts` - `vsp_open_gui` tool sets these environment variables automatically
- `src/integrations/openvsp/service.ts` - Python API calls include `LD_LIBRARY_PATH`

## Affected Systems

- Arch Linux with Wayland (GNOME, KDE Plasma, Hyprland, etc.)
- Other Linux distros running Wayland
- Systems where libdecor-gtk fails to initialize

## Date Discovered

2026-01-02

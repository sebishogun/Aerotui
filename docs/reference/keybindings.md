# AeroTUI Keybindings Reference

> Complete reference for all keyboard shortcuts in AeroTUI.

## Overview

AeroTUI uses **vim-style** navigation combined with **lazygit/lazydocker** conventions. All keybindings are customizable via config file.

---

## Global Keybindings

These work everywhere in the application:

| Key | Action | Description |
|-----|--------|-------------|
| `1` | tab-airfoils | Switch to Airfoils tab |
| `2` | tab-analysis | Switch to Analysis tab |
| `3` | tab-design | Switch to Design tab |
| `4` | tab-vsp | Switch to 3D/VSP tab |
| `5` | tab-chat | Switch to AI Chat tab |
| `?` | show-help | Show contextual help overlay |
| `/` | search | Open search/filter |
| `:` | command | Open command bar |
| `g` | command-palette | Open command palette (fuzzy search) |
| `Escape` | cancel | Close overlay/cancel action |
| `q` | quit | Quit application (with confirm) |
| `Ctrl+c` | force-quit | Force quit immediately |
| `\` | toggle-sidebar | Toggle right sidebar |

---

## Navigation

### Panel Navigation

| Key | Action | Description |
|-----|--------|-------------|
| `h` | focus-left | Move focus to left panel |
| `l` | focus-right | Move focus to right panel |
| `Tab` | focus-next | Cycle focus to next panel |
| `Shift+Tab` | focus-prev | Cycle focus to previous panel |

### List Navigation (Vim-style)

| Key | Action | Description |
|-----|--------|-------------|
| `j` or `↓` | move-down | Move selection down |
| `k` or `↑` | move-up | Move selection up |
| `g` `g` | go-top | Jump to first item |
| `G` | go-bottom | Jump to last item |
| `Ctrl+d` | page-down | Move down half page |
| `Ctrl+u` | page-up | Move up half page |
| `Ctrl+f` | page-down-full | Move down full page |
| `Ctrl+b` | page-up-full | Move up full page |
| `H` | go-high | Jump to top of visible area |
| `M` | go-middle | Jump to middle of visible area |
| `L` | go-low | Jump to bottom of visible area |

### Selection

| Key | Action | Description |
|-----|--------|-------------|
| `Enter` | select | Select/confirm current item |
| `Space` | toggle | Toggle selection (multi-select) |
| `a` | select-all | Select all items |
| `Escape` | clear-selection | Clear all selections |

---

## Tab-Specific Keybindings

### Airfoils Tab (1)

| Key | Action | Description |
|-----|--------|-------------|
| `Enter` | select-airfoil | Select highlighted airfoil |
| `a` | analyze | Quick analyze at default conditions |
| `p` | polar | Generate polar for selected |
| `c` | compare | Compare selected airfoils |
| `v` | view | Open in 3D viewer |
| `e` | export | Export airfoil coordinates |
| `d` | delete | Delete from library |
| `n` | new-naca | Generate new NACA airfoil |
| `i` | import | Import airfoil file |
| `/` | filter | Filter airfoil list |

### Analysis Tab (2)

| Key | Action | Description |
|-----|--------|-------------|
| `Enter` | view-details | View detailed results |
| `r` | rerun | Re-run analysis |
| `p` | plot | Generate plot |
| `e` | export | Export results |
| `d` | delete | Delete result |
| `c` | compare | Compare results |
| `x` | validate | Cross-validate with XFOIL |

### Design Tab (3)

| Key | Action | Description |
|-----|--------|-------------|
| `f` | flap | Deflect flap |
| `t` | te-gap | Modify TE gap |
| `s` | scale | Scale airfoil |
| `r` | repanel | Repanel with new distribution |
| `u` | undo | Undo last modification |
| `Ctrl+z` | undo | Undo last modification |
| `Ctrl+Shift+z` | redo | Redo modification |
| `o` | optimize | Open optimization dialog |

### 3D/VSP Tab (4)

| Key | Action | Description |
|-----|--------|-------------|
| `Enter` | select-geom | Select geometry |
| `n` | new-geom | Add new geometry |
| `d` | delete-geom | Delete selected geometry |
| `e` | edit-params | Edit parameters |
| `a` | analyze | Run VSPAero |
| `m` | mass-props | Compute mass properties |
| `v` | view-3d | Open 3D viewer |
| `x` | export | Export geometry |

### AI Chat Tab (5)

| Key | Action | Description |
|-----|--------|-------------|
| `Enter` | send | Send message |
| `Shift+Enter` | newline | Insert newline |
| `↑` | history-prev | Previous message in history |
| `↓` | history-next | Next message in history |
| `Ctrl+l` | clear | Clear chat history |
| `Ctrl+c` | cancel | Cancel current request |

---

## Input Mode Keybindings

When in text input fields:

| Key | Action | Description |
|-----|--------|-------------|
| `Enter` | submit | Submit input |
| `Escape` | cancel | Cancel input |
| `Ctrl+a` | select-all | Select all text |
| `Ctrl+c` | copy | Copy selected |
| `Ctrl+v` | paste | Paste from clipboard |
| `Ctrl+x` | cut | Cut selected |
| `Ctrl+z` | undo | Undo |
| `Ctrl+w` | delete-word | Delete word before cursor |
| `Ctrl+u` | delete-line | Delete entire line |
| `Ctrl+k` | delete-to-end | Delete to end of line |
| `Home` or `Ctrl+a` | go-start | Go to start of line |
| `End` or `Ctrl+e` | go-end | Go to end of line |
| `←` | move-left | Move cursor left |
| `→` | move-right | Move cursor right |
| `Ctrl+←` | word-left | Move cursor word left |
| `Ctrl+→` | word-right | Move cursor word right |

---

## Search Mode

When search is active (`/`):

| Key | Action | Description |
|-----|--------|-------------|
| `Enter` | confirm-search | Confirm and jump to result |
| `Escape` | cancel-search | Cancel search |
| `Ctrl+n` or `↓` | next-result | Jump to next result |
| `Ctrl+p` or `↑` | prev-result | Jump to previous result |
| `Tab` | autocomplete | Autocomplete search term |

---

## Command Bar

When command bar is active (`:`):

| Key | Action | Description |
|-----|--------|-------------|
| `Enter` | execute | Execute command |
| `Escape` | cancel | Close command bar |
| `Tab` | autocomplete | Autocomplete command/argument |
| `↑` | history-prev | Previous command in history |
| `↓` | history-next | Next command in history |
| `Ctrl+w` | delete-word | Delete word |
| `Ctrl+u` | clear-line | Clear entire line |

---

## Help Overlay

When help is shown (`?`):

| Key | Action | Description |
|-----|--------|-------------|
| `j` or `↓` | scroll-down | Scroll down |
| `k` or `↑` | scroll-up | Scroll up |
| `/` | search-help | Search help topics |
| `Tab` | next-topic | Jump to next topic |
| `Shift+Tab` | prev-topic | Jump to previous topic |
| `q` or `Escape` | close-help | Close help |

---

## Customization

### Config File Location

```
~/.config/aerotui/keybindings.json
```

### Config Format

```json
{
  "keybindings": {
    "global": {
      "quit": "q",
      "help": "?",
      "search": "/"
    },
    "list": {
      "move-down": ["j", "down"],
      "move-up": ["k", "up"],
      "select": "return"
    },
    "custom": {
      "my-action": {
        "key": "Ctrl+Shift+a",
        "command": ":analyze --Re 1e6"
      }
    }
  }
}
```

### Key Notation

| Notation | Meaning |
|----------|---------|
| `a` | Letter a |
| `A` or `Shift+a` | Shift + a |
| `Ctrl+a` | Control + a |
| `Alt+a` | Alt + a |
| `Ctrl+Shift+a` | Control + Shift + a |
| `return` | Enter key |
| `escape` | Escape key |
| `space` | Space bar |
| `tab` | Tab key |
| `backspace` | Backspace |
| `delete` | Delete |
| `up`, `down`, `left`, `right` | Arrow keys |
| `home`, `end` | Home/End keys |
| `pageup`, `pagedown` | Page Up/Down |
| `f1` - `f12` | Function keys |

---

## Quick Reference Card

```
┌─────────────────────────────────────────────────────────────────┐
│                    AeroTUI Quick Reference                      │
├─────────────────────────────────────────────────────────────────┤
│  Navigation                  │  Actions                        │
│  ───────────                 │  ───────                        │
│  j/k    Up/Down             │  a       Analyze                │
│  h/l    Left/Right panel    │  p       Generate polar         │
│  g g    Go to top           │  c       Compare                │
│  G      Go to bottom        │  e       Export                 │
│  /      Search              │  v       View/Visualize         │
│  :      Command bar         │  d       Delete                 │
│                              │                                  │
│  Tabs                        │  System                         │
│  ────                        │  ──────                         │
│  1-5    Switch tabs         │  ?       Help                   │
│  Tab    Cycle panels        │  \       Toggle sidebar         │
│  Esc    Cancel/Close        │  q       Quit                   │
└─────────────────────────────────────────────────────────────────┘
```

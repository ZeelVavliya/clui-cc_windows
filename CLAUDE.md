# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Clui CC is a macOS desktop application that provides a graphical interface for the Claude Code CLI. It's built with Electron, spawning `claude -p` subprocesses and rendering their NDJSON output in a floating overlay window with multi-tab support.

## Development Commands

### Setup and Development
```bash
# Install dependencies
npm install

# Development mode (hot reload for renderer, restart for main process changes)
npm run dev

# Production build (no packaging)
npm run build

# Package as macOS .app into release/
npm run dist

# Environment diagnostic
npm run doctor
```

### Command Scripts (macOS)
```bash
# Initial setup + install dependencies
./commands/setup.command

# Build and launch from source
./commands/start.command

# Stop all Clui CC processes
./commands/stop.command

# Install as app to /Applications (end-user flow)
./install-app.command
```

## Architecture

### Three-Process Electron Model

```
┌─────────────────────────────────────────────────────────────┐
│ Renderer (React 19 + Zustand + Tailwind 4)                  │
│ • TabStrip, ConversationView, InputBar, MarketplacePanel    │
│ • Single Zustand store for all application state            │
│ • Communicates via window.clui (preload bridge)             │
├─────────────────────────────────────────────────────────────┤
│ Preload (contextBridge)                                      │
│ • Exposes typed window.clui API                             │
│ • All IPC uses invoke (request-response) or send (fire)     │
├─────────────────────────────────────────────────────────────┤
│ Main Process                                                 │
│ • ControlPlane: tab lifecycle, state machine, request queue │
│ • RunManager: spawns claude -p per prompt, parses NDJSON    │
│ • EventNormalizer: raw stream-json → canonical events       │
│ • PermissionServer: HTTP hooks at 127.0.0.1:19836           │
│ • Marketplace: fetches plugins from anthropics/* GitHub     │
└─────────────────────────────────────────────────────────────┘
```

### Key Components

**ControlPlane** (`src/main/claude/control-plane.ts`)
- Single authority for all tab and session lifecycle
- Tab state machine: `connecting → idle → running → completed → failed → dead`
- Maps tabIds to session metadata, status, process PIDs
- Routes permission requests via `_findTabBySessionId()`
- Manages request queue with backpressure (max 32 pending)

**RunManager** (`src/main/claude/run-manager.ts`)
- Spawns one `claude -p --output-format stream-json` subprocess per prompt
- Constructs CLI arguments (`--resume`, `--permission-mode`, `--settings`, `--add-dir`)
- Maintains stderr ring buffer (100 lines) for diagnostics
- Removes `CLAUDECODE` from environment to prevent credential leakage
- Each tab can resume previous sessions with `--resume <session-id>`

**EventNormalizer** (`src/main/claude/event-normalizer.ts`)
- Maps raw Claude Code stream-json events to canonical `NormalizedEvent` types
- Handles: `session_init`, `text_chunk`, `tool_call`, `tool_call_update`, `tool_call_complete`, `task_update`, `task_complete`, `rate_limit`

**PermissionServer** (`src/main/hooks/permission-server.ts`)
- HTTP server intercepting tool calls via PreToolUse hooks
- Generates temp settings file with hook config for each `claude -p` spawn
- Security: per-launch app secret, per-run tokens, 5-minute auto-deny timeout
- User approves/denies via UI → flows back through IPC → HTTP response → Claude CLI

**Marketplace** (`src/main/marketplace/catalog.ts`)
- Fetches plugin metadata from three Anthropic GitHub repos (Agent Skills, Knowledge Work, Financial Services)
- 5-minute TTL cache, isolated fetch failures (one broken repo doesn't block others)

### State Management

Single Zustand store (`src/renderer/stores/sessionStore.ts`):
- Tab list with full `TabState` objects (messages, status, attachments, permissions)
- Active tab selection
- Marketplace state (catalog, search, filter, install progress)
- UI state (expanded, marketplace open)

Performance optimizations:
- Narrow Zustand selectors with custom equality functions (field-level comparison)
- RAF-throttled mousemove handler for click-through detection
- Debounced marketplace search (200ms)

### Theme System

Dual color palette (dark + light) defined in `src/renderer/theme.ts`:
- `useColors()` hook returns active palette reactively
- All tokens synced to CSS custom properties via `syncTokensToCss()` so CSS can reference `var(--clui-*)`
- Theme mode: `system | light | dark` with `_systemIsDark` tracking OS value

## Data Flow: User Prompt → AI Response

```
User types prompt
  → InputBar: window.clui.prompt(tabId, requestId, options)
  → IPC: ipcRenderer.invoke('clui:prompt', ...)
  → Main: ControlPlane.prompt()
  → RunManager spawns: claude -p --output-format stream-json --resume <sid>
  → Claude CLI writes NDJSON to stdout
  → StreamParser emits lines
  → EventNormalizer maps to NormalizedEvent
  → ControlPlane updates tab state + broadcasts via IPC
  → Renderer: useClaudeEvents hook receives events
  → sessionStore.handleNormalizedEvent() updates messages
  → React re-renders ConversationView
```

## Permission Flow

```
Claude wants to use tool
  → CLI POSTs to PreToolUse hook (127.0.0.1:19836)
  → PermissionServer emits 'permission-request' to ControlPlane
  → ControlPlane routes to correct tab via session ID lookup
  → Renderer shows PermissionCard with Allow/Deny buttons
  → User decision: IPC → ControlPlane → PermissionServer → HTTP response
  → Claude Code proceeds or skips tool based on response
```

## Build System

- **electron-vite**: bundler configuration in `electron.vite.config.ts`
- **Tailwind CSS 4**: via `@tailwindcss/vite` plugin
- **TypeScript**: strict mode, ESNext target, bundler module resolution
- **electron-builder**: macOS .app packaging with entitlements for microphone access

Build outputs:
- `dist/main/` - main process
- `dist/preload/` - preload script
- `dist/renderer/` - React app
- `release/` - packaged .app (from `npm run dist`)

## Platform-Specific Notes

**Platform-Specific Features**

macOS:
- Transparent overlay with click-through
- System tray icon with menu
- Global keyboard shortcut (⌥ + Space, fallback: Cmd+Shift+K)
- node-pty for PTY operations
- Requires entitlements for microphone (Whisper voice input)

Windows:
- System tray icon with menu
- Global keyboard shortcut (Alt+Shift+C, fallback: Ctrl+Shift+K)
- Limited transparency (no click-through)

Linux:
- System tray icon with menu
- Global keyboard shortcut (Super+Space, fallback: Ctrl+Shift+K)
- Transparency support varies by window manager

**Requirements**

macOS:
- macOS 13+
- Xcode Command Line Tools
- Whisper CLI (for voice input)

Windows:
- Windows 10+
- Visual Studio Build Tools (for native modules)

Linux:
- Ubuntu 20.04+ / Fedora 35+ / Arch (rolling)
- build-essential (for native modules)

All Platforms:
- Node.js 18+ (recommended: 20.x LTS or 22.x)
- Python 3.12+ with setuptools
- Claude Code CLI (`@anthropic-ai/claude-code`)

## Network Behavior

Clui CC operates almost entirely offline. The only outbound calls:
- `raw.githubusercontent.com/anthropics/*` - Marketplace catalog (cached 5 min, graceful fallback)
- `api.github.com/repos/anthropics/*/tarball/*` - Skill auto-install (skipped on failure)

No telemetry, analytics, or auto-update mechanisms. All Claude Code interaction goes through the local CLI.

## Testing and Debugging

```bash
# Run environment diagnostic
npm run doctor

# Check for issues with Node.js, Python, Claude CLI, Whisper
# Outputs system info, dependency versions, PATH checks
```

Debug locations:
- Main process logs: Electron console (when running `npm run dev`)
- Renderer DevTools: Cmd+Option+I (when window is focused)
- Stderr buffer: captured per-tab in RunManager (100 lines)
- Permission server: localhost:19836 (only accepts 127.0.0.1)

## Important Development Notes

- **Renderer changes**: hot reload automatically
- **Main process changes**: require restarting `npm run dev`
- **IPC changes**: update `src/shared/types.ts` for channel definitions
- **Permission mode**: uses `--permission-mode default` (PTY interactive transport is legacy and disabled)
- **Session resumption**: each tab maintains a Claude session ID for `--resume`
- **Process cleanup**: ControlPlane handles SIGTERM/SIGINT for graceful shutdown
- **Credential safety**: `CLAUDECODE` env var is explicitly removed from spawned processes

## Common Patterns

### Adding a New IPC Channel
1. Define channel name in `src/shared/types.ts` under `IPC` const
2. Add handler in `src/main/index.ts`: `ipcMain.handle('channel-name', ...)`
3. Add method in `src/preload/index.ts`: expose via `contextBridge`
4. Call from renderer: `window.clui.methodName(...)`

### Adding a New Event Type
1. Add to `NormalizedEvent` union in `src/shared/types.ts`
2. Map raw event in `EventNormalizer.normalize()`
3. Handle in `sessionStore.handleNormalizedEvent()`
4. Render in `ConversationView` component

### Adding a New Tab State
1. Update state machine transitions in `ControlPlane._transitionTab()`
2. Add corresponding UI state in Zustand store
3. Update health reconciliation logic if needed

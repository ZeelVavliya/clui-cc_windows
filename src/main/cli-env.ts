import { execSync } from 'child_process'

const IS_WINDOWS = process.platform === 'win32'
const PATH_SEP = IS_WINDOWS ? ';' : ':'

let cachedPath: string | null = null

function appendPathEntries(target: string[], seen: Set<string>, rawPath: string | undefined): void {
  if (!rawPath) return
  for (const entry of rawPath.split(PATH_SEP)) {
    const p = entry.trim()
    if (!p || seen.has(p)) continue
    seen.add(p)
    target.push(p)
  }
}

export function getCliPath(): string {
  if (cachedPath) return cachedPath

  const ordered: string[] = []
  const seen = new Set<string>()

  // Start from current process PATH.
  appendPathEntries(ordered, seen, process.env.PATH)

  if (IS_WINDOWS) {
    // Common npm global install locations on Windows.
    const appData = process.env.APPDATA || ''
    const localAppData = process.env.LOCALAPPDATA || ''
    const userProfile = process.env.USERPROFILE || ''
    appendPathEntries(ordered, seen, [
      `${appData}\\npm`,
      `${localAppData}\\npm`,
      `${userProfile}\\AppData\\Roaming\\npm`,
      `${userProfile}\\.npm-global\\bin`,
      'C:\\Program Files\\nodejs',
      'C:\\Program Files (x86)\\nodejs',
    ].join(PATH_SEP))
  } else {
    // macOS/Linux: add common binary locations.
    appendPathEntries(ordered, seen, '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin')

    const pathCommands = [
      '/bin/zsh -ilc "echo $PATH"',
      '/bin/zsh -lc "echo $PATH"',
      '/bin/bash -lc "echo $PATH"',
    ]

    for (const cmd of pathCommands) {
      try {
        const discovered = execSync(cmd, { encoding: 'utf-8', timeout: 3000 }).trim()
        appendPathEntries(ordered, seen, discovered)
      } catch {
        // Keep trying fallbacks.
      }
    }
  }

  cachedPath = ordered.join(PATH_SEP)
  return cachedPath
}

export function getCliEnv(extraEnv?: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...extraEnv,
    PATH: getCliPath(),
  }
  delete env.CLAUDECODE
  return env
}

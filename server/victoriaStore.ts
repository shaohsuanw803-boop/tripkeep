import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

export interface VictoriaStore {
  read(): string | undefined
  save(token: string): void
  forget(): void
}

export type VictoriaSaveIssue = 'access' | 'protection' | 'conflict' | 'verify' | 'save'

class ProtectionError extends Error {}

function storageProblem(error: unknown): VictoriaSaveIssue {
  if (error instanceof ProtectionError) return 'protection'
  if (error && typeof error === 'object' && 'code' in error) {
    if (error.code === 'EEXIST') return 'conflict'
    if (['EACCES', 'EPERM', 'EROFS', 'ENOSPC'].includes(String(error.code))) return 'access'
  }
  return 'save'
}

// Keep the verified string inside the current server session. The browser gets
// only an unrelated revision ID, so an old tab cannot save a replacement key.
export function victoriaSession(store: VictoriaStore, token: string) {
  let wrote = false
  function verify(): VictoriaSaveIssue | undefined {
    try {
      const current = store.read()
      if (current !== token) return current === undefined ? 'verify' : 'conflict'
    } catch {
      return 'verify'
    }
  }
  return {
    revision: randomUUID(),
    verify,
    save(): VictoriaSaveIssue | undefined {
      try {
        const current = store.read()
        if (current === token) return
        if (current !== undefined) return 'conflict'
        store.save(token)
        wrote = true
      } catch (error) {
        return storageProblem(error)
      }
      // The new value must survive the same read and decrypt path used on startup.
      return verify()
    },
    forget(remembered: boolean) {
      if ((wrote || remembered) && store.read() === token) store.forget()
    },
  }
}

// Use the current Windows account's Data Protection API. No token in the
// command line, inherited environment, log, browser storage or client build.
function protect(value: string, encrypt: boolean) {
  const system = process.env.SystemRoot
  if (!system) throw new ProtectionError('Windows protection unavailable')
  const command = [
    "$ErrorActionPreference='Stop'",
    'Add-Type -AssemblyName System.Security',
    '$scope=[System.Security.Cryptography.DataProtectionScope]::CurrentUser',
    '$value=[Console]::In.ReadToEnd()',
    encrypt
      ? '$bytes=[Text.Encoding]::UTF8.GetBytes($value);$out=[System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope);[Console]::Out.Write([Convert]::ToBase64String($out))'
      : '$bytes=[Convert]::FromBase64String($value);$out=[System.Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,$scope);[Console]::Out.Write([Text.Encoding]::UTF8.GetString($out))',
  ].join(';')
  const child = spawnSync(
    resolve(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
    {
      input: value,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 8192,
      stdio: ['pipe', 'pipe', 'ignore'],
      env: {
        SystemRoot: system,
        TEMP: process.env.TEMP,
        TMP: process.env.TMP,
        USERPROFILE: process.env.USERPROFILE,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
        APPDATA: process.env.APPDATA,
      },
    },
  )
  if (child.status !== 0 || !child.stdout) throw new ProtectionError('Windows protection failed')
  return child.stdout
}

export function windowsVictoriaStore(root: string): VictoriaStore | undefined {
  if (process.platform !== 'win32') return
  // .env.* is denied by Vite, excluded from Git and outside the static site.
  const file = resolve(root, '.env.victoria-vault.local')
  function exists() {
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (!stat) return false
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 8192) throw new Error('Invalid store')
    return true
  }
  return {
    read() {
      if (!exists()) return
      const token = protect(readFileSync(file, 'utf8'), false)
      if (!/^[!-~]{1,512}$/u.test(token)) throw new Error('Invalid token')
      return token
    },
    save(token) {
      if (!/^[!-~]{1,512}$/u.test(token)) throw new Error('Invalid token')
      const encrypted = protect(token, true)
      if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(encrypted)) throw new Error('Invalid protected token')
      // Do not overwrite another server's saved connection.
      writeFileSync(file, encrypted, { mode: 0o600, flag: 'wx' })
    },
    forget() {
      if (exists()) unlinkSync(file)
    },
  }
}

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * W13-001. A file that starts with 'use server' may export async functions only.
 * Any other value arrives in the browser as undefined in the production build, and the page crashes.
 * The development server hides this, so the rule is checked here.
 */
function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'node_modules' ? [] : sourceFiles(path)
    return /\.(ts|tsx)$/.test(name) && !/\.test\./.test(name) ? [path] : []
  })
}

describe("'use server' files", () => {
  const files = sourceFiles(join(process.cwd(), 'src')).filter((path) => /^\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*['"]use server['"]/.test(readFileSync(path, 'utf8')))

  it('finds the action files', () => {
    expect(files.length).toBeGreaterThan(10)
  })

  it('export async functions only', () => {
    const offenders: string[] = []
    for (const path of files) {
      const text = readFileSync(path, 'utf8')
      for (const match of text.matchAll(/^export\s+(?!async\s+function\b)(?!type\b)(?!interface\b)[^\n]*/gm)) offenders.push(`${path.replace(process.cwd() + '/', '')}: ${match[0].slice(0, 80)}`)
    }
    expect(offenders).toEqual([])
  })
})

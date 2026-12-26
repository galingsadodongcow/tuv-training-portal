// Turns Playwright's JSON result into a short summary for the GitHub job page.
import { existsSync, readFileSync } from 'node:fs'

const label = process.argv[2] ?? 'Playwright'
const file = 'test-results/results.json'
if (!existsSync(file)) {
  console.log(`### ${label}\n\nNo result file. The run stopped before the tests started.`)
  process.exit(0)
}

const report = JSON.parse(readFileSync(file, 'utf8'))
const failed = []
const walk = (suite, path) => {
  for (const spec of suite.specs ?? []) {
    for (const test of spec.tests ?? []) {
      if (test.status !== 'unexpected' && test.status !== 'flaky') continue
      const last = test.results?.at(-1)
      const message = (last?.error?.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n').slice(0, 3).join(' ').slice(0, 300)
      failed.push({ status: test.status === 'flaky' ? 'Flaky' : 'Failed', where: `${spec.file}:${spec.line}`, title: [...path, spec.title].join(' › '), message })
    }
  }
  for (const child of suite.suites ?? []) walk(child, child.file === child.title ? path : [...path, child.title])
}
for (const suite of report.suites ?? []) walk(suite, [])

const stats = report.stats ?? {}
console.log(`### ${label}\n`)
console.log(`Passed ${stats.expected ?? 0}. Failed ${stats.unexpected ?? 0}. Flaky ${stats.flaky ?? 0}. Skipped ${stats.skipped ?? 0}.\n`)
if (failed.length) {
  console.log('| Result | Test | Where | First lines of the error |\n| --- | --- | --- | --- |')
  for (const item of failed) console.log(`| ${item.status} | ${item.title.replaceAll('|', '\\|')} | ${item.where} | ${item.message.replaceAll('|', '\\|')} |`)
}

/** Builds dist/ExtractorAnvil.exe: one file with Node inside, nothing to install (Node single executable). */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { build } from 'esbuild'

fs.rmSync('dist', { recursive: true, force: true })
await build({
  entryPoints: ['src/cli.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: 'dist/extractor.cjs',
  logLevel: 'warning',
  // import.meta.dirname is only used when run with node from the repo, never inside the .exe.
  logOverride: { 'empty-import-meta': 'silent' },
})
fs.writeFileSync(
  'dist/sea-config.json',
  JSON.stringify({ main: 'dist/extractor.cjs', output: 'dist/ExtractorAnvil.exe', disableExperimentalSEAWarning: true }),
)
execFileSync(process.execPath, ['--build-sea', 'dist/sea-config.json'], { stdio: 'inherit' })
console.log(`dist/ExtractorAnvil.exe (${(fs.statSync('dist/ExtractorAnvil.exe').size / 2 ** 20).toFixed(0)} MB)`)

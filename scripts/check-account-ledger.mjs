// Offline compiler-only check. No Nuxt startup, dotenv, credentials, or DB.
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import { parse, compileScript, compileTemplate } from '@vue/compiler-sfc'
import { transformSync } from 'esbuild'
const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z', '--', 'shared', 'server', 'app'], { encoding: 'utf8' }).split('\0').filter(Boolean)
let ts = 0, vue = 0
for (const file of files) {
  if (!/\.(vue|ts)$/.test(file)) continue
  const source = fs.readFileSync(file, 'utf8')
  if (file.endsWith('.ts')) { transformSync(source, { loader: 'ts', sourcefile: file }); ts++; continue }
  const { descriptor, errors } = parse(source, { filename: file })
  if (errors.length) throw new Error(`${file}: ${errors}`)
  const script = descriptor.scriptSetup || descriptor.script ? compileScript(descriptor, { id: file }) : null
  if (script) transformSync(script.content, { loader: 'ts', sourcefile: file })
  if (descriptor.template) {
    const result = compileTemplate({ source: descriptor.template.content, filename: file, id: file, compilerOptions: { bindingMetadata: script?.bindings, expressionPlugins: ['typescript'] } })
    if (result.errors.length) throw new Error(`${file}: ${result.errors}`)
    transformSync(result.code, { loader: 'ts', sourcefile: file })
  }
  vue++
}
console.log(`Compiled ${ts} TypeScript files and ${vue} Vue SFCs`)

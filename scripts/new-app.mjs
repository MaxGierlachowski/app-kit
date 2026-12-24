#!/usr/bin/env node
// Starts a new app from template/, with the kit already wired up:
//
//   npm run new-app -- "Carrot Garden" ../carrot-garden
//
// Refuses to write into a directory that has something in it.
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tarball } from './bump.mjs'

const [name, target] = process.argv.slice(2)
if (!name || !target || !/^[A-Za-z][A-Za-z0-9 ]*$/.test(name)) throw new Error('usage: npm run new-app -- "App Name" <directory>')
const directory = resolve(target)
if (existsSync(directory) && readdirSync(directory).length) throw new Error(`${directory} is not empty`)

const slug = name.toLowerCase().trim().replace(/ +/g, '-')
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const SKIP = new Set(['node_modules', '.expo', 'ios', 'android', 'dist', 'package-lock.json', 'expo-env.d.ts'])
cpSync(fileURLToPath(new URL('../template', import.meta.url)), directory, { recursive: true, filter: (source) => !SKIP.has(source.split('/').pop()) })

const words = [
  ['Kit Template', name.trim()],
  ['kit-template', slug],
  ['kittemplate', slug.replaceAll('-', '')],
]
const fill = (folder) => {
  for (const entry of readdirSync(folder)) {
    const path = join(folder, entry)
    if (statSync(path).isDirectory()) fill(path)
    else writeFileSync(path, words.reduce((text, [from, to]) => text.replaceAll(from, to), readFileSync(path, 'utf8')))
  }
}
fill(directory)
const manifest = join(directory, 'app/package.json')
const json = JSON.parse(readFileSync(manifest, 'utf8'))
json.dependencies['@mxgi/app-kit'] = tarball(version)
writeFileSync(manifest, `${JSON.stringify(json, null, 2)}\n`)
console.log(`${name} is in ${directory}. Next: cd ${target}/app && npm install, then follow ${target}/README.md`)

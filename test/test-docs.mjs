import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { test } from 'node:test'

const read = name => readFileSync(new URL('../' + name, import.meta.url), 'utf8')

test('repository version and documented compatibility are synchronized with package', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.ok(read('llms.txt').includes('Repository version: `' + pkg.version + '`'))
  assert.match(read('CHANGELOG.md'), new RegExp('^## (?:\\[)?v' + pkg.version.replaceAll('.', '\\.') + '(?:\\]| )', 'm'))
  const current = pkg.peerDependencies['@deepseek-ai/dsh-tools'].split('||').at(-1).trim()
  for (const file of ['README.md','README.en.md']) assert.ok(read(file).includes('`' + current + '`'), file)
})

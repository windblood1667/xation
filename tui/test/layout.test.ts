import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseLayoutTheme } from '../src/layout.ts'

test('layout theme parses nested components and split', () => {
  const theme = parseLayoutTheme({
    version: 1,
    name: 'right-input',
    palette: 'margin-dark',
    root: {
      type: 'split',
      when: { minWidth: 100 },
      wide: { type: 'row', children: [
        { type: 'component', component: 'transcript', grow: 1 },
        { type: 'component', component: 'composer', width: 36 },
      ] },
      narrow: { type: 'column', children: [
        { type: 'component', component: 'composer', height: 'auto' },
        { type: 'component', component: 'transcript', grow: 1 },
      ] },
    },
  })
  assert.equal(theme.root.type, 'split')
})

test('layout theme rejects executable and unbounded values', () => {
  assert.throws(() => parseLayoutTheme({
    version: 1,
    name: 'bad',
    root: { type: 'component', component: 'transcript; rm -rf /' },
  }), /Invalid theme layout/)
  assert.throws(() => parseLayoutTheme({
    version: 1,
    name: 'bad',
    root: { type: 'row', children: [] },
  }), /Invalid theme layout/)
})

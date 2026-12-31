import { test } from 'node:test'
import assert from 'node:assert/strict'
import { splitLink, isLocal, isMarkdown, basename, dirname, pathKey, slugify } from '../src/lib/links.ts'

test('split before decoding reserved characters and UTF-8', () => {
  assert.deepEqual(splitLink('../%E4%B8%AD%20%23.md?x=1#%E7%AB%A0%20A'), {
    path: '../中 #.md', fragment: '章 A'
  })
  assert.deepEqual(splitLink('#start'), { path: '', fragment: 'start' })
  assert.equal(splitLink('100%.md').path, '100%.md')
  assert.equal(splitLink('x%2520.md').path, 'x%20.md')
})

test('normalize file URIs and drive paths without losing root separators', () => {
  for (const link of ['file:///C:/a%20b.md', 'file://localhost/C:/a b.md', 'C:%5Ca%20b.md', '/C:/a b.md']) {
    assert.equal(splitLink(link).path, 'C:/a b.md')
  }
  assert.equal(dirname('C:\\a.md'), 'C:\\')
  assert.equal(dirname('/a.md'), '/')
  assert.equal(dirname('D:\\foo\\'), 'D:\\')
  assert.equal(dirname('D:\\foo\\bar\\'), 'D:\\foo')
  assert.equal(dirname('C:\\'), 'C:\\')
  assert.equal(dirname('C:/'), 'C:/')
  assert.equal(dirname('/'), '/')
  assert.equal(dirname('/docs/sub///'), '/docs')
  assert.equal(basename('D:\\dir\\a.md'), 'a.md')
  assert.equal(pathKey('C:\\A.md'), pathKey('c:/a.md'))
})

test('limit local navigation to supported files and protocols', () => {
  for (const ext of ['MD', 'Markdown', 'mdown', 'mkd']) assert.ok(isMarkdown('x.' + ext))
  assert.ok(!isMarkdown('x.md.exe'))
  for (const link of ['javascript:alert(1)', 'http://example.org', 'file://host/share.md', '%5C%5Chost/a.md']) {
    assert.ok(!isLocal(splitLink(link).path))
  }
  assert.ok(isLocal('C:/docs/readme.md') && isLocal('../readme.md'))
})

test('unicode heading slugs', () => {
  assert.equal(slugify(' 1. 中文 & Code! '), '1-中文-code')
  assert.equal(slugify('!!!'), 'section')
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { releaseTag } from './release-tag.mjs'

test('coordinated alpha and beta releases retain their own channels', () => {
  for (const suffix of ['alpha.1', 'alpha.2', 'alpha.4', 'beta.1']) {
    assert.equal(releaseTag(`1.1.0-${suffix}`), suffix.split('.')[0])
    assert.notEqual(releaseTag(`1.1.0-${suffix}`), 'latest')
  }
})

test('stable and other prerelease channels preserve their previous behavior', () => {
  assert.equal(releaseTag('1.2.0'), 'latest')
  assert.equal(releaseTag('1.3.0+build.1'), 'latest')
  assert.equal(releaseTag('1.1.0-rc.1'), 'next')
  assert.equal(releaseTag('1.1.0-alpha.1+build.1'), 'alpha')
  assert.throws(() => releaseTag(''), /Release version required/)
})

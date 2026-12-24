import test from 'node:test'
import assert from 'node:assert/strict'
import { readLanguage, displayName, savedLabel } from '../src/language.ts'

test('English is the default, with a local Chinese option', () => {
  assert.equal(readLanguage(undefined), 'en')
  assert.equal(readLanguage({ getItem: () => null }), 'en')
  assert.equal(
    readLanguage({
      getItem: () => {
        throw Error('blocked')
      },
    }),
    'en',
  )
  assert.equal(readLanguage({ getItem: () => 'zh' }), 'zh')
  assert.equal(readLanguage({ getItem: () => 'other' }), 'en')
})
test('location words are localised while preserving custom labels and street names', () => {
  assert.equal(displayName('我的位置', 'en'), 'My location')
  assert.equal(displayName('上次定位', 'en'), 'Previous location')
  assert.equal(displayName('My Home Street', 'en'), 'My Home Street')
  assert.equal(savedLabel('家', 'en'), 'Home')
  assert.equal(savedLabel('小窝', 'en'), '小窝')
  assert.equal(savedLabel('School Street', 'zh'), 'School Street')
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { legacyRedirect } from './legacy-redirects.mjs'

const handles = new Set([
  'sunday-stripes',
  'mallet-sunday-stripes',
  'the-birdie-machine',
  'the-breakfast-roller',
  'mallet-retro-roller-grey',
  'morning-dew',
  'golf-towel-green-stripe',
  'golf-towel-red-blue-stripe',
  'golf-towel-solid-blue',
  'the-corduroy',
  'sr-tee-black',
])

test('maps Squarespace product URLs to the new product pages', () => {
  assert.equal(legacyRedirect('/shop/p/sunday-stripes', handles), '/products/sunday-stripes/')
  assert.equal(legacyRedirect('/shop/p/birdie-machine', handles), '/products/the-birdie-machine/')
  assert.equal(legacyRedirect('/shop/p/breakfast-roller/', handles), '/products/the-breakfast-roller/')
  assert.equal(legacyRedirect('/shop/p/retro-roller-mallet-grey', handles), '/products/mallet-retro-roller-grey/')
  assert.equal(legacyRedirect('/shop/p/sunday-stripes-mallet', handles), '/products/mallet-sunday-stripes/')
  assert.equal(legacyRedirect('/shop/p/golf-towel-striped-green', handles), '/products/golf-towel-green-stripe/')
  assert.equal(legacyRedirect('/shop/p/golf-towel-striped-red-blue', handles), '/products/golf-towel-red-blue-stripe/')
})

test('sends the old tee page to the SR tee, not the shop', () => {
  assert.equal(legacyRedirect('/shop/p/the-tee', handles), '/products/sr-tee-black/')
  assert.equal(legacyRedirect('/shop/p/the-tee/?gclid=x', handles), '/products/sr-tee-black/?gclid=x')
  assert.equal(legacyRedirect('/shop/p/the-corduroy', handles), '/products/the-corduroy/')
  assert.equal(legacyRedirect('/shop/p/golf-towel-solid-blue', handles), '/products/golf-towel-solid-blue/')
})

test('keeps the query string for ad and Shopping attribution', () => {
  assert.equal(
    legacyRedirect('/shop/p/morning-dew?gclid=abc&srsltid=xyz', handles),
    '/products/morning-dew/?gclid=abc&srsltid=xyz',
  )
})

test('sends unknown products and category pages to the shop', () => {
  assert.equal(legacyRedirect('/shop/p/oz-and-mezz-putter-cover', handles), '/shop/')
  assert.equal(legacyRedirect('/shop/headcovers', handles), '/shop/')
  assert.equal(legacyRedirect('/contact-us', handles), '/contact/')
  assert.equal(legacyRedirect('/contact-us-1?gclid=a', handles), '/contact/?gclid=a#returns')
})

test('leaves current pages alone', () => {
  for (const url of ['/', '/shop', '/shop/', '/about/', '/contact?x=1', '/products/sunday-stripes/', '/cart']) {
    assert.equal(legacyRedirect(url, handles), null, url)
  }
})

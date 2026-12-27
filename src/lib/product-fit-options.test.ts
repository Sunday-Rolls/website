import { describe, expect, it } from 'vitest'
import { designKey, leadDescription, putterFitOptions } from '@/lib/product-fit-options'

describe('designKey', () => {
  it('matches the same design across putter types', () => {
    expect(designKey('Mallet - Retro Roller Grey')).toBe(designKey('Retro Roller - Grey'))
    expect(designKey('Oz - Sunday Stripes')).toBe(designKey('Sunday Stripes'))
    expect(designKey('Sunday Stripes - Oz.1/1i/Mezz.1')).toBe(designKey('Sunday Stripes'))
  })
})

describe('putterFitOptions', () => {
  it('links a Spider cover to the same design for a DF3', () => {
    const options = putterFitOptions({
      title: 'Mallet - Retro Roller Grey',
      handle: 'mallet-retro-roller-grey',
      subcategory: 'mallet',
    })
    expect(options.map((option) => option.subcategory)).toEqual(['center-shafted', 'mallet', 'oz-mezz'])
    expect(options[0]).toMatchObject({ href: '/products/retro-roller-grey', sameDesign: true })
    expect(options[1]).toMatchObject({ current: true })
    expect(options[2]).toMatchObject({ href: '/putter-covers/lab-oz-mezz', sameDesign: false })
  })

  it('finds every version of Sunday Stripes', () => {
    const options = putterFitOptions({
      title: 'Sunday Stripes',
      handle: 'sunday-stripes',
      subcategory: 'center-shafted',
    })
    expect(options[1].href).toBe('/products/mallet-sunday-stripes')
    expect(options[2].href).toBe('/products/oz-sunday-stripes')
  })

  it('returns nothing for products without a putter type', () => {
    expect(putterFitOptions({ title: 'Golf Towel - Green Stripe', handle: 'golf-towel-green-stripe' })).toEqual([])
  })
})

describe('leadDescription', () => {
  it('drops the key features and dimensions repeated in the description', () => {
    const description =
      'Nostalgic gaming energy. Expect head-turns. Precision Fit: Designed for the Spider Premium Protection: Velvet Dimensions: 4 in.'
    expect(
      leadDescription(description, [
        { label: 'Precision Fit', text: 'Designed for the Spider' },
        { label: 'Premium Protection', text: 'Velvet' },
      ]),
    ).toBe('Nostalgic gaming energy. Expect head-turns.')
  })

  it('keeps descriptions without repeated features', () => {
    expect(leadDescription('A soft cotton towel.', [])).toBe('A soft cotton towel.')
  })
})

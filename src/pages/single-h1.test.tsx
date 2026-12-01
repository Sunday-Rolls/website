import { screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { AboutPage } from '@/pages/AboutPage'
import { ContactPage } from '@/pages/ContactPage'
import { GiftGuidePage } from '@/pages/GiftGuidePage'
import { renderWithRouter } from '@/test/test-utils'

/** Semrush flagged /about/ and /contact/ for a missing H1; every page needs exactly one. */
describe('page headings', () => {
  it.each([
    ['about', AboutPage, 'About Sunday Rolls Golf'],
    ['contact', ContactPage, 'Contact Sunday Rolls Golf'],
    ['gift guide', GiftGuidePage, 'Golf Gifts for Men and Dads, All Under $100'],
  ])('%s has one H1', (_name, Page, title) => {
    renderWithRouter(<Page />)
    const headings = screen.getAllByRole('heading', { level: 1 })
    expect(headings).toHaveLength(1)
    expect(headings[0]).toHaveTextContent(title)
  })

  it('links the gift guide to every putter fit', () => {
    renderWithRouter(<GiftGuidePage />)
    for (const name of ['DF3 headcover', 'mallet putter cover', 'Oz & Mezz putter cover']) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', expect.stringMatching(/\/putter-covers\//))
    }
  })
})

import giftGuideContent from '@/content/pages/gift-guide.json'

export interface GiftGuideSection {
  id: string
  heading: string
  /** Paragraphs may link with [label](/path). */
  paragraphs: string[]
  /** Product handles from product-catalog.json, shown as a grid. */
  products?: string[]
}

export interface GiftGuideContent {
  meta: { title: string; description: string }
  header: { title: string; subtitle: string }
  intro: string[]
  sections: GiftGuideSection[]
  faq: Array<{ question: string; answer: string }>
}

export const GIFT_GUIDE_PATH = '/golf-gifts'

export const giftGuide: GiftGuideContent = giftGuideContent

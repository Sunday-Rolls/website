import { useEffect, useMemo, useState } from 'react'
import { GIFT_GUIDE_PATH, giftGuide } from '@/lib/gift-guide'
import { trackViewItemList } from '@/lib/gtm'
import { applyPageMeta } from '@/lib/page-meta'
import { placeholderProducts } from '@/lib/product-catalog'
import { scheduleAfterLoad } from '@/lib/schedule'
import type { ShopifyProduct } from '@/lib/shopify'
import { ProductGrid } from '@/components/shop/ProductGrid'
import { Container } from '@/components/ui/Container'
import { LinkedText } from '@/components/ui/LinkedText'
import { PageHeader } from '@/components/ui/PageHeader'
import { cn } from '@/lib/utils'

/** /golf-gifts: gift guide built from content/pages/gift-guide.json. */
export function GiftGuidePage() {
  const [products, setProducts] = useState<ShopifyProduct[]>(placeholderProducts)

  useEffect(() => {
    applyPageMeta({
      title: giftGuide.meta.title,
      description: giftGuide.meta.description,
      path: GIFT_GUIDE_PATH,
      image: '/assets/shop/banner.jpg',
    })
    return scheduleAfterLoad(() => {
      void import('@/lib/shopify').then(({ fetchProducts }) =>
        fetchProducts(50).then((items) => {
          if (items.length > 0) setProducts(items)
        }),
      )
    }, 0)
  }, [])

  const sections = useMemo(
    () =>
      giftGuide.sections.map((section) => ({
        section,
        products: (section.products ?? [])
          .map((handle) => products.find((product) => product.handle === handle))
          .filter((product): product is ShopifyProduct => Boolean(product)),
      })),
    [products],
  )

  useEffect(() => {
    for (const { section, products: sectionProducts } of sections) {
      if (sectionProducts.length > 0) {
        trackViewItemList(`gifts_${section.id}`, `Gift guide — ${section.heading}`, sectionProducts)
      }
    }
  }, [sections])

  return (
    <>
      <section className="border-b border-sand bg-sand/40">
        <Container className="space-y-4 py-12 md:py-16">
          <PageHeader title={giftGuide.header.title} subtitle={giftGuide.header.subtitle} />
          <div className="max-w-3xl space-y-3 font-body text-body text-matte-black/80">
            {giftGuide.intro.map((paragraph) => (
              <p key={paragraph}>
                <LinkedText text={paragraph} />
              </p>
            ))}
          </div>
        </Container>
      </section>

      {sections.map(({ section, products: sectionProducts }, index) => (
        <section
          key={section.id}
          id={section.id}
          aria-labelledby={`gifts-${section.id}-heading`}
          className={cn('py-10 md:py-14', index % 2 === 0 ? 'bg-cream' : 'bg-warm-sand/45')}
        >
          <Container className="space-y-6">
            <div className="max-w-3xl space-y-3">
              <h2
                id={`gifts-${section.id}-heading`}
                className="font-display text-page-title text-heritage-green"
              >
                {section.heading}
              </h2>
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph} className="font-body text-body text-matte-black/80">
                  <LinkedText text={paragraph} />
                </p>
              ))}
            </div>
            {sectionProducts.length > 0 ? (
              <ProductGrid
                products={sectionProducts}
                listId={`gifts_${section.id}`}
                listName={`Gift guide — ${section.heading}`}
                priorityCount={index === 0 ? 1 : 0}
              />
            ) : null}
          </Container>
        </section>
      ))}

      <section aria-labelledby="gifts-faq-heading" className="bg-cream py-10 md:py-14">
        <Container className="max-w-3xl space-y-6">
          <h2 id="gifts-faq-heading" className="font-display text-page-title text-heritage-green">
            Gift questions
          </h2>
          <div className="divide-y divide-sand border-y border-sand">
            {giftGuide.faq.map((item) => (
              <details key={item.question} className="group py-4">
                <summary className="cursor-pointer list-none font-body text-lg font-semibold text-matte-black">
                  {item.question}
                </summary>
                <p className="mt-2 font-body text-matte-black/80">{item.answer}</p>
              </details>
            ))}
          </div>
        </Container>
      </section>
    </>
  )
}

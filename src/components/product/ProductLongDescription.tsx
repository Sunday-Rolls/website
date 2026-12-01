import type { ShopifyProduct } from '@/lib/shopify'
import { Container } from '@/components/ui/Container'
import { LinkedText } from '@/components/ui/LinkedText'

/**
 * The longer write-up from product-catalog.json (`details`). The short Shopify
 * description stays next to the price; this sits under the gallery so the page
 * has enough copy to rank. scripts/emit-spa-shells.mjs writes the same text into
 * the product page's HTML.
 */
export function ProductLongDescription({ product }: { product: ShopifyProduct }) {
  const details = product.details
  if (!details?.paragraphs.length) return null

  return (
    <section aria-labelledby="product-about-heading" className="border-t border-sand py-10 md:py-14">
      <Container className="max-w-3xl space-y-4">
        <h2
          id="product-about-heading"
          className="font-display text-section-title text-heritage-green"
        >
          {details.heading}
        </h2>
        {details.paragraphs.map((paragraph) => (
          <p key={paragraph} className="font-body text-body text-matte-black/80">
            <LinkedText text={paragraph} />
          </p>
        ))}
      </Container>
    </section>
  )
}

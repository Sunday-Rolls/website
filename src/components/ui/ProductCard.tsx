import { Link } from 'react-router-dom'
import { getButtonLabel } from '@/lib/content'
import { trackSelectItem } from '@/lib/gtm'
import { prefetchHandlers } from '@/lib/preload-route'
import { sitePath } from '@/lib/site-path'
import { productImageSrcSet, sizedImageUrl } from '@/lib/responsive-image'
import type { ShopifyProduct } from '@/lib/shopify'
import { cn } from '@/lib/utils'

interface ProductCardProps {
  product: ShopifyProduct
  className?: string
  listId?: string
  listName?: string
  /** Optional chip overlaid on the photo (e.g. "New!"). */
  badge?: string
  /** Slightly varies badge tilt when several cards share a badge. */
  badgeTilt?: number
  /** Hides the material line and "View details" link for shorter cards. */
  compact?: boolean
  /** Load immediately. Use for the image that can be the largest paint. */
  priority?: boolean
  /** Skip the photo until the slide is near the viewport. The frame stays reserved. */
  loadImage?: boolean
  imageSizes?: string
}

export function ProductCard({
  product,
  className,
  listId = 'shop',
  listName = 'Shop',
  badge,
  badgeTilt = -8,
  compact = false,
  priority = false,
  loadImage = true,
  imageSizes = '(min-width: 1100px) 25vw, (min-width: 640px) 33vw, 50vw',
}: ProductCardProps) {
  // A struck-through compare-at price means the product is on sale: tag it like the "New!" chip.
  const onSale = Boolean(product.compareAtPrice)
  const label = onSale ? 'Sale!' : badge
  const productPath = sitePath(`/products/${product.handle}`)
  const preload = prefetchHandlers(productPath)

  function handleSelect() {
    trackSelectItem(product, listId, listName)
  }

  return (
    <article className={cn('relative', className)}>
      {label ? (
        <span
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute -left-2 -top-2 z-20 inline-flex origin-center items-center px-2.5 py-1 font-body text-sm font-semibold tracking-wide text-cream shadow-sm',
            onSale ? 'bg-[#9b2226]' : 'bg-heritage-green',
          )}
          style={{ transform: `rotate(${badgeTilt}deg)` }}
        >
          {label}
        </span>
      ) : null}
      <Link
        to={productPath}
        onClick={handleSelect}
        className="group flex h-full flex-col border border-sand bg-white transition-shadow hover:shadow-md"
        {...preload}
      >
        <div className="relative overflow-hidden">
          <div className="aspect-[4/5] overflow-hidden bg-warm-sand">
            {loadImage && product.imageUrl ? (
              <img
                src={sizedImageUrl(product.imageUrl, 640) ?? product.imageUrl}
                srcSet={productImageSrcSet(product.imageUrl)}
                sizes={imageSizes}
                alt={product.imageAlt ?? product.title}
                width={640}
                height={800}
                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
                loading={priority ? 'eager' : 'lazy'}
                fetchPriority={priority ? 'high' : 'auto'}
                decoding={priority ? 'sync' : 'async'}
              />
            ) : (
              <div className="flex h-full items-center justify-center bg-gradient-to-b from-warm-sand to-sand">
                <span className="font-display text-2xl text-heritage-green/30">SR</span>
              </div>
            )}
          </div>
          {label ? <span className="sr-only">{label}</span> : null}
        </div>

        <div className="flex flex-1 flex-col gap-2 p-4">
          <h3 className="font-display text-xl text-heritage-green">{product.title}</h3>
          <p className="font-body text-body-small text-matte-black/70">
            {product.compareAtPrice ? (
              <>
                <s className="mr-2 text-matte-black/50">
                  <span className="sr-only">Was </span>
                  {product.compareAtPrice}
                </s>
                <span className="font-semibold text-heritage-green">
                  <span className="sr-only">Now </span>
                  {product.price}
                </span>
              </>
            ) : (
              product.price
            )}
          </p>
          {!compact && product.material ? (
            <p className="font-body text-body-small text-leather">{product.material}</p>
          ) : null}
          {!compact ? (
            <span className="mt-auto font-body text-label uppercase tracking-widest text-heritage-green transition-colors group-hover:text-forest-green">
              {getButtonLabel('viewDetails')} →
            </span>
          ) : null}
        </div>
      </Link>
    </article>
  )
}

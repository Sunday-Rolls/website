import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { leadDescription } from '@/lib/product-fit-options'
import { getReviewItems } from '@/lib/review-items'
import { averageRating, reviewsForProduct } from '@/lib/reviews'
import { useCart } from '@/lib/cart'
import { getButtonLabel, usePageContent } from '@/lib/content'
import { trackAddToCart } from '@/lib/gtm'
import type { ShopifyProduct } from '@/lib/shopify'
import { productSizeOptions } from '@/lib/product-sizes'
import { Button } from '@/components/ui/Button'
import { PutterFitSwitch } from '@/components/product/PutterFitSwitch'
import { SizePicker } from '@/components/product/SizePicker'
import { StickyMobileBar } from '@/components/ui/StickyMobileBar'
import { useScrolledOutOfView } from '@/lib/use-scrolled-out-of-view'

/** Matches cart.json freeShipping.threshold. */
const FREE_SHIPPING_NOTE = 'Free shipping on orders over $100 · 30-day returns'

const shopifyConfigured = Boolean(
  import.meta.env.VITE_SHOPIFY_STORE_DOMAIN && import.meta.env.VITE_SHOPIFY_STOREFRONT_TOKEN,
)

interface ProductDetailsProps {
  product: ShopifyProduct
}

export function ProductDetails({ product }: ProductDetailsProps) {
  const content = usePageContent('product')
  const navigate = useNavigate()
  const { addItem, isUpdating } = useCart()
  const [isAdding, setIsAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selectedSize, setSelectedSize] = useState<string | null>(null)
  const [buyBlock, setBuyBlock] = useState<HTMLDivElement | null>(null)
  const buyOutOfView = useScrolledOutOfView(buyBlock)
  const productReviews = reviewsForProduct(getReviewItems(), product.handle)
  const rating = productReviews.length ? averageRating(productReviews) : 0
  const sizeOptions = productSizeOptions(product)
  const needsSize = sizeOptions.length > 0

  const keyFeatures = product.keyFeatures
  const legacyFeatures =
    !keyFeatures?.length && product.features?.length
      ? product.features
      : !keyFeatures?.length
        ? content.defaultFeatures
        : []

  async function handleAddToCart() {
    if (!shopifyConfigured) {
      setError('Checkout isn’t available yet. Connect Shopify to enable cart.')
      return
    }

    if (needsSize && !selectedSize) {
      setError(content.sizeRequired ?? 'Choose a size first.')
      return
    }

    setIsAdding(true)
    setError(null)

    try {
      const { fetchProductByHandle, findVariantForSize } = await import('@/lib/shopify')
      let variantId = product.variantId
      if (needsSize && selectedSize) {
        const variants = product.variants?.length
          ? product.variants
          : (await fetchProductByHandle(product.handle))?.variants
        variantId = findVariantForSize(variants, selectedSize)?.id
      } else if (!variantId) {
        const live = await fetchProductByHandle(product.handle)
        variantId = live?.variantId
      }

      if (!variantId) {
        throw new Error('This product is missing a Shopify variant.')
      }

      // Head to the cart straight away: it holds a spot for the item, with a putt playing,
      // until Shopify has added it. A failed add shows in the cart's error banner.
      const added = addItem(variantId, 1)
      navigate('/cart')
      added
        .then((cart) => trackAddToCart({ ...product, variantId }, 1, cart.id))
        .catch(() => undefined)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add to cart')
    } finally {
      setIsAdding(false)
    }
  }

  const busy = isAdding || isUpdating
  const description = product.description
    ? leadDescription(product.description, keyFeatures)
    : ''

  function handleStickyAdd() {
    if (needsSize && !selectedSize) {
      buyBlock?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setError(content.sizeRequired ?? 'Choose a size first.')
      return
    }
    void handleAddToCart()
  }

  return (
    <div className="space-y-8">
      <div className="space-y-3 border-b border-sand pb-6">
        <h1 className="font-display text-page-title text-heritage-green">{product.title}</h1>
        <p className="font-body text-2xl text-matte-black">
          {product.compareAtPrice ? (
            <>
              <s className="mr-3 text-matte-black/50">
                <span className="sr-only">Was </span>
                {product.compareAtPrice}
              </s>
              <span className="text-heritage-green">
                <span className="sr-only">Now </span>
                {product.price}
              </span>
            </>
          ) : (
            product.price
          )}
        </p>
        {product.material ? (
          <p className="font-body text-body-small text-leather">{product.material}</p>
        ) : null}
        {productReviews.length ? (
          <a
            href="#product-reviews"
            className="inline-flex items-center gap-2 font-body text-body-small text-matte-black/80 hover:text-heritage-green"
          >
            <span className="text-heritage-green" aria-hidden="true">
              {'★'.repeat(Math.round(rating))}
            </span>
            <span>
              {rating.toFixed(1)} · {productReviews.length}{' '}
              {productReviews.length === 1 ? 'review' : 'reviews'}
            </span>
          </a>
        ) : null}
      </div>

      <PutterFitSwitch product={product} />

      <div ref={setBuyBlock} className="space-y-3">
        {needsSize ? (
          <SizePicker
            label={content.sizeLabel ?? 'Size'}
            options={sizeOptions}
            value={selectedSize}
            disabled={busy}
            onChange={(size) => {
              setSelectedSize(size)
              setError(null)
            }}
          />
        ) : null}
        <Button onClick={() => void handleAddToCart()} disabled={busy}>
          {busy ? getButtonLabel('addingToCart') : getButtonLabel('addToCart')}
        </Button>
        <p className="font-body text-body-small text-matte-black/70">{FREE_SHIPPING_NOTE}</p>
        {error ? (
          <p className="font-body text-body-small text-leather" role="alert">
            {error}
          </p>
        ) : null}
      </div>

      {description ? (
        <p className="font-body text-body text-matte-black/80">{description}</p>
      ) : null}

      {keyFeatures?.length ? (
        <div className="space-y-4">
          <p className="font-body text-label uppercase tracking-widest text-leather">
            {content.featuresHeading}
          </p>
          <ul className="space-y-3">
            {keyFeatures.map((feature) => (
              <li key={feature.label} className="font-body text-body text-matte-black/80">
                <span className="font-semibold text-heritage-green">{feature.label}:</span>{' '}
                {feature.text}
              </li>
            ))}
          </ul>
        </div>
      ) : legacyFeatures.length > 0 ? (
        <div className="space-y-4">
          <p className="font-body text-label uppercase tracking-widest text-leather">
            {content.featuresHeading}
          </p>
          <ul className="space-y-2 font-body text-body text-matte-black/80">
            {legacyFeatures.map((feature) => (
              <li key={feature}>• {feature}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {product.dimensionsDisplay ? (
        <div className="space-y-2 border-t border-sand pt-6">
          <p className="font-body text-label uppercase tracking-widest text-leather">
            {content.dimensionsHeading ?? 'Dimensions'}
          </p>
          <p className="font-body text-body text-matte-black/80">{product.dimensionsDisplay}</p>
        </div>
      ) : null}

      <StickyMobileBar show={buyOutOfView}>
        <div className="min-w-0">
          <p className="truncate font-body text-body-small text-matte-black">{product.title}</p>
          <p className="font-body text-body font-semibold text-heritage-green">{product.price}</p>
        </div>
        <Button onClick={handleStickyAdd} disabled={busy} className="shrink-0 px-5">
          {busy ? getButtonLabel('addingToCart') : getButtonLabel('addToCart')}
        </Button>
      </StickyMobileBar>
    </div>
  )
}

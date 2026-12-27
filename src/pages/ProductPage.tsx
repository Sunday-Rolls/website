import { useEffect, useState } from 'react'
import { useParams } from 'react-router-dom'
import { usePageContent } from '@/lib/content'
import { trackViewItem } from '@/lib/gtm'
import { applyPageMeta } from '@/lib/page-meta'
import { productMetaDescription, productSeoTitle } from '@/lib/product-seo.mjs'
import { placeholderProducts } from '@/lib/product-catalog'
import {
  applyProductJsonLd,
  buildProductJsonLd,
  clearProductJsonLd,
} from '@/lib/product-structured-data'
import { getReviewItems } from '@/lib/review-items'
import { reviewsForProduct } from '@/lib/reviews'
import type { ShopifyProduct } from '@/lib/shopify'
import { ProductDetails } from '@/components/product/ProductDetails'
import { ProductFitDetails } from '@/components/product/ProductFitDetails'
import { ProductGallery } from '@/components/product/ProductGallery'
import { ProductLongDescription } from '@/components/product/ProductLongDescription'
import { ProductReviews } from '@/components/product/ProductReviews'
import { ProductStory } from '@/components/product/ProductStory'
import { Container } from '@/components/ui/Container'
import { PageHeader } from '@/components/ui/PageHeader'
import { PageLoader } from '@/components/ui/PageLoader'

export function ProductPage() {
  const { handle = '' } = useParams()
  const content = usePageContent('product')
  const [product, setProduct] = useState<ShopifyProduct | null | undefined>(() =>
    placeholderProducts.find((entry) => entry.handle === handle),
  )

  useEffect(() => {
    let cancelled = false
    const known = placeholderProducts.find((entry) => entry.handle === handle)
    setProduct(known)

    void import('@/lib/shopify').then(({ fetchProductByHandle }) =>
      fetchProductByHandle(handle).then((item) => {
        if (cancelled) return
        let resolved: ShopifyProduct | null = item ?? known ?? null
        if (item && known) {
          const useStoreImages = Boolean(item.images?.length)
          resolved = {
            ...item,
            imageUrl: useStoreImages ? item.imageUrl : (known.imageUrl ?? item.imageUrl),
            imageAlt: useStoreImages ? item.imageAlt : (known.imageAlt ?? item.imageAlt),
            images: useStoreImages ? item.images : known.images,
            description: item.description || known.description,
            material: known.material ?? item.material,
            category: known.category ?? item.category,
            subcategory: known.subcategory ?? item.subcategory,
            keyFeatures: known.keyFeatures ?? item.keyFeatures,
            features: known.features ?? item.features,
            dimensionsDisplay: known.dimensionsDisplay ?? item.dimensionsDisplay,
            sizes: known.sizes ?? item.sizes,
            sku: item.sku ?? known.sku,
            seoTitle: known.seoTitle,
            metaDescription: known.metaDescription,
            details: known.details,
          }
        }
        setProduct(resolved)
        // Once per page, with the store product rather than the catalog placeholder.
        if (resolved) trackViewItem(resolved)
      }),
    )

    return () => {
      cancelled = true
    }
  }, [handle])

  useEffect(() => {
    if (product) {
      applyPageMeta({
        title: productSeoTitle(product),
        description: productMetaDescription(product) || content.meta.description,
        path: `/products/${product.handle}`,
        image: product.imageUrl,
        type: 'product',
      })
      const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href
      if (canonical) {
        applyProductJsonLd(
          buildProductJsonLd(product, reviewsForProduct(getReviewItems(), product.handle), canonical),
        )
      }
      return clearProductJsonLd
    }
    applyPageMeta({
      title: content.meta.title,
      description: content.meta.description,
      path: handle ? `/products/${handle}` : undefined,
    })
  }, [product, content.meta.title, content.meta.description, handle])

  if (product === undefined) {
    return (
      <Container>
        <PageLoader label={content.loading} />
      </Container>
    )
  }

  if (product === null) {
    return (
      <Container className="py-section-y">
        <PageHeader
          title={content.notFound.title}
          subtitle={content.notFound.description}
        />
      </Container>
    )
  }

  return (
    <>
      <Container className="grid gap-10 py-section-y lg:grid-cols-2 lg:gap-16">
        <ProductGallery product={product} />
        <ProductDetails product={product} />
      </Container>
      <ProductLongDescription product={product} />
      <ProductFitDetails product={product} />
      <ProductReviews product={product} />
      <ProductStory />
    </>
  )
}

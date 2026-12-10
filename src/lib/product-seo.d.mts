export interface ProductSeoInput {
  title?: string
  category?: string
  subcategory?: string
  /** Hand-written title from product-catalog.json; replaces the generated one. */
  seoTitle?: string
  /** Hand-written meta description from product-catalog.json. */
  metaDescription?: string
}
export function productDisplayName(title: string | undefined): string
export function productFitLabel(product: ProductSeoInput | undefined): string
export function productSeoTitle(product: ProductSeoInput | undefined): string
export function productMetaDescription(product: (ProductSeoInput & { description?: string }) | undefined): string
export function splitInlineLinks(text: string): Array<{ text: string; href?: string }>
export function stripInlineLinks(text: string): string
export function breadcrumbJsonLd(items: Array<[name: string, url?: string]>): Record<string, unknown>

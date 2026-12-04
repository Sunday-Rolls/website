import { Link } from 'react-router-dom'
import { putterFitOptions } from '@/lib/product-fit-options'
import type { ShopifyProduct } from '@/lib/shopify'
import { sitePath } from '@/lib/site-path'
import { cn } from '@/lib/utils'

/**
 * "Which putter do you have?" right under the price. Shoppers who land on the
 * wrong cover for their putter (for example an L.A.B. owner on the Spider page)
 * can jump to the same design for their putter, or to that putter's covers.
 */
export function PutterFitSwitch({ product }: { product: ShopifyProduct }) {
  const options = putterFitOptions(product)
  if (options.length === 0) return null
  const current = options.find((option) => option.current)

  return (
    <div className="space-y-2">
      <p className="font-body text-label uppercase tracking-widest text-leather">
        Which putter do you have?
      </p>
      <ul className="grid grid-cols-3 gap-2" aria-label="Putter type">
        {options.map((option) => {
          const body = (
            <>
              <span className="block font-body text-body-small font-semibold leading-tight">
                {option.label}
              </span>
              <span className="mt-0.5 block font-body text-[0.7rem] leading-tight opacity-75">
                {option.current ? 'This cover' : option.sameDesign ? 'Same design' : 'See covers'}
              </span>
            </>
          )
          const base = 'block h-full border px-2 py-2 text-center transition-colors'
          return (
            <li key={option.subcategory}>
              {option.current || !option.href ? (
                <span
                  aria-current={option.current ? 'true' : undefined}
                  className={cn(
                    base,
                    option.current
                      ? 'border-heritage-green bg-heritage-green text-white'
                      : 'border-sand text-matte-black/50',
                  )}
                >
                  {body}
                </span>
              ) : (
                <Link
                  to={sitePath(option.href)}
                  className={cn(base, 'border-sand text-heritage-green hover:border-heritage-green')}
                >
                  {body}
                </Link>
              )}
            </li>
          )
        })}
      </ul>
      {current ? (
        <p className="font-body text-body-small text-matte-black/70">
          {current.detail}
        </p>
      ) : null}
    </div>
  )
}

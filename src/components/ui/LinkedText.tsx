import { Link } from 'react-router-dom'
import { splitInlineLinks } from '@/lib/product-seo.mjs'
import { sitePath } from '@/lib/site-path'

/** Renders copy that marks links as [label](/path), as in shop.json and gift-guide.json. */
export function LinkedText({ text }: { text: string }) {
  return (
    <>
      {splitInlineLinks(text).map((part, index) =>
        part.href ? (
          <Link
            key={index}
            to={sitePath(part.href)}
            className="text-heritage-green underline underline-offset-4"
          >
            {part.text}
          </Link>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </>
  )
}

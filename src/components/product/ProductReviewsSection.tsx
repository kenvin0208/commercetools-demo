import type { ProductReview, ProductReviewSummary } from "@/src/lib/product-reviews";
import { ProductRatingBadge, StarRow } from "@/src/components/product/ProductRatingBadge";

type Props = {
  reviews: ProductReview[];
  summary?: ProductReviewSummary;
};

function formatReviewDate(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

export function ProductReviewsSection({ reviews, summary }: Props) {
  const effectiveSummary = summary ?? {
    count: reviews.length,
    averageRating:
      reviews.length > 0
        ? Math.round((reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length) * 10) / 10
        : 0,
  };

  return (
    <section id="reviews" className="mt-14 border-t border-slate-200 pt-10">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">Customer Feedback</p>
          <h2 className="mt-1 text-2xl font-bold text-slate-900">Product Reviews</h2>
        </div>
        <ProductRatingBadge summary={effectiveSummary} />
      </div>

      {reviews.length === 0 ? (
        <div className="mt-6 rounded-2xl border border-dashed border-slate-200 bg-slate-50 p-8 text-center text-sm text-slate-500">
          No customer reviews yet for this product.
        </div>
      ) : (
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          {reviews.map((review) => {
            const dateLabel = formatReviewDate(review.createdAt);
            return (
              <article
                key={review.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="font-semibold text-slate-900">{review.authorName}</p>
                    {dateLabel ? <p className="mt-0.5 text-xs text-slate-500">{dateLabel}</p> : null}
                  </div>
                  <StarRow rating={review.rating} />
                </div>
                {review.comment ? (
                  <p className="mt-3 whitespace-pre-line text-sm leading-6 text-slate-700">
                    {review.comment}
                  </p>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

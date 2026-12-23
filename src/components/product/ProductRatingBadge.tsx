import type { ProductReviewSummary } from "@/src/lib/product-reviews";

type Props = {
  summary?: ProductReviewSummary;
  compact?: boolean;
};

export function StarRow({ rating, sizeClass = "h-4 w-4" }: { rating: number; sizeClass?: string }) {
  const filledCount = Math.round(rating);
  return (
    <span className="inline-flex items-center gap-0.5" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((star) => (
        <svg
          key={star}
          viewBox="0 0 20 20"
          fill="currentColor"
          className={`${sizeClass} ${star <= filledCount ? "text-amber-400" : "text-slate-200"}`}
        >
          <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
        </svg>
      ))}
    </span>
  );
}

export function ProductRatingBadge({ summary, compact = false }: Props) {
  const count = summary?.count ?? 0;
  const averageRating = summary?.averageRating ?? 0;

  if (count === 0) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-slate-400">
        <StarRow rating={0} sizeClass={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
        <span>No reviews yet</span>
      </div>
    );
  }

  return (
    <div
      className={`flex items-center gap-1.5 ${compact ? "text-xs" : "text-sm"} text-slate-700`}
      aria-label={`Rated ${averageRating.toFixed(1)} out of 5 from ${count} review${count === 1 ? "" : "s"}`}
    >
      <StarRow rating={averageRating} sizeClass={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
      <span className="font-semibold text-slate-900">{averageRating.toFixed(1)}</span>
      <span className="text-slate-500">
        ({count}
        {compact ? "" : ` review${count === 1 ? "" : "s"}`})
      </span>
    </div>
  );
}

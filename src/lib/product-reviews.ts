export const PRODUCT_REVIEWS_CONTAINER = "product-reviews";

export type ProductReview = {
  id: string;
  productId?: string;
  productKey?: string;
  productName?: string;
  authorName: string;
  rating: number;
  comment: string;
  status: string;
  createdAt?: string;
};

export type ProductReviewSummary = {
  averageRating: number;
  count: number;
};

function readString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function normalizeCustomObjectToProductReview(
  key: string,
  rawValue: unknown,
  meta?: { createdAt?: string; lastModifiedAt?: string },
): ProductReview | null {
  let parsed = rawValue;
  if (typeof rawValue === "string") {
    try {
      parsed = JSON.parse(rawValue);
    } catch {
      return null;
    }
  }

  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const status = (readString(record.status) ?? "pending").toLowerCase();
  if (status !== "approved") {
    return null;
  }

  const productId = readString(record.productId);
  const productKey = readString(record.productKey);
  if (!productId && !productKey) {
    return null;
  }

  const numericRating = Number(record.rating);
  if (!Number.isFinite(numericRating)) {
    return null;
  }
  const rating = Math.min(5, Math.max(1, Math.round(numericRating)));

  return {
    id: key,
    productId,
    productKey,
    productName: readString(record.productName),
    authorName: readString(record.authorName) ?? "Customer",
    rating,
    comment: readString(record.comment) ?? "",
    status,
    createdAt: readString(record.createdAt) ?? meta?.createdAt ?? meta?.lastModifiedAt,
  };
}

export function resolveReviewsForProduct(
  reviews: ProductReview[],
  product: { id?: string; key?: string },
): ProductReview[] {
  const matched = reviews.filter((review) => {
    const idMatches = Boolean(product.id && review.productId && review.productId === product.id);
    const keyMatches = Boolean(product.key && review.productKey && review.productKey === product.key);
    return idMatches || keyMatches;
  });

  return matched.sort((a, b) => {
    const aMs = a.createdAt ? Date.parse(a.createdAt) : 0;
    const bMs = b.createdAt ? Date.parse(b.createdAt) : 0;
    return (Number.isFinite(bMs) ? bMs : 0) - (Number.isFinite(aMs) ? aMs : 0);
  });
}

export function summarizeProductReviews(reviews: ProductReview[]): ProductReviewSummary {
  if (reviews.length === 0) {
    return { averageRating: 0, count: 0 };
  }

  const sum = reviews.reduce((total, review) => total + review.rating, 0);
  const averageRating = Math.round((sum / reviews.length) * 10) / 10;
  return {
    averageRating,
    count: reviews.length,
  };
}

import { cache } from "react";
import { apiRoot, hasCtpCredentials } from "@/src/lib/commercetools/client";
import {
  PRODUCT_REVIEWS_CONTAINER,
  normalizeCustomObjectToProductReview,
  type ProductReview,
} from "@/src/lib/product-reviews";

export const getApprovedProductReviews = cache(async (): Promise<ProductReview[]> => {
  if (!hasCtpCredentials || !apiRoot) {
    return [];
  }

  try {
    const reviews: ProductReview[] = [];
    let offset = 0;

    while (true) {
      const response = await apiRoot
        .customObjects()
        .withContainer({ container: PRODUCT_REVIEWS_CONTAINER })
        .get({
          queryArgs: {
            limit: 500,
            offset,
            withTotal: false,
            sort: "lastModifiedAt desc",
          },
        })
        .execute();

      const results = response.body.results ?? [];
      for (const item of results) {
        const normalized = normalizeCustomObjectToProductReview(item.key, item.value, {
          createdAt: item.createdAt,
          lastModifiedAt: item.lastModifiedAt,
        });
        if (normalized) {
          reviews.push(normalized);
        }
      }

      if (results.length < 500) {
        break;
      }
      offset += results.length;
    }

    return reviews;
  } catch (error) {
    console.error("Failed to load product reviews from commercetools", error);
    return [];
  }
});

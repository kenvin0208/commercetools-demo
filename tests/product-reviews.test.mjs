import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import ts from "typescript";
import { createRequire } from "node:module";

const requireDependency = createRequire(import.meta.url);

function load(file, mocks = {}) {
  const filename = path.resolve(file);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
  }).outputText;

  const compiledModule = { exports: {} };
  const localRequire = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.startsWith(".")) return load(path.resolve(path.dirname(filename), `${name}.ts`), mocks);
    return requireDependency(name);
  };

  const context = vm.createContext({
    module: compiledModule,
    exports: compiledModule.exports,
    require: localRequire,
    console,
    process,
  });

  new vm.Script(source, { filename }).runInContext(context);
  return compiledModule.exports;
}

const reviewsLib = load("src/lib/product-reviews.ts");

test("normalizeCustomObjectToProductReview keeps approved reviews and strips private email", () => {
  const approved = reviewsLib.normalizeCustomObjectToProductReview("rev-1", {
    productId: "3eab7ae1-b7b1-47d0-b372-2689c812fa47",
    productKey: "abigail-lounge-chair",
    authorName: "Nam Nguyen",
    email: "secret-user@example.com",
    rating: 5,
    comment: "Great quality!",
    status: "approved",
    createdAt: "2026-12-02T07:36:07.790Z",
  });

  assert.ok(approved);
  assert.equal(approved.authorName, "Nam Nguyen");
  assert.equal(approved.rating, 5);
  assert.equal(approved.comment, "Great quality!");
  assert.equal("email" in approved, false);

  const pending = reviewsLib.normalizeCustomObjectToProductReview("rev-2", {
    productId: "3eab7ae1-b7b1-47d0-b372-2689c812fa47",
    authorName: "Test",
    rating: 4,
    comment: "Pending",
    status: "pending",
  });
  assert.equal(pending, null);
});

test("resolveReviewsForProduct and summarizeProductReviews compute average, count, and order", () => {
  const reviews = [
    { id: "r1", productId: "p1", authorName: "A", rating: 4, comment: "Nice", status: "approved", createdAt: "2026-12-01T10:00:00Z" },
    { id: "r2", productKey: "k1", authorName: "B", rating: 5, comment: "Love it", status: "approved", createdAt: "2026-12-05T10:00:00Z" },
    { id: "r3", productId: "p2", authorName: "C", rating: 1, comment: "Other", status: "approved", createdAt: "2026-12-06T10:00:00Z" },
  ];

  const matched = reviewsLib.resolveReviewsForProduct(reviews, { id: "p1", key: "k1" });
  assert.equal(matched.length, 2);
  assert.equal(matched[0].id, "r2");
  assert.equal(matched[1].id, "r1");

  const summary = reviewsLib.summarizeProductReviews(matched);
  assert.equal(summary.averageRating, 4.5);
  assert.equal(summary.count, 2);
  const emptySummary = reviewsLib.summarizeProductReviews([]);
  assert.equal(emptySummary.averageRating, 0);
  assert.equal(emptySummary.count, 0);
});

test("ProductCard and ProductDetailPage render product review rating and list", async () => {
  const React = requireDependency("react");
  const { renderToStaticMarkup } = requireDependency("react-dom/server");
  const { ProductRatingBadge, StarRow } = load("src/components/product/ProductRatingBadge.tsx");
  const { ProductReviewsSection } = load("src/components/product/ProductReviewsSection.tsx", {
    "@/src/components/product/ProductRatingBadge": { ProductRatingBadge, StarRow },
  });
  const { ProductCard } = load("src/components/site/ProductCard.tsx", {
    "next/link": {
      __esModule: true,
      default: ({ href, children, ...props }) => React.createElement("a", { href, ...props }, children),
    },
    "next/image": {
      __esModule: true,
      default: ({ alt, ...props }) => React.createElement("img", { alt, ...props }),
    },
    "@/src/utils/localized": { getLocalizedValue: (v) => v?.["en-US"] ?? "" },
    "@/src/utils/price": { formatPrice: (c, cur) => `${cur} ${c}` },
    "@/src/components/site/CartAddButton": { CartAddButton: () => null },
    "@/src/components/account/WishlistButton": { WishlistButton: () => null },
    "@/src/components/product/ProductLabelsOverlay": { ProductLabelsOverlay: () => null },
    "@/src/components/product/ProductRatingBadge": { ProductRatingBadge, StarRow },
  });

  const cardHtml = renderToStaticMarkup(
    React.createElement(ProductCard, {
      product: {
        id: "3eab7ae1-b7b1-47d0-b372-2689c812fa47",
        key: "abigail-lounge-chair",
        name: { "en-US": "Abigail Lounge Chair" },
        slug: { "en-US": "abigail-lounge-chair" },
        reviewSummary: { averageRating: 5, count: 1 },
      },
    }),
  );
  assert.match(cardHtml, /5\.0/);
  assert.match(cardHtml, /\(1\)/);

  const sectionHtml = renderToStaticMarkup(
    React.createElement(ProductReviewsSection, {
      summary: { averageRating: 5, count: 1 },
      reviews: [
        {
          id: "rev-1",
          productId: "3eab7ae1-b7b1-47d0-b372-2689c812fa47",
          authorName: "Nam Nguyen",
          rating: 5,
          comment: "Super comfy chair",
          status: "approved",
          createdAt: "2026-12-02T07:36:07.790Z",
        },
      ],
    }),
  );
  assert.match(sectionHtml, /Product Reviews/);
  assert.match(sectionHtml, /Nam Nguyen/);
  assert.match(sectionHtml, /Super comfy chair/);
  assert.match(sectionHtml, /1 review/);
});

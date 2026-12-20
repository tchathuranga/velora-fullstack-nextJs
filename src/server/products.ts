import type { PoolClient } from "pg";
import { z } from "zod";
import { queryOne } from "./db";
import { parseDayRange } from "@/lib/shipping";
import { badRequest } from "./http";
import { isOwnCloudinaryUrl } from "./cloudinary";
import { createProductSchema } from "./validation";

export type ProductInput = z.infer<typeof createProductSchema>;

/** Column order shared by the INSERT and UPDATE statements. */
export const PRODUCT_COLUMNS = [
  "category_id",
  "subcategory_id",
  "title",
  "price",
  "quantity",
  "brand",
  "condition",
  "size",
  "color",
  "package_include",
  "custom_specs",
  "description",
  "handling_days_min",
  "handling_days_max",
  "delivery_days_min",
  "delivery_days_max",
  "delivery_fee",
  "extra_delivery_fee",
  "free_delivery",
  "returns_accepted",
  "payment_methods",
  "location",
  "images",
  "compare_at_price",
  "sale_ends_at",
] as const;

/**
 * Values for PRODUCT_COLUMNS. For listings with variations, the stock is the sum of the variations' stock and the
 * headline price is the cheapest variation (the database keeps them in step afterwards, see saveVariations), so lists,
 * "Out of Stock" and the order flow all agree with the variants.
 */
export function productValues(input: ProductInput): unknown[] {
  const combos = input.variations?.combinations ?? [];
  const hasVariations = Boolean(input.variations && combos.length > 0);
  const quantity = hasVariations ? combos.reduce((sum, c) => sum + c.quantity, 0) : input.quantity;
  const price = hasVariations ? Math.min(...combos.map((c) => c.price)) : input.price;
  // The schema guarantees a number of days in both; the database stores them as whole numbers.
  const handling = parseDayRange(input.handlingTime) ?? { min: 0, max: 0 };
  const delivery = parseDayRange(input.deliveryTime) ?? { min: 0, max: 0 };
  // Without variations the listing carries its own sale price. With variations each variant has one (the database keeps
  // the listing's headline original price in step with the cheapest variant) and only the end date is shared.
  const onSale = hasVariations ? combos.some((c) => c.compareAtPrice != null) : input.compareAtPrice != null;

  return [
    input.categoryId ?? null,
    input.subcategoryId ?? null,
    input.title,
    price,
    quantity,
    input.brand,
    input.condition,
    input.size || null,
    input.color || null,
    input.packageInclude || null,
    JSON.stringify(input.customSpecs.filter((s) => s.label && s.value)),
    input.description,
    handling.min,
    handling.max,
    delivery.min,
    delivery.max,
    input.freeDelivery ? 0 : input.deliveryFee,
    input.freeDelivery ? 0 : input.extraDeliveryFee,
    input.freeDelivery,
    input.returnsAccepted,
    input.paymentMethods,
    input.location,
    JSON.stringify(input.images),
    onSale && !hasVariations ? input.compareAtPrice : null,
    onSale ? (input.saleEndsAt ?? null) : null,
  ];
}

/**
 * Replaces a listing's variations (attributes, options, photos, priced and stocked variants) inside the caller's
 * transaction. Variants are matched by id so one that survives an edit keeps its identity; pass null for "no variations".
 * A database trigger then keeps products.quantity / products.price equal to the variants' total stock / cheapest price.
 */
export async function saveVariations(client: PoolClient, productId: string, variations: ProductInput["variations"]) {
  const has = Boolean(variations && variations.combinations.length > 0);
  await client.query("SELECT replace_product_variations($1, $2::jsonb)", [productId, has ? JSON.stringify(variations) : null]);
}

/**
 * Every photo must be hosted in our Cloudinary account, except photos the listing already has (`existing`), so a listing
 * whose older photos live elsewhere can still be edited without re-uploading them.
 */
export function assertListingImages(input: ProductInput, existing: Iterable<string> = []) {
  const known = new Set(existing);
  const urls = [...input.images, ...Object.values(input.variations?.images ?? {}).flat()];
  if (urls.some((url) => !known.has(url) && !isOwnCloudinaryUrl(url))) throw badRequest("Images must be uploaded through the site.");
}

/** The photos a listing already has: its gallery plus every variation photo. */
export async function existingListingImages(productId: string): Promise<string[]> {
  const row = await queryOne<{ urls: string[] }>(
    `SELECT ARRAY(SELECT jsonb_array_elements_text(p.images)
                  UNION SELECT i.url FROM product_variation_option_images i
                          JOIN product_variation_options o ON o.id = i.option_id
                          JOIN product_variation_attributes a ON a.id = o.attribute_id AND a.product_id = p.id) AS urls
       FROM products p WHERE p.id = $1`,
    [productId],
  );
  return row?.urls ?? [];
}

/** The chosen category must exist, and the subcategory must be one of its own. */
export async function assertCategoryMatches(input: ProductInput) {
  if (input.categoryId && !(await queryOne("SELECT 1 FROM categories WHERE id = $1", [input.categoryId]))) {
    throw badRequest("That category doesn't exist any more. Please choose another one.");
  }
  if (!input.subcategoryId) return;
  const valid = await queryOne("SELECT 1 FROM subcategories WHERE id = $1 AND category_id = $2", [
    input.subcategoryId,
    input.categoryId ?? null,
  ]);
  if (!valid) throw badRequest("That subcategory doesn't belong to the selected category.");
}

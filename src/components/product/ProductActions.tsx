"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Heart, Minus, Plus, Check, Truck, RotateCcw, CalendarDays } from "lucide-react";
import clsx from "clsx";
import { Product, VariationCombination } from "@/types";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { useCart } from "@/context/CartContext";
import { useWishlist } from "@/context/WishlistContext";
import { formatCurrency } from "@/lib/utils";
import { estimateDelivery, formatEstimate, shippingCost } from "@/lib/shipping";

/** "Blue / Large" — the combination's option values in attribute order. */
export const combinationLabel = (c: VariationCombination) => Object.values(c.values).join(" / ");

export function ProductActions({
  product,
  combination,
  onSelectCombination,
  ownListing = false,
}: {
  product: Product;
  /** The variation currently selected on the page (null for listings without variations). */
  combination: VariationCombination | null;
  onSelectCombination: (id: string) => void;
  /** The signed-in seller's own listing: shown as buyers see it, but it can't be bought. */
  ownListing?: boolean;
}) {
  const { addToCart } = useCart();
  const { isWishlisted, toggleWishlist } = useWishlist();
  const router = useRouter();
  const [wantedQuantity, setQuantity] = useState(1);
  const [justAdded, setJustAdded] = useState(false);
  // The option picked in each dropdown so far; nothing is pre-selected. Once every dropdown has a choice, that variation is selected.
  const [choices, setChoices] = useState<Record<string, string>>({});

  const combinations = product.variations?.combinations ?? [];
  const attributes = (product.variations?.attributes ?? []).filter((a) => a.options.length > 0);
  const hasVariations = (product.variations?.combinations.length ?? 0) > 0;
  /** A listing with variations can't be bought until the buyer has chosen an option in every dropdown. */
  const needsSelection = hasVariations && !combination;
  const price = combination?.price ?? product.price;
  // A listing with variations is on sale per variation; otherwise the listing carries the original price itself.
  const originalPrice = combination ? combination.compareAtPrice : product.compareAtPrice;
  const onSale = Boolean(originalPrice && originalPrice > price);
  const availableQty = combination?.quantity ?? product.quantity;
  // A store on vacation keeps its listings reachable by link, but nothing can be bought until it is back.
  const onVacation = Boolean(product.storeOnVacation);
  const outOfStock = availableQty === 0 || onVacation;
  const selected: Record<string, string> = { ...(combination?.values ?? {}), ...choices };
  const wishlisted = isWishlisted(product.id);

  // The quantity always stays within what the chosen variation has in stock.
  const quantity = Math.min(Math.max(1, wantedQuantity), Math.max(1, availableQty));

  const shipping = shippingCost(product, quantity);
  const estimate = estimateDelivery(product.handlingTime, product.deliveryTime);
  const estimateText = estimate ? formatEstimate(estimate) : null;

  const handleAddToCart = () => {
    if (needsSelection) return;
    addToCart(product, quantity, combination ?? undefined);
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1500);
  };

  // "Buy it now" goes straight to checkout for this product only — nothing is added to the cart.
  const handleBuyNow = () => {
    if (needsSelection) return;
    const params = new URLSearchParams({ buy: product.slug, qty: String(quantity) });
    if (combination) params.set("variation", combination.id);
    router.push(`/checkout?${params.toString()}`);
  };

  return (
    <div className="space-y-5">
      <div>
        <p className="flex flex-wrap items-baseline gap-x-3 text-2xl font-bold text-slate-900">
          {needsSelection && <span className="text-base font-medium text-[var(--color-muted)]">From</span>}
          {formatCurrency(price)}
          {onSale && originalPrice && (
            <>
              <span className="text-base font-normal text-[var(--color-muted)] line-through">{formatCurrency(originalPrice)}</span>
              <span className="rounded bg-[var(--color-danger-light)] px-2 py-0.5 text-xs font-semibold text-[var(--color-danger)]">
                {Math.round((1 - price / originalPrice) * 100)}% off
              </span>
            </>
          )}
        </p>
        {onSale && product.saleEndsAt && (
          <p className="text-xs text-[var(--color-muted)]">Sale ends {new Date(product.saleEndsAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}</p>
        )}
        <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm">
          {onVacation ? (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">This seller is currently on vacation.</span>
          ) : needsSelection ? (
            <span className="text-[var(--color-muted)]">Select an option below</span>
          ) : outOfStock ? (
            <span className="rounded-full bg-[var(--color-danger-light)] px-2.5 py-0.5 text-xs font-semibold text-[var(--color-danger)]">
              Out of Stock
            </span>
          ) : (
            <span className="text-[var(--color-muted)]">{availableQty} available</span>
          )}
          <span className="text-[var(--color-muted)]">{product.soldCount} sold</span>
        </p>
      </div>

      {/* One dropdown per attribute (e.g. Color, Model); together they pick a single combination. */}
      {combinations.length > 0 && (
        <div className="space-y-3">
          {attributes.map((attr) => {
            // Combinations that match the other dropdowns' current choices.
            const others = combinations.filter((c) =>
              attributes.every((a) => a.name === attr.name || !selected[a.name] || c.values[a.name] === selected[a.name]),
            );
            return (
              <Select
                key={attr.name}
                label={attr.name}
                value={selected[attr.name] ?? ""}
                onChange={(e) => {
                  const target = { ...selected, [attr.name]: e.target.value };
                  setChoices(target);
                  // Every dropdown answered: that is the selected variation.
                  const exact = combinations.find((c) => attributes.every((a) => c.values[a.name] === target[a.name]));
                  if (exact) onSelectCombination(exact.id);
                }}
              >
                <option value="" disabled>
                  Select {attr.name}
                </option>
                {attr.options.map((option) => {
                  const inStock = others.some((c) => c.values[attr.name] === option && c.quantity > 0);
                  return (
                    <option key={option} value={option} disabled={!inStock && option !== selected[attr.name]}>
                      {option}
                      {inStock ? "" : " (Out of stock)"}
                    </option>
                  );
                })}
              </Select>
            );
          })}
          {combination && (
            <p className="text-xs text-[var(--color-muted)]">
              Selected: {combinationLabel(combination)}
              {combination.quantity === 0 ? " — out of stock" : ` — ${combination.quantity} available`}
            </p>
          )}
        </div>
      )}

      <div className="flex items-center gap-3">
        <span className="text-sm font-medium text-slate-700">Quantity</span>
        <div className="flex items-center rounded-lg border border-[var(--color-border)]">
          <button
            type="button"
            onClick={() => setQuantity(Math.max(1, quantity - 1))}
            disabled={outOfStock || needsSelection}
            className="flex h-9 w-9 items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            aria-label="Decrease quantity"
          >
            <Minus size={14} />
          </button>
          <span className="w-10 text-center text-sm font-medium">{quantity}</span>
          <button
            type="button"
            onClick={() => setQuantity(Math.min(availableQty || 1, quantity + 1))}
            disabled={outOfStock || needsSelection || quantity >= availableQty}
            className="flex h-9 w-9 items-center justify-center text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            aria-label="Increase quantity"
          >
            <Plus size={14} />
          </button>
        </div>
      </div>

      <ul className="space-y-3 rounded-lg bg-slate-50 p-4 text-sm">
        <li className="flex gap-2">
          <Truck size={16} className="mt-0.5 shrink-0 text-[var(--color-muted)]" />
          <div>
            {product.freeDelivery ? (
              <p className="font-semibold text-[var(--color-success)]">Free Shipping</p>
            ) : (
              <>
                <p className="font-medium text-slate-800">
                  Shipping: {formatCurrency(product.deliveryFee ?? 0)} for the first item
                  {!!product.extraDeliveryFee && <> + {formatCurrency(product.extraDeliveryFee)} for each additional item</>}
                </p>
                {quantity > 1 && (
                  <p className="text-[var(--color-muted)]">
                    Shipping for {quantity} items: <span className="font-medium text-slate-800">{formatCurrency(shipping)}</span>
                  </p>
                )}
              </>
            )}
          </div>
        </li>
        <li className="flex gap-2">
          <CalendarDays size={16} className="mt-0.5 shrink-0 text-[var(--color-muted)]" />
          <div>
            {estimateText ? (
              <>
                <p className="font-medium text-slate-800">{estimateText.by}</p>
                <p className="text-[var(--color-muted)]">{estimateText.within} if you order today</p>
              </>
            ) : (
              <>
                <p className="text-[var(--color-muted)]">Handling time: {product.handlingTime}</p>
                <p className="text-[var(--color-muted)]">Delivery time: {product.deliveryTime}</p>
              </>
            )}
          </div>
        </li>
        {product.returnsAccepted && (
          <li className="flex gap-2">
            <RotateCcw size={16} className="mt-0.5 shrink-0 text-[var(--color-muted)]" />
            <div>
              <p className="font-medium text-slate-800">Return policy</p>
              <p className="text-[var(--color-muted)]">Returns are accepted within 14 days after the estimated delivery date.</p>
            </div>
          </li>
        )}
      </ul>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="accent" size="lg" className="flex-1" onClick={handleBuyNow} disabled={ownListing || outOfStock || needsSelection}>
          Buy It Now
        </Button>
        <Button variant="outline" size="lg" className="flex-1" onClick={handleAddToCart} disabled={ownListing || outOfStock || needsSelection}>
          {justAdded ? (
            <>
              <Check size={16} /> Added
            </>
          ) : (
            "Add to Cart"
          )}
        </Button>
      </div>
      {ownListing && <p className="text-center text-sm text-[var(--color-muted)]">This is your own listing, so you can&apos;t buy it.</p>}
      <Button variant="ghost" fullWidth onClick={() => toggleWishlist(product.id)}>
        <Heart size={16} className={clsx(wishlisted && "fill-[var(--color-danger)] text-[var(--color-danger)]")} />
        {wishlisted ? "Added to Wishlist" : "Add to Wishlist"}
      </Button>
    </div>
  );
}

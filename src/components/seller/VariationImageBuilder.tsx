"use client";

import { useMemo, useState } from "react";
import { VariationAttribute, VariationCombination } from "@/types";
import { ImageDropzone } from "@/components/ui/ImageDropzone";
import { Select } from "@/components/ui/Select";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { generateId } from "@/lib/utils";
import { uploadImage } from "@/lib/upload";

const MAX_IMAGES_PER_OPTION = 5;

function cartesian(attributes: VariationAttribute[]): Record<string, string>[] {
  return attributes.reduce<Record<string, string>[]>(
    (acc, attr) =>
      acc.flatMap((combo) => attr.options.map((option) => ({ ...combo, [attr.name]: option }))),
    [{}],
  );
}

const sameValues = (a: Record<string, string>, b: Record<string, string>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => a[k] === b[k]);
};

export function VariationImageBuilder({
  attributes,
  basePrice,
  initialImages,
  initialCombinations,
  onBack,
  onSave,
}: {
  attributes: VariationAttribute[];
  basePrice: number;
  /** Previously saved photos (option → hosted URL) and price/quantity rows, so going back and forth never loses them. */
  initialImages: Record<string, string[]>;
  initialCombinations: VariationCombination[];
  /** Going back keeps what has been entered so far. */
  onBack: (images: Record<string, string[]>, combinations: VariationCombination[]) => void;
  onSave: (images: Record<string, string[]>, combinations: VariationCombination[]) => void;
}) {
  const [selectedAttrIndex, setSelectedAttrIndex] = useState(0);
  const [images, setImages] = useState<Record<string, string[]>>(initialImages);
  const [uploading, setUploading] = useState<Record<string, boolean>>({});
  const [error, setError] = useState("");

  const combos = useMemo(() => cartesian(attributes), [attributes]);
  // Keep the id, price and quantity of every combination that still exists; new combinations start at the base price.
  const [combinations, setCombinations] = useState<VariationCombination[]>(() =>
    combos.map(
      (values) =>
        initialCombinations.find((c) => sameValues(c.values, values)) ?? {
          id: generateId("var"),
          values,
          quantity: 0,
          price: basePrice,
        },
    ),
  );

  const updateCombination = (id: string, field: "quantity" | "price", value: number) => {
    setCombinations((prev) => prev.map((c) => (c.id === id ? { ...c, [field]: value } : c)));
  };

  /** Sets (or clears, when the box is emptied) the variation's original price for a sale. */
  const updateOriginalPrice = (id: string, raw: string) => {
    const value = Number(raw);
    setCombinations((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const { compareAtPrice: _removed, ...rest } = c;
        void _removed;
        return raw !== "" && value > 0 ? { ...rest, compareAtPrice: value } : rest;
      }),
    );
  };

  const addOptionImages = async (option: string, files: File[]) => {
    setError("");
    const room = MAX_IMAGES_PER_OPTION - (images[option]?.length ?? 0);
    if (room <= 0) return;
    setUploading((prev) => ({ ...prev, [option]: true }));
    try {
      const urls: string[] = [];
      for (const file of files.slice(0, room)) urls.push(await uploadImage(file, "product"));
      setImages((prev) => ({ ...prev, [option]: [...(prev[option] ?? []), ...urls] }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The image couldn't be uploaded. Please try again.");
    } finally {
      setUploading((prev) => ({ ...prev, [option]: false }));
    }
  };

  const removeOptionImage = (option: string, index: number) => {
    setImages((prev) => {
      const next = { ...prev, [option]: (prev[option] ?? []).filter((_, i) => i !== index) };
      if (next[option].length === 0) delete next[option];
      return next;
    });
  };

  const activeAttribute = attributes[selectedAttrIndex];
  const variationColumns = attributes.map((a) => a.name);
  const busy = Object.values(uploading).some(Boolean);

  return (
    <div className="card p-6">
      <h2 className="text-xl font-semibold text-slate-900">Variation images</h2>

      {attributes.length > 1 && (
        <div className="mt-4 max-w-xs">
          <Select
            label="Use attributes"
            value={selectedAttrIndex}
            onChange={(e) => setSelectedAttrIndex(Number(e.target.value))}
          >
            {attributes.map((attr, i) => (
              <option key={attr.name} value={i}>
                {attr.name}
              </option>
            ))}
          </Select>
        </div>
      )}

      <div className="mt-4 space-y-5">
        {activeAttribute?.options.map((option) => {
          const urls = images[option] ?? [];
          return (
            <div key={option}>
              <p className="mb-1.5 text-sm font-medium text-slate-700">
                {option} <span className="font-normal text-[var(--color-muted)]">({urls.length}/{MAX_IMAGES_PER_OPTION})</span>
              </p>
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-5 lg:grid-cols-6">
                {urls.map((url, i) => (
                  <ImageDropzone key={url} preview={url} onFileSelect={() => removeOptionImage(option, i)} className="border-solid border-[var(--color-primary)]" />
                ))}
                {urls.length < MAX_IMAGES_PER_OPTION && (
                  <ImageDropzone
                    label="Add images"
                    preview={null}
                    multiple
                    busy={uploading[option]}
                    onFileSelect={(file) => file && void addOptionImages(option, [file])}
                    onFilesSelect={(files) => void addOptionImages(option, files)}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
      {error && <p className="mt-3 text-sm text-[var(--color-danger)]">{error}</p>}

      <h3 className="mt-8 mb-3 text-base font-semibold text-slate-900">Variation combination</h3>
      <div className="overflow-x-auto rounded-lg border border-[var(--color-border)]">
        <table className="w-full min-w-[36rem] text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-[var(--color-muted)]">
            <tr>
              {variationColumns.map((col, i) => (
                <th key={col} className="px-4 py-2">
                  Variation {i + 1} <span className="normal-case text-[var(--color-muted)]">({col})</span>
                </th>
              ))}
              <th className="px-4 py-2">Quantity</th>
              <th className="px-4 py-2">Price</th>
              <th className="px-4 py-2">Original price <span className="normal-case">(optional)</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--color-border)]">
            {combinations.map((combo) => (
              <tr key={combo.id}>
                {attributes.map((attr) => (
                  <td key={attr.name} className="px-4 py-2 text-slate-700">
                    {combo.values[attr.name]}
                  </td>
                ))}
                <td className="px-4 py-2">
                  <Input
                    type="number"
                    min={0}
                    step={1}
                    value={combo.quantity}
                    onChange={(e) => updateCombination(combo.id, "quantity", Math.max(0, Math.floor(Number(e.target.value)) || 0))}
                    className="w-24"
                  />
                </td>
                <td className="px-4 py-2">
                  <Input
                    type="number"
                    min={0.01}
                    step="any"
                    value={combo.price}
                    onChange={(e) => updateCombination(combo.id, "price", Math.max(0, Number(e.target.value) || 0))}
                    className="w-28"
                  />
                </td>
                <td className="px-4 py-2">
                  <Input
                    type="number"
                    min={0}
                    step="any"
                    placeholder="No sale"
                    value={combo.compareAtPrice ?? ""}
                    onChange={(e) => updateOriginalPrice(combo.id, e.target.value)}
                    className="w-28"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-[var(--color-muted)]">
        To run a sale on a variation, put the price before your discount in &quot;Original price&quot;. It is shown crossed out next to that variation&apos;s price. Set the sale end date on the listing form.
      </p>

      <div className="mt-8 flex justify-end gap-3">
        <Button type="button" variant="outline" disabled={busy} onClick={() => onBack(images, combinations)}>
          Back
        </Button>
        <Button type="button" disabled={busy} onClick={() => onSave(images, combinations)}>
          {busy ? "Uploading…" : "Save and Continue"}
        </Button>
      </div>
    </div>
  );
}

"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { getErrorMessage, useUpdateStoreCityMutation } from "@/Redux/api";

/** The owner's city (part of the address buyers send returns to), with a reminder while a store registered earlier has none. */
export function StoreCity({ city }: { city: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(city);
  const [error, setError] = useState("");
  const [save, { isLoading }] = useUpdateStoreCityMutation();

  if (city && !editing) {
    return (
      <p className="text-sm text-[var(--color-muted)]">
        City: {city}{" "}
        <button
          type="button"
          onClick={() => {
            setDraft(city);
            setEditing(true);
          }}
          className="link-blue font-medium"
        >
          Edit city
        </button>
      </p>
    );
  }

  return (
    <form
      className="mt-2 max-w-sm space-y-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        try {
          await save(draft).unwrap();
          setEditing(false);
        } catch (err) {
          setError(getErrorMessage(err));
        }
      }}
    >
      {!city && <p className="text-sm font-medium text-amber-700">Please add your city. Buyers need it to send a returned package back to you.</p>}
      <Input label="City" name="city" required maxLength={100} value={draft} onChange={(e) => setDraft(e.target.value)} />
      {error && <p className="text-sm text-[var(--color-danger)]">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={isLoading}>
          {isLoading ? "Saving…" : "Save city"}
        </Button>
        {city && (
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

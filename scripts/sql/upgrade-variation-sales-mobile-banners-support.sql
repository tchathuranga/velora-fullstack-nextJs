-- Upgrade for an EXISTING database (db/schema.sql already contains this for fresh ones). Safe to run more than once.
-- Take a pg_dump backup first. Adds: per-variation sale prices, mobile banner image, new notification kinds, admin support threads, protected 'Other' category.
BEGIN;
-- ── 5. sale pricing per variation ────────────────────────────────────────────────────────────────────────────────────
-- A variant can carry its own original price (compare_at_price). The sale end date stays on the listing (products.sale_ends_at).
-- The listing's headline compare_at_price follows the variant that sets the headline price, so cards and the "sale" tag work.
ALTER TABLE product_variants ADD COLUMN IF NOT EXISTS compare_at_price numeric(12,2) CHECK (compare_at_price IS NULL OR compare_at_price > 0);

CREATE OR REPLACE FUNCTION sync_product_from_variants() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE pid uuid := COALESCE(NEW.product_id, OLD.product_id);
BEGIN
  UPDATE products p SET quantity = v.total, price = v.cheapest, compare_at_price = v.cheapest_compare
    FROM (SELECT sum(quantity)::integer AS total, min(price) AS cheapest,
                 (SELECT x.compare_at_price FROM product_variants x
                   WHERE x.product_id = pid AND x.price = (SELECT min(price) FROM product_variants WHERE product_id = pid)
                   ORDER BY (x.compare_at_price IS NULL), x.position LIMIT 1) AS cheapest_compare
            FROM product_variants WHERE product_id = pid HAVING count(*) > 0) v
   WHERE p.id = pid AND (p.quantity IS DISTINCT FROM v.total OR p.price IS DISTINCT FROM v.cheapest
                         OR p.compare_at_price IS DISTINCT FROM v.cheapest_compare);
  RETURN NULL;
END
$fn$;

CREATE OR REPLACE FUNCTION product_variations_json(pid uuid) RETURNS jsonb LANGUAGE sql STABLE AS $fn$
  SELECT CASE WHEN NOT EXISTS (SELECT 1 FROM product_variants WHERE product_id = pid) THEN NULL ELSE jsonb_build_object(
    'attributes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('name', a.name, 'options', COALESCE((
               SELECT jsonb_agg(o.value ORDER BY o.position, o.value) FROM product_variation_options o WHERE o.attribute_id = a.id
             ), '[]'::jsonb)) ORDER BY a.position, a.name)
        FROM product_variation_attributes a WHERE a.product_id = pid
    ), '[]'::jsonb),
    'images', COALESCE((
      SELECT jsonb_object_agg(t.value, t.urls) FROM (
        SELECT o.value, jsonb_agg(i.url ORDER BY i.position) AS urls
          FROM product_variation_options o
          JOIN product_variation_attributes a ON a.id = o.attribute_id AND a.product_id = pid
          JOIN product_variation_option_images i ON i.option_id = o.id
         GROUP BY o.value) t
    ), '{}'::jsonb),
    'combinations', (
      SELECT jsonb_agg(jsonb_build_object(
               'id', v.id, 'price', v.price, 'quantity', v.quantity,
               'values', COALESCE((
                  SELECT jsonb_object_agg(a.name, o.value)
                    FROM product_variant_options vo
                    JOIN product_variation_attributes a ON a.id = vo.attribute_id
                    JOIN product_variation_options o ON o.id = vo.option_id
                   WHERE vo.product_id = v.product_id AND vo.variant_id = v.id
               ), '{}'::jsonb))
             || CASE WHEN v.compare_at_price IS NOT NULL AND v.compare_at_price > v.price
                          AND (SELECT p.sale_ends_at IS NULL OR p.sale_ends_at > now() FROM products p WHERE p.id = pid)
                     THEN jsonb_build_object('compareAtPrice', v.compare_at_price) ELSE '{}'::jsonb END
             ORDER BY v.position, v.id)
        FROM product_variants v WHERE v.product_id = pid
    )
  ) END
$fn$;

CREATE OR REPLACE FUNCTION replace_product_variations(pid uuid, v jsonb) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  attr jsonb; combo jsonb; kv record;
  a_pos integer := 0; o_pos integer; v_pos integer := 0;
  attr_id uuid; opt_id uuid;
  attr_names text[] := '{}';
  keep_ids text[];
BEGIN
  IF v IS NULL OR jsonb_typeof(v) <> 'object' OR COALESCE(jsonb_array_length(v->'combinations'), 0) = 0 THEN
    DELETE FROM product_variants WHERE product_id = pid;
    DELETE FROM product_variation_attributes WHERE product_id = pid;
    RETURN;
  END IF;

  SELECT array_agg(c->>'id') INTO keep_ids FROM jsonb_array_elements(v->'combinations') c;
  DELETE FROM product_variants WHERE product_id = pid AND id <> ALL (keep_ids);

  FOR attr IN SELECT * FROM jsonb_array_elements(COALESCE(v->'attributes', '[]'::jsonb)) LOOP
    INSERT INTO product_variation_attributes (product_id, name, position) VALUES (pid, attr->>'name', a_pos)
      ON CONFLICT (product_id, name) DO UPDATE SET position = EXCLUDED.position
      RETURNING id INTO attr_id;
    attr_names := attr_names || (attr->>'name');
    o_pos := 0;
    FOR kv IN SELECT jsonb_array_elements_text(COALESCE(attr->'options', '[]'::jsonb)) AS value LOOP
      INSERT INTO product_variation_options (attribute_id, value, position) VALUES (attr_id, kv.value, o_pos)
        ON CONFLICT (attribute_id, value) DO UPDATE SET position = EXCLUDED.position;
      o_pos := o_pos + 1;
    END LOOP;
    DELETE FROM product_variation_options
     WHERE attribute_id = attr_id
       AND value <> ALL (ARRAY(SELECT jsonb_array_elements_text(COALESCE(attr->'options', '[]'::jsonb))));
    a_pos := a_pos + 1;
  END LOOP;
  DELETE FROM product_variation_attributes WHERE product_id = pid AND name <> ALL (attr_names);

  FOR combo IN SELECT * FROM jsonb_array_elements(v->'combinations') LOOP
    INSERT INTO product_variants (product_id, id, price, compare_at_price, quantity, position)
      VALUES (pid, combo->>'id', (combo->>'price')::numeric, NULLIF(combo->>'compareAtPrice', '')::numeric, (combo->>'quantity')::integer, v_pos)
      ON CONFLICT (product_id, id) DO UPDATE SET price = EXCLUDED.price, compare_at_price = EXCLUDED.compare_at_price,
        quantity = EXCLUDED.quantity, position = EXCLUDED.position;
    DELETE FROM product_variant_options WHERE product_id = pid AND variant_id = combo->>'id';
    FOR kv IN SELECT key, value FROM jsonb_each_text(COALESCE(combo->'values', '{}'::jsonb)) LOOP
      SELECT id INTO attr_id FROM product_variation_attributes WHERE product_id = pid AND name = kv.key;
      IF attr_id IS NULL THEN
        INSERT INTO product_variation_attributes (product_id, name, position)
          VALUES (pid, kv.key, COALESCE((SELECT max(position) + 1 FROM product_variation_attributes WHERE product_id = pid), 0))
          RETURNING id INTO attr_id;
      END IF;
      SELECT id INTO opt_id FROM product_variation_options WHERE attribute_id = attr_id AND value = kv.value;
      IF opt_id IS NULL THEN
        INSERT INTO product_variation_options (attribute_id, value, position)
          VALUES (attr_id, kv.value, COALESCE((SELECT max(position) + 1 FROM product_variation_options WHERE attribute_id = attr_id), 0))
          RETURNING id INTO opt_id;
      END IF;
      INSERT INTO product_variant_options (product_id, variant_id, attribute_id, option_id) VALUES (pid, combo->>'id', attr_id, opt_id);
    END LOOP;
    v_pos := v_pos + 1;
  END LOOP;

  DELETE FROM product_variation_option_images
   WHERE option_id IN (SELECT o.id FROM product_variation_options o
                         JOIN product_variation_attributes a ON a.id = o.attribute_id AND a.product_id = pid);
  FOR kv IN SELECT key, value FROM jsonb_each(COALESCE(v->'images', '{}'::jsonb)) LOOP
    INSERT INTO product_variation_option_images (option_id, url, position)
    SELECT o.id, u.url, u.ord - 1
      FROM product_variation_options o
      JOIN product_variation_attributes a ON a.id = o.attribute_id AND a.product_id = pid
      CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(kv.value) = 'array' THEN kv.value ELSE jsonb_build_array(kv.value) END
      ) WITH ORDINALITY AS u(url, ord)
     WHERE o.value = kv.key;
  END LOOP;
END
$fn$;


-- ── 6. separate mobile banner image (phones use it when set, otherwise the main image) ─────────────────────────────────
ALTER TABLE banners ADD COLUMN IF NOT EXISTS mobile_image_url text;


-- ── 7. notification kinds for sellers' return / refund / cancellation requests ───────────────────────────────────────
ALTER TABLE notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('message', 'order', 'return', 'refund', 'cancellation'));

-- ── 8. support conversations: a buyer talking to the won.lk admin team (no store) ───────────────────────────────────
-- A conversation with store_id NULL is the buyer's single support thread; admins reply in it. Bank-transfer buyers send
-- their payment details here, with the order attached to the message.
ALTER TABLE conversations ALTER COLUMN store_id DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS conversations_support_buyer_key ON conversations (buyer_id) WHERE store_id IS NULL;
ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_sender_check;
ALTER TABLE messages ADD CONSTRAINT messages_sender_check CHECK (sender IN ('buyer', 'seller', 'admin'));


-- ── 9. a permanent "Other" category, and an "Other" subcategory in every category (cannot be renamed or removed) ───────
ALTER TABLE categories    ADD COLUMN IF NOT EXISTS is_protected boolean NOT NULL DEFAULT false;
ALTER TABLE subcategories ADD COLUMN IF NOT EXISTS is_protected boolean NOT NULL DEFAULT false;

-- Backfill: the "Other" category (always listed last), then "Other" under every category.
INSERT INTO categories (name, slug, position, is_protected) VALUES ('Other', 'other', 1000000, true)
  ON CONFLICT (slug) DO UPDATE SET name = 'Other', position = 1000000, is_protected = true;
INSERT INTO subcategories (category_id, name, slug, position, is_protected)
  SELECT c.id, 'Other', 'other', 1000000, true FROM categories c
  ON CONFLICT (category_id, slug) DO UPDATE SET name = 'Other', position = 1000000, is_protected = true;

-- The database itself refuses to rename or delete them (the API also answers with a friendly message).
CREATE OR REPLACE FUNCTION categories_protect() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.is_protected THEN
    IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'The "Other" category cannot be removed.'; END IF;
    IF NEW.name IS DISTINCT FROM OLD.name OR NEW.slug IS DISTINCT FROM OLD.slug OR NEW.is_protected IS DISTINCT FROM OLD.is_protected THEN
      RAISE EXCEPTION 'The "Other" category cannot be renamed.';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$fn$;
DROP TRIGGER IF EXISTS categories_protect ON categories;
CREATE TRIGGER categories_protect BEFORE UPDATE OR DELETE ON categories FOR EACH ROW EXECUTE FUNCTION categories_protect();

CREATE OR REPLACE FUNCTION subcategories_protect() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF OLD.is_protected THEN
    IF TG_OP = 'DELETE' THEN
      -- Deleting a whole (non-protected) category removes its subcategories with it; deleting "Other" on its own is refused.
      IF EXISTS (SELECT 1 FROM categories WHERE id = OLD.category_id) THEN RAISE EXCEPTION 'The "Other" subcategory cannot be removed.'; END IF;
    ELSIF NEW.name IS DISTINCT FROM OLD.name OR NEW.slug IS DISTINCT FROM OLD.slug OR NEW.is_protected IS DISTINCT FROM OLD.is_protected
          OR NEW.category_id IS DISTINCT FROM OLD.category_id THEN
      RAISE EXCEPTION 'The "Other" subcategory cannot be renamed.';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$fn$;
DROP TRIGGER IF EXISTS subcategories_protect ON subcategories;
CREATE TRIGGER subcategories_protect BEFORE UPDATE OR DELETE ON subcategories FOR EACH ROW EXECUTE FUNCTION subcategories_protect();

-- Every new category gets its "Other" subcategory automatically.
CREATE OR REPLACE FUNCTION categories_add_other_sub() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  INSERT INTO subcategories (category_id, name, slug, position, is_protected) VALUES (NEW.id, 'Other', 'other', 1000000, true)
    ON CONFLICT (category_id, slug) DO UPDATE SET name = 'Other', position = 1000000, is_protected = true;
  RETURN NULL;
END
$fn$;
DROP TRIGGER IF EXISTS categories_add_other_sub ON categories;
CREATE TRIGGER categories_add_other_sub AFTER INSERT ON categories FOR EACH ROW EXECUTE FUNCTION categories_add_other_sub();

COMMIT;

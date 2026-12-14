-- Adds the permanent 'Other' category / subcategories. Safe to run more than once. Back up first.
BEGIN;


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

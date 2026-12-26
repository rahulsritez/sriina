-- Migration: Seed product_formats from existing book_binding data
-- This migrates any product that has a book_binding value but no product_formats entry

-- Step 1: Ensure all book_binding values exist in format_types
INSERT IGNORE INTO format_types (name, status, created_at)
SELECT DISTINCT p.book_binding, 1, NOW()
FROM products p
WHERE p.book_binding IS NOT NULL
  AND p.book_binding != ''
  AND p.book_binding NOT IN (SELECT name FROM format_types);

-- Step 2: Insert into product_formats for products that have book_binding but no format entry
INSERT INTO product_formats (product_id, format_type_id, price, discount, quantity, is_deleted, created_at, updated_at)
SELECT p.id, ft.id, p.price, p.discount, p.quantity, 0, NOW(), NOW()
FROM products p
JOIN format_types ft ON ft.name = p.book_binding
LEFT JOIN product_formats pf ON pf.product_id = p.id AND pf.is_deleted = 0
WHERE p.status = 1
  AND p.is_deleted = 0
  AND p.book_binding IS NOT NULL
  AND p.book_binding != ''
  AND pf.id IS NULL;

-- Step 3: Sync book_binding column for products that have formats but outdated/empty book_binding
UPDATE products p
JOIN (
  SELECT pf.product_id, ft.name
  FROM product_formats pf
  JOIN format_types ft ON ft.id = pf.format_type_id
  WHERE pf.is_deleted = 0
  GROUP BY pf.product_id
) first_fmt ON first_fmt.product_id = p.id
SET p.book_binding = first_fmt.name
WHERE (p.book_binding IS NULL OR p.book_binding = '');

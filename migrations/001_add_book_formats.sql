-- Migration: Add Book Format Types with Per-Format Pricing
-- Date: 2026-12-22
-- Description: Creates format_types master table, product_formats table, and alters cart_product

-- 1. Master table for format types (extensible for future formats like eBook, Spiral Bound)
CREATE TABLE IF NOT EXISTS `format_types` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `name` VARCHAR(50) NOT NULL,
  `status` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Seed default format types (only the missing ones, so this file can be run again)
INSERT INTO `format_types` (`name`, `status`)
SELECT d.name, 1
FROM (SELECT 'Paperback' AS name UNION ALL SELECT 'Hardcover' UNION ALL SELECT 'BoardBook') d
WHERE NOT EXISTS (SELECT 1 FROM `format_types` ft WHERE ft.name = d.name);

-- 2. Product formats table (per-format pricing and stock)
CREATE TABLE IF NOT EXISTS `product_formats` (
  `id` INT AUTO_INCREMENT PRIMARY KEY,
  `product_id` INT NOT NULL,
  `format_type_id` INT NOT NULL,
  `price` DECIMAL(10,2) NOT NULL DEFAULT 0.00,
  `discount` DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  `quantity` INT NOT NULL DEFAULT 0,
  `is_deleted` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` DATETIME DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY `unique_product_format` (`product_id`, `format_type_id`),
  KEY `idx_product_id` (`product_id`),
  KEY `idx_format_type_id` (`format_type_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 3. Add format_type_id column to cart_product table (skipped when it is already there)
SET @add_cart_format = IF(
  (SELECT COUNT(*) FROM information_schema.COLUMNS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'cart_product' AND COLUMN_NAME = 'format_type_id') = 0,
  'ALTER TABLE `cart_product` ADD COLUMN `format_type_id` INT DEFAULT NULL',
  'DO 0'
);
PREPARE add_cart_format FROM @add_cart_format;
EXECUTE add_cart_format;
DEALLOCATE PREPARE add_cart_format;

-- 4. Use one wording per format in products.book_binding
--    (ignores upper/lower case, spaces and hyphens)
--      Paperback, paper back, Soft cover, Softcover   => Paperback
--      Hardcover, hard Cover, Hardback, Hard Back     => Hardcover
--      Board book, BOARDBOOK, Broad book (typo)       => BoardBook
--      the text "undefined"                           => NULL (binding unknown)
--    Any other binding (e.g. Spiral Bound) is not changed.
--    Keep this list in sync with helpers/bookFormats.js
--    This overwrites the old wording: back up `products` first.
UPDATE `products`
SET `book_binding` = CASE LOWER(REPLACE(REPLACE(`book_binding`, ' ', ''), '-', ''))
  WHEN 'paperback' THEN 'Paperback'
  WHEN 'softcover' THEN 'Paperback'
  WHEN 'hardcover' THEN 'Hardcover'
  WHEN 'hardback'  THEN 'Hardcover'
  WHEN 'boardbook' THEN 'BoardBook'
  WHEN 'broadbook' THEN 'BoardBook'
  WHEN 'undefined' THEN NULL
  ELSE `book_binding`
END
WHERE `product_type_id` = 1 AND `book_binding` IS NOT NULL;

-- 5. Create product_formats rows from the cleaned products.book_binding
--    Books with a NULL, empty or any other binding get NO format row on purpose: the site
--    then uses price / discount / quantity from `products`. We do not guess a binding.
--    Books that already have a format are skipped, so after filling in missing bindings
--    steps 4 and 5 can be run again to add only the new ones.
INSERT INTO `product_formats` (`product_id`, `format_type_id`, `price`, `discount`, `quantity`, `created_at`, `updated_at`)
SELECT p.id, ft.id, COALESCE(p.price, 0), COALESCE(p.discount, 0), COALESCE(p.quantity, 0), NOW(), NOW()
FROM `products` p
JOIN (
  SELECT MIN(id) AS id, name FROM `format_types`
  WHERE name IN ('Paperback', 'Hardcover', 'BoardBook')
  GROUP BY name
) ft ON ft.name = CONVERT(p.book_binding USING utf8mb4) COLLATE utf8mb4_general_ci
WHERE p.product_type_id = 1 AND p.is_deleted = 0
  AND NOT EXISTS (SELECT 1 FROM `product_formats` pf WHERE pf.product_id = p.id);

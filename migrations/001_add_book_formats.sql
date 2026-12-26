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

-- Seed default format types
INSERT INTO `format_types` (`name`, `status`) VALUES
  ('Paperback', 1),
  ('Hardcover', 1);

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

-- 3. Add format_type column to cart_product table
ALTER TABLE `cart_product` ADD COLUMN `format_type_id` INT DEFAULT NULL;

-- 4. Migrate existing product data into product_formats
-- Books with book_binding = 'Hardcover' get format_type_id = 2, everything else gets 1 (Paperback)
INSERT INTO `product_formats` (`product_id`, `format_type_id`, `price`, `discount`, `quantity`, `created_at`, `updated_at`)
SELECT
  p.id,
  CASE WHEN p.book_binding = 'Hardcover' THEN 2 ELSE 1 END,
  p.price,
  p.discount,
  p.quantity,
  NOW(),
  NOW()
FROM `products` p
WHERE p.product_type_id = 1 AND p.is_deleted = 0
ON DUPLICATE KEY UPDATE
  `price` = VALUES(`price`),
  `discount` = VALUES(`discount`),
  `quantity` = VALUES(`quantity`);

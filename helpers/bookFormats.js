// Book binding -> format (format_types / product_formats) helpers.
// Keep the spelling variants in sync with migrations/001_add_book_formats.sql

const BINDING_VARIANTS = {
  paperback: "Paperback",
  softcover: "Paperback",
  hardcover: "Hardcover",
  hardback: "Hardcover",
  boardbook: "BoardBook",
  broadbook: "BoardBook", // typo found in the live data
  undefined: null, // the text "undefined" means the binding is unknown
};

// "hard Back" -> "Hardcover"; another binding is returned trimmed; empty or "undefined" -> null
function canonicalBinding(value) {
  const text = String(value == null ? "" : value).trim();
  if (!text) return null;
  const key = text.toLowerCase().replace(/[ -]/g, "");
  return Object.hasOwn(BINDING_VARIANTS, key) ? BINDING_VARIANTS[key] : text;
}

// Called after an Excel sheet changed rows in `products`, so product_formats follows.
// rows: [{ isbn13, price, quantity, discount?, book_binding? }]
//   no format yet     -> add one when the binding is a known format, otherwise leave it without
//   one format        -> update it; a different known binding in the sheet replaces it
//   several formats   -> update only the format named in the sheet's binding column
// Returns how many books had several formats and no usable binding (their formats are not changed).
async function syncFormatsAfterUpdate(conn, rows) {
  const rowByIsbn = new Map(rows.map((row) => [String(row.isbn13), row]));
  const [products] = await conn.query(
    "SELECT id, isbn13, discount, book_binding FROM products WHERE isbn13 IN (?) AND product_type_id = 1 AND is_deleted = 0",
    [[...rowByIsbn.keys()]]
  );
  if (!products.length) return 0;

  const productIds = products.map((product) => product.id);
  const [formats] = await conn.query(
    "SELECT product_id, format_type_id, discount FROM product_formats WHERE product_id IN (?) AND is_deleted = 0",
    [productIds]
  );
  const [types] = await conn.query("SELECT id, name FROM format_types ORDER BY id DESC");
  // lowest id wins if a name exists twice
  const typeIdByName = new Map(types.map((type) => [type.name.toLowerCase(), type.id]));

  const formatsByProduct = new Map();
  for (const format of formats) {
    if (!formatsByProduct.has(format.product_id)) formatsByProduct.set(format.product_id, []);
    formatsByProduct.get(format.product_id).push(format);
  }

  const upserts = [];
  const replaced = [];
  let unclear = 0;

  for (const product of products) {
    const row = rowByIsbn.get(String(product.isbn13).trim());
    if (!row) continue;
    const current = formatsByProduct.get(product.id) || [];
    const sheetBinding = canonicalBinding(row.book_binding);
    const sheetTypeId = sheetBinding ? typeIdByName.get(sheetBinding.toLowerCase()) : undefined;
    let target;

    if (current.length === 0) {
      const binding = canonicalBinding(product.book_binding);
      target = binding ? typeIdByName.get(binding.toLowerCase()) : undefined;
      if (!target) continue; // binding unknown: the site uses the products values
    } else if (current.length === 1) {
      target = sheetTypeId || current[0].format_type_id;
      if (target !== current[0].format_type_id) replaced.push([product.id, current[0].format_type_id]);
    } else {
      target = sheetTypeId;
      if (!current.some((format) => format.format_type_id === target)) {
        unclear++;
        continue;
      }
    }

    const existing = current.find((format) => format.format_type_id === target) || current[0];
    const discount = row.discount != null ? row.discount : existing ? existing.discount : product.discount;
    upserts.push([product.id, target, row.price || 0, discount || 0, row.quantity || 0, 0, new Date(), new Date()]);
  }

  if (replaced.length) {
    await conn.query(
      "UPDATE product_formats SET is_deleted = 1, updated_at = NOW() WHERE (product_id, format_type_id) IN (?)",
      [replaced]
    );
  }
  if (upserts.length) {
    await conn.query(
      "INSERT INTO product_formats (product_id, format_type_id, price, discount, quantity, is_deleted, created_at, updated_at) VALUES ? " +
        "ON DUPLICATE KEY UPDATE price = VALUES(price), discount = VALUES(discount), quantity = VALUES(quantity), is_deleted = 0, updated_at = VALUES(updated_at)",
      [upserts]
    );
  }
  // products.quantity is the total stock of all formats, same as when saving in admin
  await conn.query(
    "UPDATE products p JOIN (SELECT product_id, SUM(quantity) AS total FROM product_formats WHERE product_id IN (?) AND is_deleted = 0 GROUP BY product_id) f ON f.product_id = p.id SET p.quantity = f.total",
    [productIds]
  );
  return unclear;
}

function isImportFormat(name) {
  return Object.values(BINDING_VARIANTS).some((known) => known && known.toLowerCase() === name.toLowerCase());
}

module.exports = { canonicalBinding, syncFormatsAfterUpdate, isImportFormat };

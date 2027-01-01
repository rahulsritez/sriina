// Admin CRUD for product formats (format_types: Paperback, Hardcover, ...).
const { canonicalBinding, isImportFormat } = require("../helpers/bookFormats");

const PAGE = "/product-formats";
const MAX_NAME_LENGTH = 50; // format_types.name is VARCHAR(50)

// books (not removed from the format) and cart / order lines that use a format
const BOOKS_SQL = "SELECT 1 FROM product_formats pf WHERE pf.format_type_id = ft.id AND pf.is_deleted = 0";
const CARTS_SQL = "SELECT 1 FROM cart_product cp WHERE cp.format_type_id = ft.id";

exports.adminOnly = function (req, res, next) {
  if (!req.session.userId) return res.redirect("/admin");
  if (req.session.type != 1) return res.redirect("/");
  next();
};

function done(req, res, type, text) {
  req.flash(type, text);
  res.redirect(PAGE);
}

function fail(req, res, error) {
  console.error("Product format error:", error);
  done(req, res, "errors", "Something went wrong. Please try again.");
}

// Same wording as the Excel import, so "hard cover" and "Hardcover" are not two formats.
function readForm(body) {
  const name = typeof body.name === "string" ? canonicalBinding(body.name) : null;
  const status = body.status === "0" ? 0 : 1;
  if (!name) return { error: "Please enter a valid format name." };
  if (name.length > MAX_NAME_LENGTH) return { error: `Format name can have at most ${MAX_NAME_LENGTH} characters.` };
  return { name, status };
}

exports.list = async function (req, res) {
  try {
    const [formats] = await db.promise().query(
      `SELECT ft.id, ft.name, ft.status, ft.created_at,
        (SELECT COUNT(*) FROM product_formats pf WHERE pf.format_type_id = ft.id AND pf.is_deleted = 0) AS book_count
       FROM format_types ft ORDER BY ft.id`
    );
    res.render("admin/productformats", {
      title: "Product Formats",
      formats,
      maxNameLength: MAX_NAME_LENGTH,
      csrfToken: req.csrfToken(),
      message: req.flash("message"),
      errors: req.flash("errors"),
    });
  } catch (error) {
    console.error("Product format list error:", error);
    res.status(500).send("Product formats could not be loaded.");
  }
};

exports.add = async function (req, res) {
  const { name, status, error } = readForm(req.body);
  if (error) return done(req, res, "errors", error);
  try {
    const [result] = await db.promise().query(
      `INSERT INTO format_types (name, status, created_at)
       SELECT ?, ?, NOW() FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM format_types WHERE name = ?)`,
      [name, status, name]
    );
    if (!result.affectedRows) return done(req, res, "errors", `Format "${name}" already exists.`);
    done(req, res, "message", "Product format has been successfully added.");
  } catch (err) {
    fail(req, res, err);
  }
};

exports.update = async function (req, res) {
  const { name, status, error } = readForm(req.body);
  if (error) return done(req, res, "errors", error);

  let conn;
  try {
    conn = await db.promise().getConnection();
    await conn.beginTransaction();
    const problem = await updateFormat(conn, String(req.body.id), name, status);
    if (problem) {
      await conn.rollback();
      return done(req, res, "errors", problem);
    }
    await conn.commit();
    done(req, res, "message", "Product format has been successfully updated.");
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    fail(req, res, err);
  } finally {
    if (conn) conn.release();
  }
};

// Returns the reason when the change is not allowed.
async function updateFormat(conn, id, name, status) {
  const [[format]] = await conn.query(
    `SELECT ft.id, ft.name, ft.status, EXISTS (${BOOKS_SQL}) AS has_books FROM format_types ft WHERE ft.id = ? FOR UPDATE`,
    [id]
  );
  if (!format) return "Product format not found.";

  const [same] = await conn.query("SELECT id FROM format_types WHERE name = ? AND id <> ? LIMIT 1", [name, format.id]);
  if (same.length) return `Format "${name}" already exists.`;

  const renamed = name !== format.name;
  // the Excel import finds these by name and would create them again
  if (renamed && isImportFormat(format.name) && name.toLowerCase() !== format.name.toLowerCase()) {
    return `"${format.name}" is used by the Excel import and cannot be renamed.`;
  }
  // the product form only shows active formats, so saving a book would drop an inactive one
  if (format.status && !status && format.has_books) {
    return `"${format.name}" is used by books and cannot be made inactive.`;
  }

  await conn.query("UPDATE format_types SET name = ?, status = ? WHERE id = ?", [name, status, format.id]);
  if (renamed) {
    // books keep the name of their format in book_binding too
    await conn.query(
      `UPDATE products p JOIN product_formats pf ON pf.product_id = p.id AND pf.format_type_id = ? AND pf.is_deleted = 0
       SET p.book_binding = ? WHERE p.book_binding = ?`,
      [format.id, name, format.name]
    );
  }
  return null;
}

exports.remove = async function (req, res) {
  const id = String(req.body.id);
  try {
    // orders read their format through cart_product, so a format that was ever sold has to stay
    const [result] = await db.promise().query(
      `DELETE ft FROM format_types ft WHERE ft.id = ? AND NOT EXISTS (${BOOKS_SQL}) AND NOT EXISTS (${CARTS_SQL})`,
      [id]
    );
    if (!result.affectedRows) {
      return done(req, res, "errors", "This format is used by books, carts or orders and cannot be deleted.");
    }
    // only rows already removed from their book are left
    await db.promise().query("DELETE FROM product_formats WHERE format_type_id = ? AND is_deleted = 1", [id]);
    done(req, res, "message", "Product format has been successfully deleted.");
  } catch (err) {
    fail(req, res, err);
  }
};

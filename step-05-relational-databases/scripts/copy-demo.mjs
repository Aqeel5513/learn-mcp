// scripts/copy-demo.mjs: copies the demo company's sales into another company.
// Used by scripts/seed-my-company.mjs (your company) and by the tests (test companies).
// `client` is a connected pg Client, already inside a transaction.

export const DEMO_ORG = "demo-stockroom";

// Parents before children, so every foreign key finds its row.
// $1 is the target company, $2 the demo company: passed as parameters, never pasted into SQL.
// The ids stay the same as in the demo company. That's fine, because every primary key
// includes org_id, so (your-org, 1) and (demo-stockroom, 1) are different rows.
const COPIES = {
  categories: `INSERT INTO categories (org_id, category_id, name, description)
               SELECT $1, category_id, name, description FROM categories WHERE org_id = $2`,
  customers: `INSERT INTO customers (org_id, customer_id, name, email, city)
              SELECT $1, customer_id, name, email, city FROM customers WHERE org_id = $2`,
  products: `INSERT INTO products (org_id, product_id, name, category_id, list_price)
             SELECT $1, product_id, name, category_id, list_price FROM products WHERE org_id = $2`,
  orders: `INSERT INTO orders (org_id, order_id, order_no, order_date, customer_id)
           SELECT $1, order_id, order_no, order_date, customer_id FROM orders WHERE org_id = $2`,
  order_items: `INSERT INTO order_items (org_id, order_id, product_id, quantity, unit_price)
                SELECT $1, order_id, product_id, quantity, unit_price FROM order_items WHERE org_id = $2`,
};

/**
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rowCount: number | null }> }} client
 * @param {string} orgId the company to copy into
 * @returns {Promise<Record<string, number>>} rows copied per table
 */
export async function copyDemoInto(client, orgId) {
  const copied = {};
  for (const [table, sql] of Object.entries(COPIES)) {
    const result = await client.query(sql, [orgId, DEMO_ORG]);
    copied[table] = result.rowCount ?? 0;
  }
  return copied;
}

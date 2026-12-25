// test/normalized.test.ts: the final 3NF design (0004_third_normal_form.sql).
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { withDb } from "../src/db";

const DEMO = "demo-stockroom";
const rows = (sql: string, params: unknown[] = []) =>
  withDb(env, async (db) => (await db.query(sql, params)).rows, { readOnly: true });

describe("third normal form: each fact stored once", () => {
  it("has one row per customer, product, category and order", async () => {
    const [r] = await rows(
      `SELECT (SELECT count(*)::int FROM customers  WHERE org_id = $1) AS customers,
              (SELECT count(*)::int FROM products   WHERE org_id = $1) AS products,
              (SELECT count(*)::int FROM categories WHERE org_id = $1) AS categories,
              (SELECT count(*)::int FROM orders     WHERE org_id = $1) AS orders,
              (SELECT count(*)::int FROM order_items WHERE org_id = $1) AS items,
              (SELECT count(*)::int FROM sales_lines_1nf) AS lines`,
      [DEMO],
    );
    expect(r).toMatchObject({ customers: 22, products: 20, categories: 6, orders: 147 });
    expect(r.items).toBe(r.lines);
  });

  it("gives Bilal one city, Islamabad, and Ayesha one spelling", async () => {
    const r = await rows(
      "SELECT name, city FROM customers WHERE org_id = $1 AND email = ANY($2) ORDER BY email",
      [DEMO, ["ayesha.s@example.com", "bilal.ahmed@example.com"]],
    );
    expect(r).toEqual([
      { name: "Ayesha Siddiqui", city: "Karachi" },
      { name: "Bilal Ahmed", city: "Islamabad" },
    ]);
  });

  it("keeps Saffron as a product even without a sale (no delete anomaly)", async () => {
    // Inside a transaction we roll back: delete every Saffron sale, and the product survives.
    const left = await withDb(env, async (db) => {
      await db.query(
        `DELETE FROM order_items WHERE org_id = $1
           AND product_id = (SELECT product_id FROM products WHERE org_id = $1 AND name = 'Saffron 1g')`,
        [DEMO],
      );
      const { rows: r } = await db.query(
        "SELECT name, list_price FROM products WHERE org_id = $1 AND name = 'Saffron 1g'",
        [DEMO],
      );
      await db.query("ROLLBACK"); // undo the delete; withDb's COMMIT then does nothing
      return r;
    });
    expect(left).toEqual([{ name: "Saffron 1g", list_price: "900.00" }]);
  });

  it("keeps the price paid on purpose: list price changed, old sales did not", async () => {
    const [r] = await rows(
      `SELECT p.list_price, min(oi.unit_price) AS oldest_price_paid
       FROM products p JOIN order_items oi USING (org_id, product_id)
       WHERE p.org_id = $1 AND p.name = 'Basmati Rice 5kg'
       GROUP BY p.list_price`,
      [DEMO],
    );
    expect(r).toEqual({ list_price: "1950.00", oldest_price_paid: "1800.00" });
  });

  it("keeps every rupee of revenue from the spreadsheet", async () => {
    const [r] = await rows(
      `SELECT (SELECT sum(quantity * unit_price) FROM order_items WHERE org_id = $1) AS after,
              (SELECT sum(quantity * unit_price) FROM sales_lines_1nf) AS before`,
      [DEMO],
    );
    expect(Number(r.after)).toBe(Number(r.before));
  });
});

describe("constraints refuse bad data", () => {
  /** Run a write that must fail, and return Postgres's error message. */
  const failure = (sql: string, params: unknown[] = []) =>
    withDb(env, (db) => db.query(sql, params)).then(
      () => "no error",
      (err: Error) => err.message,
    );

  it("refuses a second customer with the same email (UNIQUE)", async () => {
    expect(
      await failure(
        "INSERT INTO customers (org_id, name, email, city) VALUES ($1, 'Bilal Copy', 'bilal.ahmed@example.com', 'Lahore')",
        [DEMO],
      ),
    ).toMatch(/duplicate key/);
  });

  it("refuses a quantity of zero (CHECK)", async () => {
    expect(
      await failure("UPDATE order_items SET quantity = 0 WHERE org_id = $1", [DEMO]),
    ).toMatch(/check constraint/);
  });

  it("refuses an order for a customer that doesn't exist (FOREIGN KEY)", async () => {
    expect(
      await failure(
        "INSERT INTO orders (org_id, order_no, order_date, customer_id) VALUES ($1, 'SO-X', '2026-12-01', 99999)",
        [DEMO],
      ),
    ).toMatch(/foreign key/);
  });

  it("refuses to link another company's order to our customer (org_id in every key)", async () => {
    // Company "other-co" tries to place an order that points at a demo customer's id.
    expect(
      await failure(
        `INSERT INTO orders (org_id, order_no, order_date, customer_id)
         SELECT 'other-co', 'SO-STOLEN', '2026-12-01', customer_id
         FROM customers WHERE org_id = $1 LIMIT 1`,
        [DEMO],
      ),
    ).toMatch(/foreign key/);
  });
});

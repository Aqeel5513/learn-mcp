// test/flat-sales.test.ts: migration 0001 loaded the messy spreadsheet, problems included.
// These tests describe the anomalies the normalized design (0002 and later) must remove.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { withDb } from "../src/db";

/** Run one read-only query in this test run's schema and return its rows. */
const rows = (sql: string) =>
  withDb(env, async (db) => (await db.query(sql)).rows, { readOnly: true });

describe("the flat spreadsheet (0001_flat_sales.sql)", () => {
  it("holds about a year of order lines", async () => {
    const [r] = await rows(
      "SELECT count(*)::int AS n, min(order_date) AS first, max(order_date) AS last FROM flat_sales",
    );
    expect(r.n).toBeGreaterThan(250);
    expect(r.first).toMatch(/^2026-01/);
    expect(r.last).toMatch(/^2026-12/);
  });

  it("update anomaly: Bilal has two cities", async () => {
    const r = await rows(`
      SELECT customer_email FROM flat_sales
      GROUP BY customer_email HAVING count(DISTINCT customer_city) > 1`);
    expect(r.map((x) => x.customer_email)).toEqual(["bilal.ahmed@example.com"]);
  });

  it("delete anomaly: Saffron lives on exactly one row", async () => {
    const [r] = await rows("SELECT count(*)::int AS n FROM flat_sales WHERE product = 'Saffron 1g'");
    expect(r.n).toBe(1);
  });

  it("first normal form is broken: some cells hold two products", async () => {
    const [r] = await rows("SELECT count(*)::int AS n FROM flat_sales WHERE product LIKE '%,%'");
    expect(r.n).toBe(4);
  });
});

describe("first normal form (0002_first_normal_form.sql)", () => {
  it("splits every crammed cell: 4 rows with two products become 8 rows", async () => {
    const [flat] = await rows("SELECT count(*)::int AS n FROM flat_sales");
    const [nf1] = await rows("SELECT count(*)::int AS n FROM sales_lines_1nf");
    expect(nf1.n).toBe(flat.n + 4);
  });

  it("leaves no cell holding a list", async () => {
    const [r] = await rows("SELECT count(*)::int AS n FROM sales_lines_1nf WHERE product LIKE '%,%'");
    expect(r.n).toBe(0);
  });

  it("keeps the money: total revenue is the same before and after the split", async () => {
    const [r] = await rows(`
      SELECT (SELECT sum(unit_price * quantity) FROM sales_lines_1nf) AS after,
             (SELECT sum(p::numeric * q::int)
                FROM flat_sales,
                     unnest(string_to_array(unit_price, ','), string_to_array(quantity, ',')) AS x(p, q)
             ) AS before`);
    expect(Number(r.after)).toBe(Number(r.before)); // pg returns numeric as text, e.g. "418100.00"
  });
});

describe("second normal form (0003_second_normal_form.sql)", () => {
  it("stores each order's date and customer once, not once per line", async () => {
    const [r] = await rows(`
      SELECT (SELECT count(*)::int FROM orders_2nf) AS orders,
             (SELECT count(DISTINCT order_no)::int FROM sales_lines_1nf) AS expected`);
    expect(r.orders).toBe(r.expected);
  });

  it("gives every product one category: Green Tea is Drinks", async () => {
    const [r] = await rows("SELECT category FROM products_2nf WHERE product = 'Green Tea 100g'");
    expect(r.category).toBe("Drinks");
  });

  it("keeps the price paid on each line: Basmati Rice has two prices over the year", async () => {
    const [r] = await rows(`
      SELECT count(DISTINCT unit_price)::int AS prices
      FROM order_lines_2nf WHERE product = 'Basmati Rice 5kg'`);
    expect(r.prices).toBe(2);
  });

  it("keeps every line and every rupee", async () => {
    const [r] = await rows(`
      SELECT (SELECT count(*)::int FROM order_lines_2nf) AS lines,
             (SELECT count(*)::int FROM sales_lines_1nf) AS expected,
             (SELECT sum(unit_price * quantity) FROM order_lines_2nf) AS after,
             (SELECT sum(unit_price * quantity) FROM sales_lines_1nf) AS before`);
    expect(r.lines).toBe(r.expected);
    expect(Number(r.after)).toBe(Number(r.before));
  });
});

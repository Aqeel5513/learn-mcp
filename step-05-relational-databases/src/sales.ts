// src/sales.ts: the fixed, reviewed SQL behind the sales tools.
//
// The model NEVER writes SQL. It picks a question by NAME, and we run the query written
// here, with values passed as parameters ($1, $2), never glued into the SQL text.
// $1 is always the caller's company (org_id), which comes from the verified sign-in token,
// so every answer covers only the caller's own company.
import type { Client } from "pg";

export type Row = Record<string, string | number | null>;

// ---------- answer_business_question ----------

type Question = {
  /** One line the model reads to pick the right question. */
  description: string;
  /** The SQL. $1 = org_id, $2 = limit (questions that use it say so). */
  sql: string;
  usesLimit?: boolean;
};

// Revenue is always quantity x the price PAID (order_items.unit_price), never today's list price.
export const QUESTIONS = {
  monthly_revenue: {
    description: "Revenue and number of orders for each month, oldest first",
    sql: `
      SELECT to_char(o.order_date, 'YYYY-MM')        AS month,
             count(DISTINCT o.order_id)::int        AS orders,
             sum(oi.quantity * oi.unit_price)       AS revenue
      FROM orders o
      JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE o.org_id = $1
      GROUP BY 1
      ORDER BY 1`,
  },
  top_products: {
    description: "Best-selling products by revenue, with units sold",
    usesLimit: true,
    sql: `
      SELECT p.name AS product, c.name AS category,
             sum(oi.quantity)::int                  AS units,
             sum(oi.quantity * oi.unit_price)       AS revenue
      FROM order_items oi
      JOIN products   p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN categories c ON c.org_id = p.org_id  AND c.category_id = p.category_id
      WHERE oi.org_id = $1
      GROUP BY p.name, c.name
      ORDER BY revenue DESC, product
      LIMIT $2`,
  },
  least_sold_products: {
    description: "Products that sold the fewest units (slow movers)",
    usesLimit: true,
    sql: `
      SELECT p.name AS product,
             coalesce(sum(oi.quantity), 0)::int     AS units
      FROM products p
      LEFT JOIN order_items oi ON oi.org_id = p.org_id AND oi.product_id = p.product_id
      WHERE p.org_id = $1
      GROUP BY p.name
      ORDER BY units, product
      LIMIT $2`,
  },
  best_customers: {
    description: "Customers who spent the most over all time, with their number of orders",
    usesLimit: true,
    sql: `
      SELECT cu.name AS customer, cu.city,
             count(DISTINCT o.order_id)::int        AS orders,
             sum(oi.quantity * oi.unit_price)       AS spent
      FROM customers cu
      JOIN orders o       ON o.org_id = cu.org_id  AND o.customer_id = cu.customer_id
      JOIN order_items oi ON oi.org_id = o.org_id  AND oi.order_id = o.order_id
      WHERE cu.org_id = $1
      GROUP BY cu.customer_id, cu.name, cu.city
      ORDER BY spent DESC, customer
      LIMIT $2`,
  },
  top_customers_last_month: {
    description:
      "Who bought the most in the last full month of sales (the month before the newest order's month)",
    usesLimit: true,
    sql: `
      WITH last_month AS (
        SELECT date_trunc('month', max(order_date)) - interval '1 month' AS starts
        FROM orders WHERE org_id = $1
      )
      SELECT to_char(lm.starts, 'YYYY-MM')          AS month,
             cu.name AS customer,
             sum(oi.quantity * oi.unit_price)       AS spent
      FROM last_month lm
      JOIN orders o       ON o.org_id = $1
                         AND o.order_date >= lm.starts
                         AND o.order_date <  lm.starts + interval '1 month'
      JOIN customers cu   ON cu.org_id = o.org_id AND cu.customer_id = o.customer_id
      JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      GROUP BY lm.starts, cu.name
      ORDER BY spent DESC, customer
      LIMIT $2`,
  },
  revenue_by_category: {
    description: "Revenue and units for each product category",
    sql: `
      SELECT c.name AS category,
             sum(oi.quantity)::int                  AS units,
             sum(oi.quantity * oi.unit_price)       AS revenue
      FROM order_items oi
      JOIN products   p ON p.org_id = oi.org_id AND p.product_id = oi.product_id
      JOIN categories c ON c.org_id = p.org_id  AND c.category_id = p.category_id
      WHERE oi.org_id = $1
      GROUP BY c.name
      ORDER BY revenue DESC`,
  },
  revenue_by_city: {
    description: "Revenue by the city each customer lives in now",
    sql: `
      SELECT cu.city,
             count(DISTINCT cu.customer_id)::int    AS customers,
             sum(oi.quantity * oi.unit_price)       AS revenue
      FROM customers cu
      JOIN orders o       ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
      JOIN order_items oi ON oi.org_id = o.org_id AND oi.order_id = o.order_id
      WHERE cu.org_id = $1
      GROUP BY cu.city
      ORDER BY revenue DESC`,
  },
  average_order_value: {
    description: "Number of orders, total revenue and the average order value",
    sql: `
      SELECT count(*)::int                          AS orders,
             sum(t.total)                           AS revenue,
             round(avg(t.total), 2)                 AS average_order_value
      FROM (
        SELECT sum(oi.quantity * oi.unit_price) AS total
        FROM order_items oi
        WHERE oi.org_id = $1
        GROUP BY oi.order_id
      ) t`,
  },
  repeat_customers: {
    description: "Customers who ordered more than once, with their first and latest order dates",
    usesLimit: true,
    sql: `
      SELECT cu.name AS customer,
             count(*)::int                          AS orders,
             to_char(min(o.order_date), 'YYYY-MM-DD') AS first_order,
             to_char(max(o.order_date), 'YYYY-MM-DD') AS latest_order
      FROM customers cu
      JOIN orders o ON o.org_id = cu.org_id AND o.customer_id = cu.customer_id
      WHERE cu.org_id = $1
      GROUP BY cu.customer_id, cu.name
      HAVING count(*) > 1
      ORDER BY orders DESC, customer
      LIMIT $2`,
  },
  price_changes: {
    description: "Products whose price changed during the year: lowest and highest price paid, and today's list price",
    sql: `
      SELECT p.name AS product,
             min(oi.unit_price)                     AS lowest_paid,
             max(oi.unit_price)                     AS highest_paid,
             p.list_price
      FROM products p
      JOIN order_items oi ON oi.org_id = p.org_id AND oi.product_id = p.product_id
      WHERE p.org_id = $1
      GROUP BY p.product_id, p.name, p.list_price
      HAVING min(oi.unit_price) <> max(oi.unit_price)
      ORDER BY product`,
  },
} satisfies Record<string, Question>;

export type QuestionName = keyof typeof QUESTIONS;
export const QUESTION_NAMES = Object.keys(QUESTIONS) as [QuestionName, ...QuestionName[]];

/** Runs one named question for one company. `limit` only matters for questions that rank. */
export async function answerQuestion(db: Client, orgId: string, name: QuestionName, limit: number): Promise<Row[]> {
  const q: Question = QUESTIONS[name];
  const params = q.usesLimit ? [orgId, limit] : [orgId];
  return (await db.query<Row>(q.sql, params)).rows;
}

// ---------- compare_designs ----------
// Each comparison asks the SAME question of the old flat spreadsheet (flat_sales, the raw
// import Stockroom sent) and of the normalized tables, so you can see what the old design got wrong.

type Comparison = { description: string; flat: string; normalized: string; lesson: string };

export const COMPARISONS = {
  customer_cities: {
    description: "Does any customer have more than one city? (update anomaly)",
    flat: `
      SELECT customer_email AS customer, string_agg(DISTINCT customer_city, ', ') AS cities
      FROM flat_sales GROUP BY customer_email
      HAVING count(DISTINCT customer_city) > 1 ORDER BY 1`,
    normalized: `
      SELECT email AS customer, city AS cities FROM customers
      WHERE org_id = $1 AND email IN (
        SELECT customer_email FROM flat_sales GROUP BY customer_email
        HAVING count(DISTINCT customer_city) > 1)
      ORDER BY 1`,
    lesson:
      "The flat sheet copies the city onto every line, so a half-done update left two cities. " +
      "In 3NF the city is stored once, in customers, so there is exactly one answer.",
  },
  customer_names: {
    description: "Is any customer's name spelled more than one way? (update anomaly)",
    flat: `
      SELECT customer_email AS customer, string_agg(DISTINCT customer_name, ' / ') AS names
      FROM flat_sales GROUP BY customer_email
      HAVING count(DISTINCT customer_name) > 1 ORDER BY 1`,
    normalized: `
      SELECT email AS customer, name AS names FROM customers
      WHERE org_id = $1 AND email IN (
        SELECT customer_email FROM flat_sales GROUP BY customer_email
        HAVING count(DISTINCT customer_name) > 1)
      ORDER BY 1`,
    lesson: "One row per customer means one spelling. Fix it once and every order shows the fix.",
  },
  product_categories: {
    description: "Is any product filed under more than one category? (update anomaly)",
    flat: `
      SELECT product, string_agg(DISTINCT category, ' / ') AS categories
      FROM flat_sales GROUP BY product
      HAVING count(DISTINCT category) > 1 ORDER BY 1`,
    normalized: `
      SELECT p.name AS product, c.name AS categories
      FROM products p JOIN categories c ON c.org_id = p.org_id AND c.category_id = p.category_id
      WHERE p.org_id = $1 AND p.name IN (
        SELECT product FROM flat_sales GROUP BY product HAVING count(DISTINCT category) > 1)
      ORDER BY 1`,
    lesson: "A product points to ONE category row, so it can't be in two categories at once.",
  },
  total_revenue: {
    description: "What is total revenue? (first normal form: lists crammed into one cell)",
    flat: `
      SELECT sum(unit_price::numeric * quantity::int) AS revenue,
             count(*)::int AS rows_counted,
             (SELECT count(*)::int FROM flat_sales WHERE product LIKE '%,%') AS rows_skipped
      FROM flat_sales WHERE product NOT LIKE '%,%'`,
    normalized: `
      SELECT sum(quantity * unit_price) AS revenue, count(*)::int AS rows_counted, 0 AS rows_skipped
      FROM order_items WHERE org_id = $1`,
    lesson:
      "The flat sheet has rows like quantity '2, 1' that SQL can't add up, so a simple total must skip them " +
      "and comes out too low. In 1NF every cell holds one number, so nothing is skipped.",
  },
} satisfies Record<string, Comparison>;

export type ComparisonName = keyof typeof COMPARISONS;
export const COMPARISON_NAMES = Object.keys(COMPARISONS) as [ComparisonName, ...ComparisonName[]];

export async function compareDesigns(db: Client, orgId: string, name: ComparisonName) {
  const c: Comparison = COMPARISONS[name];
  const flat = (await db.query<Row>(c.flat)).rows;
  const normalized = (await db.query<Row>(c.normalized, [orgId])).rows;
  return { question: c.description, flat, normalized, lesson: c.lesson };
}

// ---------- describe_schema ----------
// Short on purpose: each table's purpose, columns, primary key and links. No sample rows,
// no indexes, no Postgres internals, so the model can explain the design clearly.

export const TABLE_PURPOSE: Record<string, string> = {
  categories: "One row per product category",
  customers: "One row per customer; their name, email and city are stored only here",
  products: "One row per product, with its category and today's list price",
  orders: "One row per order: its number, date and customer",
  order_items: "One row per product on an order: quantity and the price paid that day (a copy kept on purpose)",
};

export type TableInfo = {
  table: string;
  purpose: string;
  columns: { name: string; type: string; required: boolean }[];
  primaryKey: string;
  links: string[];
};

export async function describeSchema(db: Client): Promise<TableInfo[]> {
  const tables = Object.keys(TABLE_PURPOSE);
  const columns = await db.query<{ table: string; name: string; type: string; required: boolean }>(
    `SELECT table_name AS table, column_name AS name, data_type AS type, is_nullable = 'NO' AS required
     FROM information_schema.columns
     WHERE table_schema = current_schema() AND table_name = ANY($1)
     ORDER BY table_name, ordinal_position`,
    [tables],
  );
  // pg_get_constraintdef turns a key into readable text, e.g.
  // "FOREIGN KEY (org_id, customer_id) REFERENCES customers(org_id, customer_id)".
  const keys = await db.query<{ table: string; kind: string; def: string }>(
    `SELECT c.conrelid::regclass::text AS table, c.contype AS kind, pg_get_constraintdef(c.oid) AS def
     FROM pg_constraint c
     JOIN pg_namespace n ON n.oid = c.connamespace
     WHERE n.nspname = current_schema() AND c.contype IN ('p', 'f')
       AND c.conrelid::regclass::text = ANY($1)
     ORDER BY 1, 2 DESC, 3`,
    [tables],
  );
  return tables.map((table) => ({
    table,
    purpose: TABLE_PURPOSE[table],
    columns: columns.rows.filter((c) => c.table === table).map(({ name, type, required }) => ({ name, type, required })),
    primaryKey: keys.rows.find((k) => k.table === table && k.kind === "p")?.def.replace("PRIMARY KEY ", "") ?? "",
    links: keys.rows.filter((k) => k.table === table && k.kind === "f").map((k) => k.def.replace("FOREIGN KEY ", "")),
  }));
}

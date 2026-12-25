-- db/migrations/0002_first_normal_form.sql: step 1 of normalizing, FIRST NORMAL FORM (1NF).
--
-- The 1NF rule: every cell holds ONE value, and there are no lists hidden in a cell.
--
-- What breaks it in flat_sales: four rows cram two products into one cell, e.g.
--   product = 'Chocolate Biscuits, Cooking Oil 3L', unit_price = '120, 1650', quantity = '2, 1'
-- You can't SUM(quantity) over '2, 1', and you can't find every Chocolate Biscuits sale
-- with product = 'Chocolate Biscuits'.
--
-- The fix: one row per product sold, and a real type for every column, so Postgres itself
-- refuses junk (a date that isn't a date, a quantity of zero, a negative price).
--
-- The key: one order now has several rows, so order_no alone no longer names one row.
-- The pair (order_no, product) does: a COMPOSITE primary key, made of two columns.
-- (A new id column would also be unique, but it would hide the real rule: "an order lists
-- each product once". The composite key is also what the 2NF rule talks about, next.)

CREATE TABLE sales_lines_1nf (
  order_no       text          NOT NULL,
  order_date     date          NOT NULL,
  customer_name  text          NOT NULL,
  customer_email text          NOT NULL,
  customer_city  text          NOT NULL,
  product        text          NOT NULL,
  category       text          NOT NULL,
  unit_price     numeric(10,2) NOT NULL CHECK (unit_price >= 0),
  quantity       integer       NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_no, product)
);

-- Split each cell on its commas. unnest(a, b, c, d) walks the four lists side by side,
-- so the 1st product goes with the 1st category, 1st price and 1st quantity, and so on.
-- A normal row has lists of one item, so it comes out unchanged (just typed).
INSERT INTO sales_lines_1nf
SELECT f.order_no,
       f.order_date::date,
       f.customer_name,
       f.customer_email,
       f.customer_city,
       trim(x.product),
       trim(x.category),
       trim(x.unit_price)::numeric,
       trim(x.quantity)::integer
FROM flat_sales AS f
CROSS JOIN LATERAL unnest(
  string_to_array(f.product, ','),
  string_to_array(f.category, ','),
  string_to_array(f.unit_price, ','),
  string_to_array(f.quantity, ',')
) AS x(product, category, unit_price, quantity);

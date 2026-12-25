-- db/queries/anomalies.sql: run these one at a time in the Neon SQL Editor (dev branch)
-- to SEE why the flat spreadsheet design causes trouble. Predict each answer first!
-- These only read (SELECT), except query 4, which is wrapped in a transaction and undone.

-- 1. UPDATE ANOMALY: one customer, two cities.
-- The same email (the same person) shows more than one city.
SELECT customer_email,
       count(DISTINCT customer_city) AS cities,
       string_agg(DISTINCT customer_city, ', ') AS which_cities
FROM flat_sales
GROUP BY customer_email
HAVING count(DISTINCT customer_city) > 1;

-- 2. The same kind of problem for names and categories:
-- one email with two spellings of the name, one product filed under two categories.
SELECT customer_email, string_agg(DISTINCT customer_name, ' / ') AS names
FROM flat_sales GROUP BY customer_email HAVING count(DISTINCT customer_name) > 1;

SELECT product, string_agg(DISTINCT category, ' / ') AS categories
FROM flat_sales GROUP BY product HAVING count(DISTINCT category) > 1;

-- 3. INSERT ANOMALY: Stockroom starts selling "Honey 500g" (category Grocery, Rs 1100).
-- There's nowhere to write it down until somebody buys it: every row needs an order,
-- a date and a customer, and they are all NOT NULL. Uncomment to watch it fail:
-- INSERT INTO flat_sales (row_no, product, category, unit_price)
-- VALUES (9999, 'Honey 500g', 'Grocery', '1100');

-- 4. DELETE ANOMALY: cancel the one order that had Saffron, and Saffron itself vanishes.
BEGIN;
SELECT count(*) AS saffron_rows_before FROM flat_sales WHERE product = 'Saffron 1g';
DELETE FROM flat_sales
WHERE order_no = (SELECT order_no FROM flat_sales WHERE product = 'Saffron 1g');
SELECT count(*) AS saffron_rows_after FROM flat_sales WHERE product = 'Saffron 1g';
-- Where is Saffron's category and price now? Gone, together with the order.
ROLLBACK; -- undo the delete, so the data stays as it was

-- 5. FIRST NORMAL FORM breakers: several values crammed into one cell.
SELECT row_no, order_no, product, unit_price, quantity
FROM flat_sales
WHERE product LIKE '%,%';

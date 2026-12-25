-- db/migrations/0003_second_normal_form.sql: step 2 of normalizing, SECOND NORMAL FORM (2NF).
--
-- The 2NF rule: when the key has several columns, every other column must depend on the
-- WHOLE key, not on just part of it.
--
-- sales_lines_1nf has the key (order_no, product). Asking "which part do I need?":
--   order_date, customer_name, customer_email, customer_city -> order_no only   (part of the key)
--   category                                                 -> product only    (part of the key)
--   quantity                                                 -> both            (the whole key)
--   unit_price                                               -> both            (the whole key)
-- unit_price is the subtle one. The catalog price depends on the product alone, but this
-- column is the price ON THE DAY OF THE SALE: Basmati Rice was Rs 1800 in March and
-- Rs 1950 in August. So it needs the order too, and stays on the order line. That's a
-- copy we keep on purpose: if the catalog price changes, old sales must not change.
--
-- The fix: each group of columns moves to a table keyed by the part it depends on.
--   orders_2nf       key order_no            the order's date and its customer
--   products_2nf     key product             the product's category
--   order_lines_2nf  key (order_no, product) quantity and the price paid

CREATE TABLE orders_2nf (
  order_no       text PRIMARY KEY,
  order_date     date NOT NULL,
  customer_name  text NOT NULL,
  customer_email text NOT NULL,
  customer_city  text NOT NULL
);

CREATE TABLE products_2nf (
  product  text PRIMARY KEY,
  category text NOT NULL
);

CREATE TABLE order_lines_2nf (
  order_no   text          NOT NULL REFERENCES orders_2nf (order_no),   -- foreign key
  product    text          NOT NULL REFERENCES products_2nf (product),  -- foreign key
  unit_price numeric(10,2) NOT NULL CHECK (unit_price >= 0),
  quantity   integer       NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_no, product)
);

-- Moving the data. Here the old design's contradictions finally bite: a table with
-- PRIMARY KEY (order_no) holds ONE row per order, so it can't keep two different cities
-- for one order. The spreadsheet did: some lines of Bilal's September orders say Lahore,
-- others Islamabad. Some lines of Ayesha's orders spell her "Sidiqui". Green Tea is
-- "Drinks" on most lines and "Beverages" on a few. We must decide which value is right.
--
-- Our rule: take the value that appears on the most lines of that order (mode() picks it).
-- On a tie, mode() takes the first in alphabetical order. We checked the ties by hand:
-- they give Islamabad for Bilal (he moved there) and "Siddiqui" for Ayesha (correct).
-- Notice what's still wrong: order SO-1071 keeps "Ayesha Sidiqui", because most of its
-- lines say so, and Bilal's older orders still say Lahore. The customer's details are
-- still copied onto EVERY ORDER, so they can still disagree. Third normal form fixes that.
INSERT INTO orders_2nf (order_no, order_date, customer_name, customer_email, customer_city)
SELECT order_no,
       min(order_date),
       mode() WITHIN GROUP (ORDER BY customer_name),
       mode() WITHIN GROUP (ORDER BY customer_email),
       mode() WITHIN GROUP (ORDER BY customer_city)
FROM sales_lines_1nf
GROUP BY order_no;

INSERT INTO products_2nf (product, category)
SELECT product, mode() WITHIN GROUP (ORDER BY category)
FROM sales_lines_1nf
GROUP BY product;

INSERT INTO order_lines_2nf (order_no, product, unit_price, quantity)
SELECT order_no, product, unit_price, quantity
FROM sales_lines_1nf;

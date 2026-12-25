**Live MCP URL:** https://learn-mcp-step-05.aqeel-mcp.workers.dev/mcp

# Step 05 notes: Relational databases and normal forms with Neon

Stockroom's server now answers sales questions from a real database. Sign-in stays in Cloudflare D1 (`learn-mcp-step-05-auth`, bound as `AUTH_DB`). Business data lives in **Neon Postgres** (project `learn-mcp`), reached with node-postgres (`pg`). The KV notes tools from steps 2 to 4 are gone.

| Neon branch | Used by |
| --- | --- |
| `step-05` | The live Worker (`DATABASE_URL` Wrangler secret). Kept for grading |
| `dev` (child of `step-05`) | `npm run dev` and `npm test` on my PC (`.dev.vars`) |

Changes on `dev` never reach `step-05`. The numbered migrations are how both branches get the same tables.

## Tables, rows and keys

- A **table** is a set of rows with fixed columns. A **row** is one thing (one customer, one order).
- A **primary key** names exactly one row, e.g. `(org_id, order_id)` in `orders`.
- A **foreign key** points to a row in another table, e.g. `orders (org_id, customer_id)` → `customers`. Postgres refuses a link to a row that doesn't exist.
- **One-to-many:** one customer has many orders. **Many-to-many:** orders and products, linked through `order_items`.

## The flat spreadsheet and its anomalies (`0001_flat_sales.sql`)

`flat_sales` is the raw import: 313 lines, one per product sold, with the customer and product details repeated on every line. Every spreadsheet column is text (only the row number, `row_no`, is an integer). Queries in `db/queries/anomalies.sql` show:

- **Update anomaly:** Bilal Ahmed has two cities (Lahore and Islamabad) because only some lines were fixed when he moved. Ayesha's name is spelled two ways. Green Tea is in two categories.
- **Insert anomaly:** a new product (Honey 500g) can't be stored until someone buys it, because every row must be a sale.
- **Delete anomaly:** Saffron was sold once. Deleting that order deletes everything we knew about Saffron.

## Normalizing, one form at a time

### 1NF (`0002_first_normal_form.sql`)
**Rule:** one value per cell, no lists in a cell.
**Broken by:** 4 rows with two products in one cell, e.g. `product = 'Chocolate Biscuits, Cooking Oil 3L'`, `quantity = '2, 1'`.
**Fix:** `sales_lines_1nf` splits them with `unnest(...)` (4 rows become 8) and gives each column a real type (`date`, `numeric`, `integer`) with `CHECK (quantity > 0)`. Key: `(order_no, product)`. Total revenue is the same before and after (tested).

### 2NF (`0003_second_normal_form.sql`)
**Rule:** with a composite key, every other column depends on the whole key.
**Broken by:** `order_date` and the customer columns depend only on `order_no`. `category` depends only on `product`.
**Fix:** `orders_2nf` (key `order_no`), `products_2nf` (key `product`) and `order_lines_2nf` (key `(order_no, product)`, with `quantity` and `unit_price`). Where lines of one order disagreed, the value on most lines won (`mode()`).

### 3NF (`0004_third_normal_form.sql`)
**Rule:** no column depends on another non-key column.
**Broken by:** `order_no → customer_email → customer_name, customer_city`, so the city was still copied onto every order.
**Fix:** the final five tables. Each fact is stored once: a customer's city lives only in `customers`, so Bilal has one city (Islamabad, from his newest order).

### The copy kept on purpose
`order_items.unit_price` repeats a product's price, which 3NF would normally forbid. It's the price **paid on the day of the sale**: Basmati Rice was Rs 1800 before July and Rs 1950 after. If it lived only in `products`, raising a price would rewrite last year's revenue.

## The design (ER diagram)

```mermaid
erDiagram
    categories ||--o{ products : "groups"
    customers  ||--o{ orders : "places"
    orders     ||--|{ order_items : "contains"
    products   ||--o{ order_items : "sold as"

    categories {
        text org_id PK
        int category_id PK
        text name "UNIQUE per org"
        text description
    }
    customers {
        text org_id PK
        int customer_id PK
        text name
        text email "UNIQUE per org"
        text city
    }
    products {
        text org_id PK
        int product_id PK
        text name "UNIQUE per org"
        int category_id FK
        numeric list_price "CHECK >= 0"
    }
    orders {
        text org_id PK
        int order_id PK
        text order_no "UNIQUE per org"
        date order_date
        int customer_id FK
    }
    order_items {
        text org_id PK
        int order_id PK
        int product_id PK
        int quantity "CHECK > 0"
        numeric unit_price "price paid, a copy on purpose"
    }
```

**`org_id` in every key** (book lesson 19.7): foreign keys include `org_id`, e.g. `(org_id, customer_id) REFERENCES customers (org_id, customer_id)`, so a row can only point at the same company's rows. A test tries to link another company's order to our customer, and Postgres refuses it.

## What this server offers

| Tool | What it does |
| --- | --- |
| `describe_schema` | The five tables with purpose, columns, primary key and links. No sample rows |
| `answer_business_question` | One of ten **named** questions (`monthly_revenue`, `top_products`, `least_sold_products`, `best_customers`, `top_customers_last_month`, `revenue_by_category`, `revenue_by_city`, `average_order_value`, `repeat_customers`, `price_changes`), each a fixed, parameterized query in `src/sales.ts` |
| `compare_designs` | The same question asked of `flat_sales` and of the 3NF tables (`customer_cities`, `customer_names`, `product_categories`, `total_revenue`) |
| `whoami`, `list_company_members` | From Step 04 (members list is admins only) |

- **The model never writes SQL.** It picks a name, and the server runs SQL I reviewed, with values as parameters (`$1`, `$2`).
- **Company from the token:** in every query on the 3NF tables, `$1` is `org_id` from the verified token, never a tool argument. A test shows another company sees no rows, even if the model sends an `org_id`. The one exception is the "old spreadsheet" side of `compare_designs`: `flat_sales` has no `org_id`, so every signed-in company sees the same made-up sample data there.
- **Read-only twice:** every tool has `readOnlyHint: true`, and the three sales tools also run in `BEGIN READ ONLY`, so Postgres refuses any write.
- **Portable results:** results come back as `{ columns, rows }` (all text), because the Inspector flagged "any columns" objects and mixed types as not portable.

## How the code connects to Neon

- `src/db.ts`: `withDb(env, work, { readOnly })` opens a `pg` Client, attaches an **error listener** (a dropped connection is logged, not a crash), runs `work` in one transaction with `SET LOCAL search_path`, rolls back on error, and always closes.
- `scripts/migrate.mjs` (`npm run neon:migrate`): applies `db/migrations/*.sql` in order, each in a transaction, and records them in `schema_migrations`.
- `scripts/seed-my-company.mjs` (`npm run neon:seed -- <org-id>`): copies the demo company's data into my company.
- Tests use a **real Postgres**: each run creates its own schema on the `dev` branch (`test/pg-global-setup.ts`), migrates it, and drops it afterwards.

## Problems I hit

- Wrangler offered to add the new D1 database itself and added a second entry with `"remote": true`. Removed it: the code uses `AUTH_DB`, and local runs should use a local copy.
- `SECURITY WARNING: The SSL modes 'prefer', 'require'...`: changed `sslmode=require` to `sslmode=verify-full`.
- `This socket has been closed` in test logs: our own `client.end()`. The error listener now ignores errors after we close.
- Inspector `invalid_client: client not found`: it remembered its Step 04 registration. **Clear OAuth** fixed it.
- Inspector "schema portability" warnings: changed results to a fixed `{ columns, rows }` shape.
- Sales tests timed out in setup (10 seconds) on a slow connection; they pass when run alone.

## Run it locally

```powershell
npm install
Copy-Item .dev.vars.example .dev.vars   # then add BETTER_AUTH_SECRET and the dev branch's DATABASE_URL
npm run db:migrate:local
npm run neon:migrate
npm run dev
```

Test: `npm run typecheck` and `npm test` (62 tests). Inspector: `npx @modelcontextprotocol/inspector`, Streamable HTTP, `http://127.0.0.1:8787/mcp`.

## Deploy

```powershell
node --env-file=.neon-step05.env scripts/migrate.mjs   # migrations on the step-05 branch
npm run db:migrate:remote
npm run deploy
# secrets: BETTER_AUTH_SECRET (new) and DATABASE_URL (step-05 branch), piped into `npx wrangler secret put`
```

`.neon-step05.env` holds the step-05 connection string and is git-ignored (`.neon-*.env`).

## Claude and ChatGPT

- **Claude:** I asked "What are my top 5 products by revenue?" Claude called `answer_business_question` with `top_products` on the live server and answered Cooking Oil 3L, Rs 77,090, as the top product (screenshot `claude.png`). It also explained the database design with a table diagram (`claude-schema.png`).
- **ChatGPT:** I asked the same question and got the same answer, shown as a bar chart: Cooking Oil 3L first, Rs 77,090 (screenshot `chatgpt.png`). It also drew the five tables and their links (`chatgpt-schema.png`).

## Practice questions

Practice:1 C,2 A,3 D,4 B,5 A,6 C,7 D, 8 D,9 A,10 D

## Reflection

_(Write these three lines yourself, in your own words.)_

- What I learned:i have learned database, neon database basics tables rows columns normalization and how to make database server live
- What was hard and how I got past it:normalizatuon was difficult i study from the book 
- What I will learn next on my own:i will study chapter 19 from Agent Factory book

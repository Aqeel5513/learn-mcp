// test/sales.test.ts: the three sales tools, called through /mcp exactly as Claude would.
// The test user's company gets a copy of the demo company's sales first.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { copyDemoInto } from "../scripts/copy-demo.mjs";
import { withDb } from "../src/db";
import { callToolAs, rpc, tableRows } from "./helpers/mcp";
import { signUpAndGetToken, type TestUser } from "./helpers/sign-in";

let user: TestUser;
beforeAll(async () => {
  user = await signUpAndGetToken("tester@example.com");
  await withDb(env, (db) => copyDemoInto(db, user.orgId)); // this test company now has the sample sales
});

const ask = (question: string, limit?: number) =>
  callToolAs(user, "answer_business_question", limit ? { question, limit } : { question });

describe("the tool list", () => {
  it("offers only read-only tools, and no notes tools any more", async () => {
    const body = await rpc(user, "tools/list");
    const tools = body.result.tools as { name: string; annotations?: Record<string, boolean> }[];
    expect(tools.map((t) => t.name).sort()).toEqual([
      "answer_business_question",
      "compare_designs",
      "describe_schema",
      "list_company_members",
      "whoami",
    ]);
    for (const t of tools) expect(t.annotations?.readOnlyHint, t.name).toBe(true);
  });

  it("lists all ten question names in the tool's input schema", async () => {
    const body = await rpc(user, "tools/list");
    const tool = body.result.tools.find((t: { name: string }) => t.name === "answer_business_question");
    expect(tool.inputSchema.properties.question.enum).toHaveLength(10);
  });
});

describe("describe_schema", () => {
  it("shows the five tables with their keys and links, and no sample rows", async () => {
    const r = await callToolAs(user, "describe_schema");
    expect(r.isError).toBeFalsy();
    const tables = r.structuredContent!.tables as { table: string; primaryKey: string; links: string[] }[];
    expect(tables.map((t) => t.table)).toEqual(["categories", "customers", "products", "orders", "order_items"]);
    const orders = tables.find((t) => t.table === "orders")!;
    expect(orders.primaryKey).toBe("(org_id, order_id)");
    expect(orders.links).toEqual(["(org_id, customer_id) REFERENCES customers(org_id, customer_id)"]);
    expect(r.content[0].text).not.toContain("Bilal"); // structure only, no data
  });
});

describe("answer_business_question", () => {
  it("monthly_revenue: twelve months that add up to the spreadsheet's total", async () => {
    const r = await ask("monthly_revenue");
    const months = tableRows(r.structuredContent!.result) as { month: string; revenue: string }[];
    expect(months).toHaveLength(12);
    expect(months[0].month).toBe("2026-01");
    // Check it ANOTHER way (practice question 10): sum the flat sheet directly.
    const [flat] = await withDb(env, async (db) =>
      (await db.query(`SELECT sum(p::numeric * q::int) AS total FROM flat_sales,
         unnest(string_to_array(unit_price, ','), string_to_array(quantity, ',')) AS x(p, q)`)).rows,
    );
    const total = months.reduce((sum, m) => sum + Number(m.revenue), 0);
    expect(total).toBe(Number(flat.total));
  });

  it("top_products: respects the limit and ranks by revenue", async () => {
    const rows = tableRows((await ask("top_products", 3)).structuredContent!.result) as { revenue: string }[];
    expect(rows).toHaveLength(3);
    expect(Number(rows[0].revenue)).toBeGreaterThanOrEqual(Number(rows[1].revenue));
  });

  it("price_changes: finds Basmati Rice, Rs 1800 then Rs 1950", async () => {
    const rows = tableRows((await ask("price_changes")).structuredContent!.result);
    expect(rows).toContainEqual({ product: "Basmati Rice 5kg", lowest_paid: "1800.00", highest_paid: "1950.00", list_price: "1950.00" });
  });

  it("top_customers_last_month: answers for November 2026", async () => {
    const rows = tableRows((await ask("top_customers_last_month")).structuredContent!.result) as { month: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.month === "2026-11")).toBe(true);
  });

  it("runs every one of the ten questions without an error", async () => {
    const body = await rpc(user, "tools/list");
    const names = body.result.tools.find((t: { name: string }) => t.name === "answer_business_question").inputSchema
      .properties.question.enum as string[];
    for (const name of names) {
      const r = await ask(name);
      expect(r.isError, name).toBeFalsy();
    }
  });

  it("refuses a question that isn't on the list, so the model can't send its own SQL", async () => {
    const r = await callToolAs(user, "answer_business_question", { question: "SELECT * FROM customers" });
    expect(r.isError).toBe(true);
  });

  it("refuses a limit above 20", async () => {
    const r = await ask("best_customers", 500);
    expect(r.isError).toBe(true);
  });
});

describe("compare_designs", () => {
  it("customer_cities: two cities for Bilal in the flat sheet, one in the new design", async () => {
    const r = await callToolAs(user, "compare_designs", { comparison: "customer_cities" });
    expect(tableRows(r.structuredContent!.flat)).toEqual([{ customer: "bilal.ahmed@example.com", cities: "Islamabad, Lahore" }]);
    expect(tableRows(r.structuredContent!.normalized)).toEqual([{ customer: "bilal.ahmed@example.com", cities: "Islamabad" }]);
    expect(r.content[0].text).toContain("stored once");
  });

  it("total_revenue: the flat sheet has to skip 4 crammed rows, the new design skips none", async () => {
    const r = await callToolAs(user, "compare_designs", { comparison: "total_revenue" });
    const [flat] = tableRows(r.structuredContent!.flat);
    const [normalized] = tableRows(r.structuredContent!.normalized);
    expect(flat.rows_skipped).toBe("4");
    expect(normalized.rows_skipped).toBe("0");
    expect(Number(flat.revenue)).toBeLessThan(Number(normalized.revenue));
  });
});

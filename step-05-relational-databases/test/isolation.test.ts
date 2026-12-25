// test/isolation.test.ts: each company sees only its own sales, and roles are enforced.
import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";
import { copyDemoInto } from "../scripts/copy-demo.mjs";
import { withDb } from "../src/db";
import { callToolAs, tableRows } from "./helpers/mcp";
import { signUpAndGetToken, type TestUser } from "./helpers/sign-in";

// Two people, each signed in for the first time, so each has their own company.
let ali: TestUser;
let sara: TestUser;
beforeAll(async () => {
  ali = await signUpAndGetToken("ali@example.com", "Ali");
  sara = await signUpAndGetToken("sara@example.com", "Sara");
  // Only Ali's company gets sales data. Sara's company has none.
  await withDb(env, (db) => copyDemoInto(db, ali.orgId));
});

describe("tenant isolation: sales", () => {
  it("Ali sees his company's sales", async () => {
    const r = await callToolAs(ali, "answer_business_question", { question: "average_order_value" });
    expect(tableRows(r.structuredContent!.result)[0].orders).toBe("147");
  });

  it("Sara sees none of them, for every question", async () => {
    for (const question of ["monthly_revenue", "best_customers", "top_products", "price_changes"]) {
      const r = await callToolAs(sara, "answer_business_question", { question });
      expect(tableRows(r.structuredContent!.result), question).toEqual([]);
      expect(r.content[0].text).not.toContain("Bilal");
    }
  });

  it("the model can't pick another company: an org_id argument is not accepted", async () => {
    const r = await callToolAs(sara, "answer_business_question", { question: "best_customers", org_id: ali.orgId });
    // Either refused as unknown input, or ignored. In both cases Sara still sees nothing of Ali's.
    expect(JSON.stringify(r)).not.toContain("Bilal");
  });
});

describe("roles: list_company_members", () => {
  it("lets an admin list the people in their own company only", async () => {
    // Put Sara into Ali's company as a member (as if Ali had invited her).
    await env.AUTH_DB.prepare(
      'INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt") VALUES (?, ?, ?, ?, ?)',
    )
      .bind(crypto.randomUUID(), ali.orgId, sara.userId, "member", Date.now())
      .run();

    const result = await callToolAs(ali, "list_company_members");
    expect(result.isError).toBeFalsy();
    const emails = (result.structuredContent!.members as { email: string }[]).map((m) => m.email).sort();
    expect(emails).toEqual(["ali@example.com", "sara@example.com"]);
  });

  it("refuses a member with a clear 403-style error", async () => {
    // Demote Sara in her own company. Her token didn't change: the role is read from D1 each time.
    await env.AUTH_DB.prepare('UPDATE "member" SET "role" = ? WHERE "organizationId" = ? AND "userId" = ?')
      .bind("member", sara.orgId, sara.userId)
      .run();

    const result = await callToolAs(sara, "list_company_members");
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("403 Forbidden");
    expect(result.content[0].text).toContain('your role is "member"');
  });
});

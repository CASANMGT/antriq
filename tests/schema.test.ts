import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Queryable } from "@/lib/db";
import { applySchema, SCHEMA_STATEMENTS } from "@/lib/schema";

describe("schema initialization", () => {
  let db: PGlite;
  let query: Queryable["query"];
  let statements: string[];

  beforeEach(() => {
    db = new PGlite();
    statements = [];
    query = async <T>(text: string, params?: unknown[]): Promise<T[]> => {
      statements.push(text);
      const result = await db.query<T>(text, params);
      return result.rows;
    };
  });

  afterEach(async () => {
    await db.close();
  });

  it("does not repeat DDL when another cold instance uses the same schema", async () => {
    await applySchema({ query });
    await db.query("insert into brands (name, slug) values ('Live brand', 'live')");
    statements = [];

    await applySchema({ query });

    expect(statements.filter((text) => /^(create|alter|drop)\b/i.test(text))).toEqual([]);
    const brands = await db.query<{ name: string }>("select name from brands where slug = 'live'");
    expect(brands.rows).toEqual([{ name: "Live brand" }]);
  });

  it("applies changed schema SQL instead of trusting an old marker", async () => {
    await applySchema({ query });
    const statement = "create table schema_regression_probe (id integer primary key)";
    SCHEMA_STATEMENTS.push(statement);
    try {
      await applySchema({ query });
      await db.query("insert into schema_regression_probe values (1)");
      statements = [];
      await applySchema({ query });
      expect(statements.some((text) => text === statement)).toBe(false);
    } finally {
      SCHEMA_STATEMENTS.pop();
    }
  });

  it("retries an incomplete schema application without marking it complete", async () => {
    const failing: Queryable = {
      query: async <T>(text: string, params?: unknown[]): Promise<T[]> => {
        if (text === SCHEMA_STATEMENTS.at(-1)) throw new Error("migration interrupted");
        return query<T>(text, params);
      },
    };
    await expect(applySchema(failing)).rejects.toThrow("migration interrupted");
    statements = [];
    await applySchema({ query });
    expect(statements.some((text) => text === SCHEMA_STATEMENTS.at(-1))).toBe(true);
    statements = [];
    await applySchema({ query });
    expect(statements.some((text) => text === SCHEMA_STATEMENTS.at(-1))).toBe(false);
  });
});

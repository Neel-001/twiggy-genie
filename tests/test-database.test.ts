import assert from "node:assert/strict";
import { test } from "node:test";
import { testDatabaseUrl } from "../scripts/test-database.ts";

test("integration database guard requires a dedicated, unambiguous loopback target", () => {
  const url = "postgresql://test@127.0.0.1:5432/twiggy_genie_test";
  assert.equal(testDatabaseUrl({ TEST_DATABASE_URL: url }), url);
  for (const invalid of [
    undefined,
    "postgresql://test@127.0.0.1:5432/twiggy_genie",
    "postgresql://test@example.com:5432/twiggy_genie_test",
    url + "?host=example.com",
  ]) {
    assert.throws(
      () => testDatabaseUrl({ TEST_DATABASE_URL: invalid }),
      /dedicated/,
    );
  }
  assert.throws(
    () => testDatabaseUrl({ TEST_DATABASE_URL: url, DATABASE_URL: url }),
    /distinct/,
  );
});

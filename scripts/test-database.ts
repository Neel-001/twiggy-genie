export const TEST_DATABASE_NAME = "twiggy_genie_test";

export function testDatabaseUrl(env: NodeJS.ProcessEnv) {
  const connectionString = env.TEST_DATABASE_URL;
  const url = URL.parse(connectionString ?? "");
  if (
    !connectionString ||
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "[::1]"].includes(url.hostname) ||
    url.pathname !== `/${TEST_DATABASE_NAME}` ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "TEST_DATABASE_URL must use a loopback IP and the dedicated twiggy_genie_test database, with no query parameters.",
    );
  }
  const appUrl = URL.parse(env.DATABASE_URL ?? "");
  if (appUrl && decodeURIComponent(appUrl.pathname) === url.pathname) {
    throw new Error(
      "The integration test database must be distinct from DATABASE_URL.",
    );
  }
  return connectionString;
}

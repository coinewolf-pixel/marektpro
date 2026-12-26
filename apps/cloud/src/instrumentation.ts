export async function register() {
  const { assertProductionDatabase } = await import("./lib/db-mode");
  assertProductionDatabase();
}

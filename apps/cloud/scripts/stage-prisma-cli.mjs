#!/usr/bin/env node
/**
 * Copy the Prisma CLI runtime tree into destRoot/node_modules.
 * The slim Next.js standalone runner does not include node_modules/.bin
 * or @prisma/config's dependencies (c12, effect, ...), so migrate deploy
 * must invoke `node .../prisma/build/index.js` with this tree present.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const destRoot = path.resolve(process.argv[2] || "/prisma-cli");
const appRoot = path.resolve(process.argv[3] || process.cwd());

function resolvePackageDir(name, fromDir) {
  const req = createRequire(path.join(fromDir, "package.json"));
  try {
    return path.dirname(req.resolve(`${name}/package.json`));
  } catch {
    try {
      const entry = req.resolve(name);
      let dir = path.dirname(entry);
      while (dir !== path.dirname(dir)) {
        const pkgPath = path.join(dir, "package.json");
        if (fs.existsSync(pkgPath)) {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
          if (pkg.name === name) return dir;
        }
        dir = path.dirname(dir);
      }
    } catch {
      // fall through
    }
  }
  throw new Error(`Cannot resolve Prisma CLI dependency "${name}" from ${fromDir}`);
}

function collect(name, fromDir, seen) {
  const dir = resolvePackageDir(name, fromDir);
  const real = fs.realpathSync(dir);
  if (seen.has(real)) return;
  seen.add(real);
  const pkg = JSON.parse(fs.readFileSync(path.join(real, "package.json"), "utf8"));
  const deps = { ...(pkg.dependencies || {}), ...(pkg.optionalDependencies || {}) };
  for (const dep of Object.keys(deps)) {
    try {
      collect(dep, real, seen);
    } catch (err) {
      if (pkg.optionalDependencies && dep in pkg.optionalDependencies) continue;
      throw err;
    }
  }
}

const seen = new Set();
collect("prisma", appRoot, seen);
collect("@prisma/client", appRoot, seen);

const destModules = path.join(destRoot, "node_modules");
fs.mkdirSync(destModules, { recursive: true });

for (const real of seen) {
  const pkg = JSON.parse(fs.readFileSync(path.join(real, "package.json"), "utf8"));
  const dest = path.join(destModules, pkg.name);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.cpSync(real, dest, { recursive: true, dereference: true });
}

const generatedClient = path.join(appRoot, "node_modules", ".prisma");
if (!fs.existsSync(generatedClient)) {
  throw new Error(`Generated Prisma Client missing at ${generatedClient}`);
}
fs.cpSync(generatedClient, path.join(destModules, ".prisma"), {
  recursive: true,
  dereference: true,
});

const enginesDir = path.join(destModules, "@prisma", "engines");
const engineFiles = fs.existsSync(enginesDir) ? fs.readdirSync(enginesDir) : [];
const hasSchemaEngine = engineFiles.some((f) => f.startsWith("schema-engine"));
const hasQueryEngine = engineFiles.some((f) => f.includes("query_engine") || f.includes("query-engine"));
if (!hasSchemaEngine) {
  throw new Error(
    `Prisma schema engine binary missing in ${enginesDir}. Run prisma generate before staging.`
  );
}

const copied = [...seen]
  .map((real) => JSON.parse(fs.readFileSync(path.join(real, "package.json"), "utf8")).name)
  .sort();
console.log(`Staged Prisma CLI runtime (${copied.length} packages) into ${destRoot}`);
console.log(copied.join("\n"));
if (!hasQueryEngine) {
  console.warn(
    "Query engine library was not found next to the schema engine; client engines may live under .prisma"
  );
}

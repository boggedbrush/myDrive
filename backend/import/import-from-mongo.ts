/**
 * Imports the data of a myDrive 4.x installation (MongoDB) into the
 * PostgreSQL database this version uses. Run once, with the server stopped.
 *
 *   npm run import:mongo -- --mongo-url mongodb://user:pass@host:27017/mydrive
 *   npm run import:mongo -- --mongo-url ... --dry-run   (convert and report only)
 *   npm run import:mongo -- --mongo-url ... --verify    (compare, write nothing)
 *
 * Exit codes: 0 done; 1 failed (nothing written), or --verify found
 * differences; 2 wrong usage; 3 --verify found no difference, but source
 * records that cannot be imported were left out (see --skip-invalid).
 *
 * Options:
 *   --mongo-url <url>     the 4.x MONGODB_URL (default: $MONGODB_URL)
 *   --mongo-tls-ca <file> CA bundle for a TLS connection to MongoDB
 *   --dry-run             read and convert everything, write nothing
 *   --verify              compare MongoDB with PostgreSQL, write nothing
 *   --skip-invalid        import what can be imported, leave out (and list)
 *                         records that cannot be (by default nothing is
 *                         written if there is any)
 *   --report <file>       write every warning and error to a JSON file
 *
 * The PostgreSQL database is the one the server uses (DATABASE_URL or the
 * PG* variables, read from the environment and the same env file as the
 * server). Its schema is created or updated first. The import refuses to
 * write into a database that already holds data.
 */
import fs from "fs";
import getEnvVariables from "../enviroment/get-env-variables";
import { closePool, getPool } from "../db/postgres/pool";
import { describeDatabase, prepareDatabase, waitForDatabase } from "../db/postgres/startup";
import { importDocuments, ImportResult, verifyExitCode, verifyImport, VERIFY_EXIT } from "./importer";
import { ImportReport, Issue } from "./convert";
import { openMongoSource } from "./mongo-source";

const USAGE =
  "usage: import-from-mongo --mongo-url <url> [--dry-run | --verify] [--skip-invalid] [--mongo-tls-ca <file>] [--report <file>]";

interface Args {
  mongoUrl?: string;
  tlsCA?: string;
  dryRun: boolean;
  verify: boolean;
  skipInvalid: boolean;
  reportFile?: string;
}

const parseArgs = (argv: string[]): Args => {
  const args: Args = { dryRun: false, verify: false, skipInvalid: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${arg} needs a value`);
      return v;
    };
    if (arg === "--mongo-url") args.mongoUrl = value();
    else if (arg === "--mongo-tls-ca") args.tlsCA = value();
    else if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--verify") args.verify = true;
    else if (arg === "--skip-invalid") args.skipInvalid = true;
    else if (arg === "--report") args.reportFile = value();
    else throw new Error(`unknown option ${arg}`);
  }
  if (args.dryRun && args.verify) throw new Error("--dry-run and --verify cannot be combined");
  return args;
};

const MAX_LISTED = 100;

const printIssues = (title: string, issues: Issue[]) => {
  if (!issues.length) return;
  console.log(`\n${title} (${issues.length}):`);
  for (const issue of issues.slice(0, MAX_LISTED)) {
    console.log(`  ${issue.collection} ${issue.id}: ${issue.message}`);
  }
  if (issues.length > MAX_LISTED) {
    console.log(`  ... and ${issues.length - MAX_LISTED} more (use --report <file> for all)`);
  }
};

const printReport = (report: ImportReport) => {
  printIssues("Repaired while importing", report.warnings);
  printIssues("Cannot be imported", report.errors);
};

const printCounts = (label: string, result: Pick<ImportResult, "imported">) => {
  const c = result.imported;
  console.log(
    `${label}: ${c.users} users (${c.refreshTokens} sessions, ${c.videoTokens} video tokens), ` +
      `${c.folders} folders, ${c.files} files, ${c.thumbnails} thumbnails`
  );
};

const writeReport = (file: string | undefined, content: unknown) => {
  if (!file) return;
  fs.writeFileSync(file, JSON.stringify(content, null, 2));
  console.log(`Full report written to ${file}`);
};

const main = async () => {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error((error as Error).message);
    console.error(USAGE);
    return 2;
  }
  getEnvVariables();
  // The tool reads and compares whole tables: the server's statement and
  // idle time limits are off unless set explicitly.
  process.env.DATABASE_STATEMENT_TIMEOUT_SECONDS ||= "0";
  process.env.DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_SECONDS ||= "0";
  const mongoUrl = args.mongoUrl || process.env.MONGODB_URL;
  if (!mongoUrl) {
    console.error("No MongoDB URL: pass --mongo-url or set MONGODB_URL.");
    console.error(USAGE);
    return 2;
  }

  const source = await openMongoSource(mongoUrl, { tlsCAFile: args.tlsCA });
  try {
    const chunks = await source.gridfsChunks();
    if (chunks > 0) {
      console.log(
        `Note: MongoDB holds ${chunks} GridFS chunk documents (DB_TYPE=mongo storage). ` +
          "This version stores file data only on disk or S3; files kept in GridFS are not imported."
      );
    }

    if (args.verify) {
      await waitForDatabase();
      const result = await verifyImport(getPool(), source, { log: console.log });
      console.log(`Source ${source.description} -> PostgreSQL ${describeDatabase()}`);
      console.log("Expected rows:", result.expected);
      console.log("Rows in PostgreSQL:", result.target);
      printReport(result.report);
      const code = verifyExitCode(result);
      if (code === VERIFY_EXIT.identical) {
        console.log("\nVerified: PostgreSQL holds exactly the imported data.");
      } else if (code === VERIFY_EXIT.skipped) {
        console.log(
          `\nNo difference to what the import writes, but ${result.skipped} source record(s) ` +
            "cannot be imported and are not in PostgreSQL (listed above under \"Cannot be imported\"). " +
            `Exit code ${VERIFY_EXIT.skipped}.`
        );
      } else {
        console.log(`\n${result.mismatchCount} difference(s):`);
        for (const m of result.mismatches) console.log(`  ${m}`);
        if (result.mismatchCount > result.mismatches.length) {
          console.log(`  ... and ${result.mismatchCount - result.mismatches.length} more`);
        }
        console.log(
          "(Differences are expected once the server has been used after the import, e.g. new sessions.)"
        );
      }
      writeReport(args.reportFile, result);
      return code;
    }

    if (args.dryRun) {
      const result = await importDocuments(getPool(), source, { dryRun: true, log: console.log });
      printReport(result.report);
      printCounts("\nDry run, nothing written. Would import", result);
      writeReport(args.reportFile, result);
      return result.report.errors.length && !args.skipInvalid ? 1 : 0;
    }

    await prepareDatabase();
    try {
      const result = await importDocuments(getPool(), source, {
        skipInvalid: args.skipInvalid,
        log: console.log,
      });
      printReport(result.report);
      printCounts(`\nImported into ${describeDatabase()}`, result);
      for (const warning of result.warnings) console.log(`Warning: ${warning}`);
      writeReport(args.reportFile, result);
      console.log("Run again with --verify to compare the two databases.");
      return 0;
    } catch (error) {
      const result = (error as { result?: ImportResult }).result;
      if (result) {
        printReport(result.report);
        writeReport(args.reportFile, result);
      }
      throw error;
    }
  } finally {
    await source.close();
    await closePool();
  }
};

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`\nImport failed: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
);

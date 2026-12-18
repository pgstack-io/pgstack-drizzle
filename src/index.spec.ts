import fs from "fs";
import path from "path";
import {
  withPgStack,
  currentPgStackContext,
  setPgStackContext,
  mergePgStackContext,
  pgStackExpressMiddleware,
  pgStackTRPCMiddleware,
} from "./index";
import { generateMigration } from "./commands/generateMigration";

const runQuery = (sql: string) => {
  class Session {
    prepareQuery(query: { sql: string }) {
      return query.sql;
    }
  }
  const drizzle = withPgStack({ session: new Session() });
  return (drizzle.session as any).prepareQuery({ sql }) as string;
};

const withContext = <T>(context: any, fn: () => T): T =>
  globalThis.PGSTACK_ASYNC_LOCAL_STORAGE.run(context, fn);

describe("withPgStack", () => {
  const context = { userId: 1, endpoint: "/todo" };
  const comment = `/*PgStack ${JSON.stringify(context)} PgStack*/`;

  it.each([
    'INSERT INTO "todos" ("task") VALUES ($1)',
    'UPDATE "todos" SET "task" = $1 WHERE "id" = $2',
    'DELETE FROM "todos" WHERE "id" = $1',
  ])("appends the context comment to %s", (sql) => {
    expect(withContext(context, () => runQuery(sql))).toBe(`${sql} ${comment}`);
  });

  it("does not modify SELECT queries", () => {
    const sql = 'SELECT "id" FROM "todos"';
    expect(withContext(context, () => runQuery(sql))).toBe(sql);
  });

  it("does not modify queries without a context", () => {
    const sql = 'INSERT INTO "todos" ("task") VALUES ($1)';
    expect(runQuery(sql)).toBe(sql);
  });

  it("does not append the comment twice", () => {
    const sql = `INSERT INTO "todos" ("task") VALUES ($1) ${comment}`;
    expect(withContext(context, () => runQuery(sql))).toBe(sql);
  });

  it("skips contexts exceeding the maximum size", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const sql = 'INSERT INTO "todos" ("task") VALUES ($1)';
    const result = withContext({ big: "x".repeat(1000001) }, () => runQuery(sql));
    expect(result).toBe(sql);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("context helpers", () => {
  it("sets and merges the context", async () => {
    await withContext({}, async () => {
      setPgStackContext({ a: 1 });
      mergePgStackContext({ b: 2 });
      expect(currentPgStackContext()).toEqual({ a: 1, b: 2 });
    });
  });
});

describe("middlewares", () => {
  it("runs the Express next callback inside the context", () => {
    let seen: any;
    const middleware = pgStackExpressMiddleware((req: any) => ({ url: req.url }));
    middleware({ url: "/todo" } as any, {} as any, () => {
      seen = currentPgStackContext();
    });
    expect(seen).toEqual({ url: "/todo" });
    expect(currentPgStackContext()).toBeUndefined();
  });

  it("runs the tRPC next callback inside the context", async () => {
    const middleware = pgStackTRPCMiddleware((opts: any) => ({ user: opts.ctx.user }));
    const result = await middleware({
      ctx: { user: 7 },
      next: async () => currentPgStackContext(),
    });
    expect(result).toEqual({ user: 7 });
  });
});

describe("generateMigration", () => {
  const tmpRoot = path.join(__dirname, "..", "tmp");

  afterAll(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("writes the trigger SQL to the requested path", async () => {
    fs.mkdirSync(tmpRoot, { recursive: true });
    const dir = fs.mkdtempSync(path.join(tmpRoot, "migration-"));
    const file = path.join(path.relative(process.cwd(), dir), "0001_pgstack.sql");

    await generateMigration({ path: file });

    const sql = fs.readFileSync(path.join(process.cwd(), file), "utf8");
    expect(sql).toContain("pgstack_set_context");
    expect(sql).toContain("CREATE");
    expect(sql).toContain("TRIGGER");
  });
});

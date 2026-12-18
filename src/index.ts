import { AsyncLocalStorage } from "node:async_hooks";
import { Request, Response, NextFunction } from "express";

declare global {
  var PGSTACK_ASYNC_LOCAL_STORAGE: AsyncLocalStorage<any>;
}
if (!globalThis.PGSTACK_ASYNC_LOCAL_STORAGE) {
  globalThis.PGSTACK_ASYNC_LOCAL_STORAGE = new AsyncLocalStorage();
}

const MAX_CONTEXT_SIZE = 1000000 // ~ 1MB

export const withPgStack = <T>(drizzle: T): T => {
  const { session } = drizzle as any;
  const proto = Object.getPrototypeOf(session)

  proto.prepareQuery = new Proxy(proto.prepareQuery, {
    apply(target, thisArg, args) {
      const sql = args[0]?.sql
      const writeOperationsRegex = /(INSERT|UPDATE|DELETE)\s/gi;
      const context = currentPgStackContext();

      if (context && sql && writeOperationsRegex.test(sql) && !sql.endsWith('Bemi*/') && !sql.endsWith('PgStack*/')) {
        const contextComment = `/*PgStack ${JSON.stringify(context)} PgStack*/`
        if (contextComment.length <= MAX_CONTEXT_SIZE) {
          args[0].sql = `${sql} ${contextComment}`;
          if (process.env.PGSTACK_DEBUG) console.log(`>>[PgStack] ${args[0].sql}`);
        } else {
          console.warn('[PgStack] Context size exceeds maximum limit.');
        }
      }

      return Reflect.apply(target, thisArg, args);
    },
  });

  return drizzle;
}

export const currentPgStackContext = () => {
  return globalThis.PGSTACK_ASYNC_LOCAL_STORAGE.getStore();
}

export const setPgStackContext = (context: any) => {
  globalThis.PGSTACK_ASYNC_LOCAL_STORAGE.enterWith(context);
}

export const mergePgStackContext = (context: any) => {
  const currentContext = currentPgStackContext() || {};
  setPgStackContext({ ...currentContext, ...context });
}

// Express.js
export const pgStackExpressMiddleware = (callback: (req: Request) => any) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    const context = callback(req);

    globalThis.PGSTACK_ASYNC_LOCAL_STORAGE.run(context, () => {
      next();
    });
  };
};

// tRPC
export const pgStackTRPCMiddleware = (callback: (opts: any) => any) => {
  return (opts: any) => {
    const context = callback(opts);
    return globalThis.PGSTACK_ASYNC_LOCAL_STORAGE.run(context, () => {
      return opts.next();
    });
  }
}

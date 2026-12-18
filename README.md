<div align="center">
  <a href="https://pgstack.io">
  </a>

  <p align="center">
    <a href="https://pgstack.io">Website</a>
    ·
    <a href="https://pgstack.io/docs">Docs</a>
    ·
    <a href="https://github.com/pgstack-io/pgstack-drizzle-example">Example</a>
    ·
    <a href="https://github.com/pgstack-io/pgstack-drizzle/issues/new">Report Bug</a>
    ·
    <a href="https://github.com/pgstack-io/pgstack-drizzle/issues/new">Request Feature</a>
    ·
    <a href="https://discord.gg/mXeZ6w2tGf">Discord</a>
  </p>
</div>

# PgStack Drizzle

[PgStack](https://pgstack.io) plugs into [Drizzle](https://github.com/drizzle-team/drizzle-orm) and your existing PostgreSQL database to track data changes automatically. It unlocks robust context-aware audit trails and time travel querying inside your application.

Designed with simplicity and non-invasiveness in mind, PgStack doesn't require any alterations to your existing database structure. It operates in the background, empowering you with data change tracking features.

This library is an optional Drizzle integration, enabling you to pass application-specific context when performing database changes. This can include context such as the 'where' (API endpoint, worker, etc.), 'who' (user, cron job, etc.), and 'how' behind a change, thereby enriching the information captured by PgStack.

## Contents

- [Highlights](#highlights)
- [Use cases](#use-cases)
- [Quickstart](#quickstart)
- [Architecture overview](#architecture-overview)
- [License](#license)

## Highlights

- Automatic and secure database change tracking with application-specific context in a structured form
- 100% reliability in capturing data changes, even if executed through direct SQL outside the application
- High performance without affecting code runtime execution and database workload
- Easy-to-use without changing table structures and rewriting the code
- Time travel querying and ability to easily group and filter changes
- Scalability with an automatically provisioned cloud infrastructure
- Full ownership of your data

See [an example repo](https://github.com/pgstack-io/pgstack-drizzle-example) for Drizzle that automatically tracks all changes.

## Use cases

There's a wide range of use cases that PgStack is built for! The tech was initially built as a compliance engineering system for fintech that supported $15B worth of assets under management, but has since been extracted into a general-purpose utility. Some use cases include:

- **Audit Trails:** Use logs for compliance purposes or surface them to customer support and external customers.
- **Change Reversion:** Revert changes made by a user or rollback all data changes within an API request.
- **Time Travel:** Retrieve historical data without implementing event sourcing.
- **Troubleshooting:** Identify the root cause of application issues.
- **Distributed Tracing:** Track changes across distributed systems.
- **Testing:** Rollback or roll-forward to different application test states.
- **Analyzing Trends:** Gain insights into historical trends and changes for informed decision-making.

## Quickstart

Install the NPM package

```sh
npm install @pgstack-io/drizzle
```

Wrap your Drizzle instance and add an [Express](https://expressjs.com/) middleware to pass application context with automatically tracked database changes

```ts
import { withPgStack, pgStackExpressMiddleware } from "@pgstack-io/drizzle";
import express, { Request } from "express";

const db = withPgStack(drizzle(process.env.DATABASE_URL!));

const app = express();

app.use(
  // Customizable context
  pgStackExpressMiddleware((req: Request) => ({
    userId: req.user?.id,
    endpoint: req.url,
    params: req.body,
  }))
);
```

Make database changes and make sure they're all stored in the `audit.changes` table of your PgStack database

```
psql [PGSTACK_DB_URL] -c 'SELECT "primary_key", "table", "operation", "before", "after", "context", "committed_at" FROM audit.changes;'

 primary_key | table | operation |                       before                       |                        after                        |                              context                              |      committed_at
-------------+-------+-----------+----------------------------------------------------+-----------------------------------------------------+-------------------------------------------------------------------+------------------------
 26          | todos | CREATE    | {}                                                 | {"id": 26, "task": "Sleep", "is_completed": false}  | {"userId": 1, "endpoint": "/todo", "params": {"task": "Sleep"}}   | 2023-12-11 17:09:09+00
 27          | todos | CREATE    | {}                                                 | {"id": 27, "task": "Eat", "is_completed": false}    | {"userId": 1, "endpoint": "/todo", "params": {"task": "Eat"}}     | 2023-12-11 17:09:11+00
 28          | todos | CREATE    | {}                                                 | {"id": 28, "task": "Repeat", "is_completed": false} | {"userId": 1, "endpoint": "/todo", "params": {"task": "Repeat"}}  | 2023-12-11 17:09:13+00
 26          | todos | UPDATE    | {"id": 26, "task": "Sleep", "is_completed": false} | {"id": 26, "task": "Sleep", "is_completed": true}   | {"userId": 1, "endpoint": "/todo/complete", "params": {"id": 26}} | 2023-12-11 17:09:15+00
 27          | todos | DELETE    | {"id": 27, "task": "Eat", "is_completed": false}   | {}                                                  | {"userId": 1, "endpoint": "/todo/27", "params": {}}               | 2023-12-11 17:09:18+00
```

Check out our [Drizzle docs](https://pgstack.io/docs/audit/orms/drizzle) for more details.

When upgrading an existing installation, add and apply a new setup migration before deploying the updated package. The migration replaces existing Bemi context triggers with PgStack triggers.

## Architecture overview

PgStack is designed to be lightweight and secure. It takes a practical approach to achieving the benefits of event sourcing without requiring rearchitecting existing code, switching to highly specialized databases, or using unnecessary git-like abstractions on top of databases. We want your system to work the way it already does with your existing database to allow keeping things as simple as possible.

PgStack plugs into both the database and application levels, ensuring 100% reliability and a comprehensive understanding of every change.

On the database level, PgStack securely connects to PostgreSQL's [Write-Ahead Log](https://www.postgresql.org/docs/current/wal-intro.html)'s and implements change data capture. This allows tracking even the changes that get triggered via direct SQL.

On the application level, this package automatically passes application context to the replication logs to enhance the low-level database changes. For example, information about a user who made a change, an API endpoint where the change was triggered, a worker name that automatically triggered database changes, etc.

PgStack workers then stitch the low-level data with the application context and store this information in a structured easily queryable format.

The cloud solution includes worker ingesters, queues for fault tolerance, and a serverless PostgreSQL.

## License

Distributed under the terms of the [LGPL-3.0 License](LICENSE).
If you need to modify and distribute the code, please release it to contribute back to the open-source community.

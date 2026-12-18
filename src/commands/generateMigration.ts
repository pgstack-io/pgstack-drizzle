import fs from "fs";
import path from "path";

export const generateMigration = async (options: { path: string }) => {
  const migrationFilePath = path.join(process.cwd(), options.path);

  fs.writeFileSync(migrationFilePath, `DO $pgstack_install$
DECLARE
  legacy_tables oid[];
  legacy_trigger record;
  legacy_schema text;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('pgstack:context-trigger-setup'));

  IF EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger AS installed
    JOIN pg_catalog.pg_proc AS handler ON handler.oid = installed.tgfoid
    WHERE handler.proname = '_bemi_row_trigger_func'
      AND NOT installed.tgisinternal AND (installed.tgtype & 1) = 1
      AND (installed.tgenabled <> 'O' OR installed.tgtype <> 31
           OR installed.tgqual IS NOT NULL OR installed.tgattr::text <> '')
  ) THEN
    RAISE EXCEPTION 'Customize the PgStack migration for modified Bemi triggers before applying it';
  END IF;

  SELECT array_agg(DISTINCT installed.tgrelid) INTO legacy_tables
  FROM pg_catalog.pg_trigger AS installed
  JOIN pg_catalog.pg_proc AS handler ON handler.oid = installed.tgfoid
  WHERE handler.proname = '_bemi_row_trigger_func'
    AND NOT installed.tgisinternal AND (installed.tgtype & 1) = 1;

  DROP EVENT TRIGGER IF EXISTS _bemi_create_table_trigger;

  -- Drop parent triggers only once. PostgreSQL removes their partition clones.
  FOR legacy_trigger IN
    SELECT namespace.nspname, relation.relname, installed.tgname
    FROM pg_catalog.pg_trigger AS installed
    JOIN pg_catalog.pg_proc AS handler ON handler.oid = installed.tgfoid
    JOIN pg_catalog.pg_class AS relation ON relation.oid = installed.tgrelid
    JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = relation.relnamespace
    WHERE handler.proname = '_bemi_row_trigger_func'
      AND NOT installed.tgisinternal AND installed.tgparentid = 0 AND (installed.tgtype & 1) = 1
  LOOP
    EXECUTE pg_catalog.format('DROP TRIGGER %I ON %I.%I',
      legacy_trigger.tgname, legacy_trigger.nspname, legacy_trigger.relname);
  END LOOP;

  -- Removing the old setup procedure prevents reinstalling legacy triggers.
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_trigger AS installed
    JOIN pg_catalog.pg_proc AS handler ON handler.oid = installed.tgfoid
    WHERE handler.proname IN ('_bemi_row_trigger_func', '_bemi_pass_sb_context_func')
  ) AND (
    pg_catalog.to_regprocedure('public.bemi_set_context(text)') IS NULL
    OR pg_catalog.to_regprocedure('public.pgstack_set_context(text)') IS NOT NULL
  ) THEN
    FOR legacy_schema IN
      SELECT namespace.nspname
      FROM pg_catalog.pg_proc AS legacy
      JOIN pg_catalog.pg_namespace AS namespace ON namespace.oid = legacy.pronamespace
      WHERE legacy.proname = '_bemi_create_triggers'
        AND legacy.prokind = 'p' AND legacy.pronargs = 0
    LOOP
      EXECUTE pg_catalog.format('DROP PROCEDURE %I._bemi_create_triggers()', legacy_schema);
    END LOOP;
  END IF;

  CREATE OR REPLACE FUNCTION public._pgstack_row_trigger_func()
    RETURNS TRIGGER
  AS $$
  DECLARE
    metadata TEXT;
  BEGIN
    IF strpos(current_query(), '/*PgStack ') > 0
        AND (strpos(current_query(), '/*Bemi ') = 0
             OR strpos(current_query(), '/*PgStack ') < strpos(current_query(), '/*Bemi ')) THEN
      metadata := split_part(split_part(current_query(), '/*PgStack ', 2), ' PgStack*/', 1);
    ELSE
      metadata := split_part(split_part(current_query(), '/*Bemi ', 2), ' Bemi*/', 1);
    END IF;
    IF metadata <> '' THEN
      PERFORM pg_logical_emit_message(true, '_pgstack', metadata);
    END IF;

    IF TG_LEVEL = 'STATEMENT' THEN
      RETURN NULL;
    END IF;
    IF (TG_OP = 'DELETE') THEN
      RETURN OLD;
    ELSE
      RETURN NEW;
    END IF;
  END;
  $$ LANGUAGE plpgsql SET search_path = pg_catalog;

  CREATE OR REPLACE PROCEDURE public._pgstack_orm_create_triggers(previous_tables oid[])
  LANGUAGE plpgsql SET search_path = pg_catalog AS $procedure$
  DECLARE
    target record;
  BEGIN
    FOR target IN
      SELECT relation.oid, namespace.nspname AS schemaname, relation.relname AS tablename,
        relation.relispartition AS is_partition
      FROM pg_class AS relation
      JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
      WHERE ((namespace.nspname NOT IN ('information_schema', 'pg_catalog')
              AND namespace.nspname NOT LIKE 'pg_toast%' AND namespace.nspname NOT LIKE 'pg_temp_%')
             OR relation.oid = ANY(previous_tables))
        AND relation.relkind IN ('r', 'p')
      ORDER BY (SELECT count(*) FROM pg_partition_ancestors(relation.oid)), relation.oid
    LOOP
      BEGIN
        -- A parent trigger may already have attached a trigger to this partition.
        IF NOT EXISTS (
          SELECT 1
          FROM pg_trigger AS installed
          JOIN pg_proc AS handler ON handler.oid = installed.tgfoid
          WHERE (installed.tgtype & 1) = 1
            AND handler.proname IN ('_pgstack_row_trigger_func', '_bemi_row_trigger_func')
            AND (installed.tgrelid = target.oid OR installed.tgrelid IN (
              SELECT relid FROM pg_partition_tree(target.oid)
            ))
        ) THEN
          EXECUTE format(
            'CREATE TRIGGER _pgstack_context_row
             BEFORE INSERT OR UPDATE OR DELETE ON %I.%I FOR EACH ROW
             EXECUTE FUNCTION public._pgstack_row_trigger_func()',
            target.schemaname, target.tablename
          );
        END IF;
        -- Statement triggers are not cloned to partitions, so only cover non-partition tables.
        IF NOT target.is_partition AND NOT EXISTS (
          SELECT 1 FROM pg_trigger WHERE tgrelid = target.oid AND tgname = '_pgstack_context_truncate'
        ) THEN
          EXECUTE format(
            'CREATE TRIGGER _pgstack_context_truncate
             BEFORE TRUNCATE ON %I.%I FOR EACH STATEMENT
             EXECUTE FUNCTION public._pgstack_row_trigger_func()',
            target.schemaname, target.tablename
          );
        END IF;
      EXCEPTION WHEN insufficient_privilege OR wrong_object_type OR lock_not_available OR undefined_table OR duplicate_object THEN
        RAISE NOTICE 'Cannot install PgStack context trigger on %.%: %', target.schemaname, target.tablename, SQLERRM;
      END;
    END LOOP;
  END;
  $procedure$;

  CALL public._pgstack_orm_create_triggers(legacy_tables);

  CREATE OR REPLACE FUNCTION public._pgstack_orm_create_table_trigger_func()
  RETURNS event_trigger
  LANGUAGE plpgsql SET search_path = pg_catalog AS $event$
  BEGIN
    CALL public._pgstack_orm_create_triggers(NULL);
  END;
  $event$;

  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_event_trigger WHERE evtname = '_pgstack_orm_create_table_trigger') THEN
      CREATE EVENT TRIGGER _pgstack_orm_create_table_trigger
        ON ddl_command_end WHEN TAG IN ('CREATE TABLE')
        EXECUTE FUNCTION public._pgstack_orm_create_table_trigger_func();
    END IF;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE NOTICE 'Call public._pgstack_orm_create_triggers() after adding new tables.';
  END;
END;
$pgstack_install$;
`);

  console.log(`Migration generated in ${migrationFilePath}`);
};

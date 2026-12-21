-- Azure SQL Database: service accounts are contained database users (no server logins, no USE).
-- Replaces init/00_database.sql when MIGRATE_TARGET=azure. Passwords arrive as sqlcmd variables
-- from Key Vault through the db-migrate Container Apps job; re-running rotates them.
IF SCHEMA_ID(N'ops')   IS NULL EXEC (N'CREATE SCHEMA ops');
GO
IF SCHEMA_ID(N'load')  IS NULL EXEC (N'CREATE SCHEMA load');
GO
IF SCHEMA_ID(N'stage') IS NULL EXEC (N'CREATE SCHEMA stage');
GO
IF SCHEMA_ID(N'mart')  IS NULL EXEC (N'CREATE SCHEMA mart');
GO
IF SCHEMA_ID(N'audit') IS NULL EXEC (N'CREATE SCHEMA audit');
GO

IF USER_ID(N'rv_api') IS NULL
    CREATE USER rv_api WITH PASSWORD = N'$(RV_API_DB_PASSWORD)';
ELSE
    ALTER USER rv_api WITH PASSWORD = N'$(RV_API_DB_PASSWORD)';
GO
IF USER_ID(N'rv_pipeline') IS NULL
    CREATE USER rv_pipeline WITH PASSWORD = N'$(RV_PIPELINE_DB_PASSWORD)';
ELSE
    ALTER USER rv_pipeline WITH PASSWORD = N'$(RV_PIPELINE_DB_PASSWORD)';
GO
IF USER_ID(N'rv_dbt') IS NULL
    CREATE USER rv_dbt WITH PASSWORD = N'$(RV_DBT_DB_PASSWORD)';
ELSE
    ALTER USER rv_dbt WITH PASSWORD = N'$(RV_DBT_DB_PASSWORD)';
GO
IF USER_ID(N'rv_notifier') IS NULL
    CREATE USER rv_notifier WITH PASSWORD = N'$(RV_NOTIFIER_DB_PASSWORD)';
ELSE
    ALTER USER rv_notifier WITH PASSWORD = N'$(RV_NOTIFIER_DB_PASSWORD)';
GO

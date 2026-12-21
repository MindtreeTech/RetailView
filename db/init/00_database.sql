-- RetailView local database (stand-in for Azure SQL read models + Snowflake marts).
-- Run by the db-init container with sqlcmd: variables are passed with -v.
IF DB_ID(N'RetailView') IS NULL
BEGIN
    CREATE DATABASE RetailView;
END
GO
ALTER DATABASE RetailView SET READ_COMMITTED_SNAPSHOT ON WITH ROLLBACK IMMEDIATE;
GO
USE RetailView;
GO
IF SCHEMA_ID(N'ops')   IS NULL EXEC (N'CREATE SCHEMA ops');    -- Azure SQL operational read models
GO
IF SCHEMA_ID(N'load')  IS NULL EXEC (N'CREATE SCHEMA load');   -- pipeline staging for MERGE into ops
GO
IF SCHEMA_ID(N'stage') IS NULL EXEC (N'CREATE SCHEMA stage');  -- Snowflake RAW stand-in (Gold publish)
GO
IF SCHEMA_ID(N'mart')  IS NULL EXEC (N'CREATE SCHEMA mart');   -- Snowflake ANALYTICS stand-in (dbt)
GO
IF SCHEMA_ID(N'audit') IS NULL EXEC (N'CREATE SCHEMA audit');  -- protected audit logs
GO

-- Service logins (least privilege). Passwords come from sqlcmd variables.
IF SUSER_ID(N'rv_api') IS NULL      CREATE LOGIN rv_api      WITH PASSWORD = N'$(RV_API_DB_PASSWORD)', CHECK_POLICY = OFF;
IF SUSER_ID(N'rv_pipeline') IS NULL CREATE LOGIN rv_pipeline WITH PASSWORD = N'$(RV_PIPELINE_DB_PASSWORD)', CHECK_POLICY = OFF;
IF SUSER_ID(N'rv_dbt') IS NULL      CREATE LOGIN rv_dbt      WITH PASSWORD = N'$(RV_DBT_DB_PASSWORD)', CHECK_POLICY = OFF;
IF SUSER_ID(N'rv_notifier') IS NULL CREATE LOGIN rv_notifier WITH PASSWORD = N'$(RV_NOTIFIER_DB_PASSWORD)', CHECK_POLICY = OFF;
GO
IF USER_ID(N'rv_api') IS NULL      CREATE USER rv_api      FOR LOGIN rv_api;
IF USER_ID(N'rv_pipeline') IS NULL CREATE USER rv_pipeline FOR LOGIN rv_pipeline;
IF USER_ID(N'rv_dbt') IS NULL      CREATE USER rv_dbt      FOR LOGIN rv_dbt;
IF USER_ID(N'rv_notifier') IS NULL CREATE USER rv_notifier FOR LOGIN rv_notifier;
GO

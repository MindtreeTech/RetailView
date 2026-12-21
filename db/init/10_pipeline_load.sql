-- Pipeline-owned objects: stage (Snowflake RAW stand-in) tables, load staging tables and
-- generic publish procedures. Idempotent: safe to run on every start.
USE RetailView;
GO

-- ====================================================================== stage (dbt sources)
IF OBJECT_ID(N'stage.location') IS NULL
CREATE TABLE stage.location (
    location_id INT NOT NULL PRIMARY KEY, location_name NVARCHAR(100) NOT NULL, location_type VARCHAR(10) NOT NULL,
    region VARCHAR(10) NOT NULL, format VARCHAR(20) NULL, is_pilot BIT NOT NULL, is_legacy_pos BIT NOT NULL);
GO
IF OBJECT_ID(N'stage.supplier') IS NULL
CREATE TABLE stage.supplier (supplier_id VARCHAR(10) NOT NULL PRIMARY KEY, supplier_name NVARCHAR(100) NOT NULL, category NVARCHAR(50) NOT NULL);
GO
IF OBJECT_ID(N'stage.promotion') IS NULL
CREATE TABLE stage.promotion (
    promotion_id VARCHAR(20) NOT NULL PRIMARY KEY, promotion_name NVARCHAR(100) NOT NULL,
    start_date DATE NOT NULL, end_date DATE NOT NULL, discount_pct DECIMAL(9,4) NOT NULL);
GO
IF OBJECT_ID(N'stage.product') IS NULL
CREATE TABLE stage.product (
    product_id VARCHAR(20) NOT NULL, product_name NVARCHAR(150) NOT NULL, category NVARCHAR(50) NOT NULL,
    subcategory NVARCHAR(50) NULL, brand NVARCHAR(50) NULL, supplier_id VARCHAR(10) NULL,
    unit_cost DECIMAL(18,2) NULL, unit_price DECIMAL(18,2) NULL,
    valid_from DATETIME2(3) NOT NULL, valid_to DATETIME2(3) NOT NULL, is_current BIT NOT NULL,
    CONSTRAINT pk_stage_product PRIMARY KEY (product_id, valid_from));
GO
IF OBJECT_ID(N'stage.sales_line') IS NULL
CREATE TABLE stage.sales_line (
    sale_id VARCHAR(40) NOT NULL, transaction_id VARCHAR(40) NOT NULL, line_no INT NOT NULL,
    event_time DATETIME2(3) NOT NULL, sales_date DATE NOT NULL, location_id INT NOT NULL, channel VARCHAR(10) NOT NULL,
    product_id VARCHAR(20) NOT NULL, customer_token VARCHAR(64) NULL, quantity INT NOT NULL,
    net_amount DECIMAL(18,2) NOT NULL, cost_amount DECIMAL(18,2) NOT NULL, is_return BIT NOT NULL, promotion_id VARCHAR(20) NULL,
    CONSTRAINT pk_stage_sales_line PRIMARY KEY (sale_id, line_no));
GO
IF OBJECT_ID(N'stage.stock_daily') IS NULL
CREATE TABLE stage.stock_daily (
    snapshot_date DATE NOT NULL, product_id VARCHAR(20) NOT NULL, location_id INT NOT NULL,
    on_hand INT NOT NULL, on_order INT NOT NULL, expected_to_stock BIT NOT NULL, is_available BIT NOT NULL,
    CONSTRAINT pk_stage_stock_daily PRIMARY KEY (snapshot_date, product_id, location_id));
GO
IF OBJECT_ID(N'stage.purchase_order_line') IS NULL
CREATE TABLE stage.purchase_order_line (
    po_number VARCHAR(20) NOT NULL, po_line INT NOT NULL, supplier_id VARCHAR(10) NOT NULL, product_id VARCHAR(20) NOT NULL,
    location_id INT NOT NULL, ordered_qty INT NOT NULL, received_qty INT NOT NULL, order_date DATE NOT NULL,
    due_date DATE NOT NULL, received_date DATE NULL, status VARCHAR(10) NOT NULL,
    CONSTRAINT pk_stage_po_line PRIMARY KEY (po_number, po_line));
GO
IF OBJECT_ID(N'stage.supplier_delivery') IS NULL
CREATE TABLE stage.supplier_delivery (
    delivery_id VARCHAR(20) NOT NULL PRIMARY KEY, po_number VARCHAR(20) NOT NULL, po_line INT NOT NULL,
    supplier_id VARCHAR(10) NOT NULL, product_id VARCHAR(20) NOT NULL, location_id INT NOT NULL,
    ordered_qty INT NOT NULL, delivered_qty INT NOT NULL, due_date DATE NOT NULL, delivered_date DATE NOT NULL,
    quality_return_qty INT NOT NULL);
GO
IF OBJECT_ID(N'stage.customer_token') IS NULL
CREATE TABLE stage.customer_token (
    customer_token VARCHAR(64) NOT NULL PRIMARY KEY, match_method VARCHAR(15) NOT NULL, match_confidence DECIMAL(5,4) NOT NULL,
    consent_marketing BIT NOT NULL, consent_matching BIT NOT NULL, consent_updated_at DATETIME2(3) NULL,
    home_state VARCHAR(10) NULL, joined_date DATE NULL);
GO
IF OBJECT_ID(N'stage.customer_txn') IS NULL
CREATE TABLE stage.customer_txn (
    customer_token VARCHAR(64) NOT NULL, transaction_id VARCHAR(40) NOT NULL, txn_date DATE NOT NULL,
    location_id INT NOT NULL, channel VARCHAR(10) NOT NULL, category NVARCHAR(50) NOT NULL, net_amount DECIMAL(18,2) NOT NULL,
    CONSTRAINT pk_stage_customer_txn PRIMARY KEY (transaction_id, category));
GO

-- ====================================================================== load tables (truncated by each publish)
-- Mirrors of their targets without audit columns. Spark writes with mode=overwrite, truncate=true.
IF OBJECT_ID(N'load.location') IS NULL
    SELECT TOP 0 location_id, location_name, location_type, region, format, is_pilot, is_legacy_pos INTO load.location FROM ops.location;
IF OBJECT_ID(N'load.supplier') IS NULL
    SELECT TOP 0 supplier_id, supplier_name, category INTO load.supplier FROM ops.supplier;
IF OBJECT_ID(N'load.product') IS NULL
    SELECT TOP 0 product_id, product_name, category, subcategory, supplier_id, unit_cost, unit_price INTO load.product FROM ops.product;
IF OBJECT_ID(N'load.purchase_order') IS NULL
    SELECT TOP 0 po_number, po_line, supplier_id, product_id, location_id, ordered_qty, received_qty, order_date, due_date, received_date, status
    INTO load.purchase_order FROM ops.purchase_order;
IF OBJECT_ID(N'load.supplier_summary') IS NULL
    SELECT TOP 0 supplier_id, supplier_name, category, fill_rate, on_time_rate, avg_lead_time_days, quality_return_rate, open_pos, late_pos,
           status, period_start, period_end INTO load.supplier_summary FROM ops.supplier_summary;
IF OBJECT_ID(N'load.sales_summary') IS NULL
    SELECT TOP 0 location_id, category, channel, sales_hour, net_sales, cost_of_goods, units, transactions INTO load.sales_summary FROM ops.sales_summary;
IF OBJECT_ID(N'load.sales_daily_stream') IS NULL
    SELECT TOP 0 location_id, category, channel, sales_date, net_sales, cost_of_goods, units, transactions, source INTO load.sales_daily_stream FROM ops.sales_daily;
IF OBJECT_ID(N'load.sales_daily_eod') IS NULL
    SELECT TOP 0 location_id, category, channel, sales_date, net_sales, cost_of_goods, units, transactions, source INTO load.sales_daily_eod FROM ops.sales_daily;
IF OBJECT_ID(N'load.location_daily_stream') IS NULL
    SELECT TOP 0 location_id, sales_date, net_sales, transactions, visitors, source INTO load.location_daily_stream FROM ops.location_daily;
IF OBJECT_ID(N'load.location_daily_eod') IS NULL
    SELECT TOP 0 location_id, sales_date, net_sales, transactions, visitors, source INTO load.location_daily_eod FROM ops.location_daily;
IF OBJECT_ID(N'load.stock_position_stream') IS NULL
    SELECT TOP 0 product_id, location_id, on_hand, on_order, next_receipt_date, avg_daily_sales_28d, days_of_cover, expected_to_stock,
           low_confidence, unit_cost, last_movement_at INTO load.stock_position_stream FROM ops.stock_position;
IF OBJECT_ID(N'load.stock_position_batch') IS NULL
    SELECT TOP 0 product_id, location_id, on_hand, on_order, next_receipt_date, avg_daily_sales_28d, days_of_cover, expected_to_stock,
           low_confidence, unit_cost, last_movement_at INTO load.stock_position_batch FROM ops.stock_position;
IF OBJECT_ID(N'load.data_freshness') IS NULL
    SELECT TOP 0 source, location_id, last_event_at, last_loaded_at, delay_minutes, is_delayed INTO load.data_freshness FROM ops.data_freshness;
GO
IF OBJECT_ID(N'load.stage_location') IS NULL          SELECT TOP 0 * INTO load.stage_location FROM stage.location;
IF OBJECT_ID(N'load.stage_supplier') IS NULL          SELECT TOP 0 * INTO load.stage_supplier FROM stage.supplier;
IF OBJECT_ID(N'load.stage_promotion') IS NULL         SELECT TOP 0 * INTO load.stage_promotion FROM stage.promotion;
IF OBJECT_ID(N'load.stage_product') IS NULL           SELECT TOP 0 * INTO load.stage_product FROM stage.product;
IF OBJECT_ID(N'load.stage_sales_line') IS NULL        SELECT TOP 0 * INTO load.stage_sales_line FROM stage.sales_line;
IF OBJECT_ID(N'load.stage_stock_daily') IS NULL       SELECT TOP 0 * INTO load.stage_stock_daily FROM stage.stock_daily;
IF OBJECT_ID(N'load.stage_purchase_order_line') IS NULL SELECT TOP 0 * INTO load.stage_purchase_order_line FROM stage.purchase_order_line;
IF OBJECT_ID(N'load.stage_supplier_delivery') IS NULL SELECT TOP 0 * INTO load.stage_supplier_delivery FROM stage.supplier_delivery;
IF OBJECT_ID(N'load.stage_customer_token') IS NULL    SELECT TOP 0 * INTO load.stage_customer_token FROM stage.customer_token;
IF OBJECT_ID(N'load.stage_customer_txn') IS NULL      SELECT TOP 0 * INTO load.stage_customer_txn FROM stage.customer_txn;
GO
IF OBJECT_ID(N'load.stock_alert_change') IS NULL
CREATE TABLE load.stock_alert_change (
    op                 VARCHAR(10)   NOT NULL,      -- INSERT | UPDATE | CLOSE
    alert_id           BIGINT        NULL,          -- UPDATE / CLOSE
    alert_key          VARCHAR(80)   NOT NULL,
    product_id         VARCHAR(20)   NOT NULL,
    location_id        INT           NOT NULL,
    issue              VARCHAR(20)   NOT NULL,
    priority           TINYINT       NOT NULL,
    on_hand            INT           NOT NULL,
    days_left          DECIMAL(18,2) NULL,
    incoming_qty       INT           NULL,
    incoming_date      DATE          NULL,
    action_type        VARCHAR(20)   NOT NULL,
    suggested_action   NVARCHAR(200) NOT NULL,
    source_location_id INT           NULL,
    po_number          VARCHAR(20)   NULL,
    overstock_value    DECIMAL(18,2) NULL,
    status_reason      NVARCHAR(400) NULL
);
GO

-- ====================================================================== generic publish procedures
-- Replace the whole target with the load table, in one transaction (readers never see an empty table).
CREATE OR ALTER PROCEDURE load.usp_replace
    @target_schema SYSNAME, @target_table SYSNAME, @source_table SYSNAME
AS
BEGIN
    SET NOCOUNT ON; SET XACT_ABORT ON;
    DECLARE @src NVARCHAR(300) = N'load.' + QUOTENAME(@source_table);
    DECLARE @tgt NVARCHAR(300) = QUOTENAME(@target_schema) + N'.' + QUOTENAME(@target_table);
    DECLARE @cols NVARCHAR(MAX) =
        (SELECT STRING_AGG(CAST(QUOTENAME(c.name) AS NVARCHAR(MAX)), N',') WITHIN GROUP (ORDER BY c.column_id)
         FROM sys.columns c WHERE c.object_id = OBJECT_ID(@src));
    IF @cols IS NULL OR OBJECT_ID(@tgt) IS NULL THROW 50001, N'usp_replace: unknown source or target table', 1;
    DECLARE @sql NVARCHAR(MAX) =
        N'BEGIN TRAN; DELETE FROM ' + @tgt + N'; INSERT INTO ' + @tgt + N' (' + @cols + N') SELECT ' + @cols + N' FROM ' + @src + N'; COMMIT;';
    EXEC sys.sp_executesql @sql;
END
GO

-- Upsert by key columns. @matched_condition is an optional extra predicate on t./s. (code-defined, not user input).
CREATE OR ALTER PROCEDURE load.usp_upsert
    @target_schema SYSNAME, @target_table SYSNAME, @source_table SYSNAME,
    @key_columns NVARCHAR(400), @matched_condition NVARCHAR(400) = NULL
AS
BEGIN
    SET NOCOUNT ON; SET XACT_ABORT ON;
    DECLARE @src NVARCHAR(300) = N'load.' + QUOTENAME(@source_table);
    DECLARE @tgt NVARCHAR(300) = QUOTENAME(@target_schema) + N'.' + QUOTENAME(@target_table);
    IF OBJECT_ID(@src) IS NULL OR OBJECT_ID(@tgt) IS NULL THROW 50002, N'usp_upsert: unknown source or target table', 1;

    DECLARE @keys TABLE (name SYSNAME PRIMARY KEY);
    INSERT INTO @keys SELECT LTRIM(RTRIM(value)) FROM STRING_SPLIT(@key_columns, N',');

    DECLARE @on NVARCHAR(MAX) = (SELECT STRING_AGG(CAST(N't.' + QUOTENAME(name) + N' = s.' + QUOTENAME(name) AS NVARCHAR(MAX)), N' AND ') FROM @keys);
    DECLARE @cols NVARCHAR(MAX), @vals NVARCHAR(MAX), @set NVARCHAR(MAX);
    SELECT @cols = STRING_AGG(CAST(QUOTENAME(c.name) AS NVARCHAR(MAX)), N',') WITHIN GROUP (ORDER BY c.column_id),
           @vals = STRING_AGG(CAST(N's.' + QUOTENAME(c.name) AS NVARCHAR(MAX)), N',') WITHIN GROUP (ORDER BY c.column_id)
    FROM sys.columns c WHERE c.object_id = OBJECT_ID(@src);
    SELECT @set = STRING_AGG(CAST(N't.' + QUOTENAME(c.name) + N' = s.' + QUOTENAME(c.name) AS NVARCHAR(MAX)), N',') WITHIN GROUP (ORDER BY c.column_id)
    FROM sys.columns c WHERE c.object_id = OBJECT_ID(@src) AND c.name NOT IN (SELECT name FROM @keys);
    IF COL_LENGTH(@tgt, 'updated_at') IS NOT NULL
        SET @set = CONCAT(@set, CASE WHEN @set IS NULL THEN N'' ELSE N',' END, N't.updated_at = SYSUTCDATETIME()');

    DECLARE @sql NVARCHAR(MAX) =
        N'MERGE ' + @tgt + N' WITH (HOLDLOCK) AS t USING ' + @src + N' AS s ON ' + @on +
        CASE WHEN @set IS NULL THEN N'' ELSE
            N' WHEN MATCHED' + CASE WHEN @matched_condition IS NULL THEN N'' ELSE N' AND (' + @matched_condition + N')' END +
            N' THEN UPDATE SET ' + @set END +
        N' WHEN NOT MATCHED BY TARGET THEN INSERT (' + @cols + N') VALUES (' + @vals + N');';
    EXEC sys.sp_executesql @sql;
END
GO

-- Append rows whose key does not exist yet (idempotent incremental publish).
CREATE OR ALTER PROCEDURE load.usp_append_new
    @target_schema SYSNAME, @target_table SYSNAME, @source_table SYSNAME, @key_columns NVARCHAR(400)
AS
BEGIN
    SET NOCOUNT ON; SET XACT_ABORT ON;
    DECLARE @src NVARCHAR(300) = N'load.' + QUOTENAME(@source_table);
    DECLARE @tgt NVARCHAR(300) = QUOTENAME(@target_schema) + N'.' + QUOTENAME(@target_table);
    IF OBJECT_ID(@src) IS NULL OR OBJECT_ID(@tgt) IS NULL THROW 50003, N'usp_append_new: unknown source or target table', 1;
    DECLARE @on NVARCHAR(MAX) =
        (SELECT STRING_AGG(CAST(N't.' + QUOTENAME(LTRIM(RTRIM(value))) + N' = s.' + QUOTENAME(LTRIM(RTRIM(value))) AS NVARCHAR(MAX)), N' AND ')
         FROM STRING_SPLIT(@key_columns, N','));
    DECLARE @cols NVARCHAR(MAX) =
        (SELECT STRING_AGG(CAST(QUOTENAME(c.name) AS NVARCHAR(MAX)), N',') WITHIN GROUP (ORDER BY c.column_id)
         FROM sys.columns c WHERE c.object_id = OBJECT_ID(@src));
    DECLARE @sql NVARCHAR(MAX) =
        N'INSERT INTO ' + @tgt + N' (' + @cols + N') SELECT ' + @cols + N' FROM ' + @src + N' AS s WHERE NOT EXISTS (SELECT 1 FROM ' + @tgt + N' AS t WHERE ' + @on + N');';
    EXEC sys.sp_executesql @sql;
END
GO

-- Apply the stock alert job's changes. Only OPEN alerts are updated or closed, so a decision a user
-- made between the job's read and this call is never overwritten.
CREATE OR ALTER PROCEDURE load.usp_apply_stock_alerts
AS
BEGIN
    SET NOCOUNT ON; SET XACT_ABORT ON;
    BEGIN TRAN;

    UPDATE a SET
        priority = c.priority, on_hand = c.on_hand, days_left = c.days_left, incoming_qty = c.incoming_qty,
        incoming_date = c.incoming_date, action_type = c.action_type, suggested_action = c.suggested_action,
        source_location_id = c.source_location_id, po_number = c.po_number, overstock_value = c.overstock_value,
        updated_at = SYSUTCDATETIME()
    FROM ops.stock_alert a JOIN load.stock_alert_change c ON c.alert_id = a.alert_id
    WHERE c.op = 'UPDATE' AND a.status = 'OPEN';

    UPDATE a SET status = 'CLOSED', status_reason = COALESCE(c.status_reason, N'Condition cleared'), updated_at = SYSUTCDATETIME()
    FROM ops.stock_alert a JOIN load.stock_alert_change c ON c.alert_id = a.alert_id
    WHERE c.op = 'CLOSE' AND a.status = 'OPEN';

    INSERT INTO ops.stock_alert (alert_key, product_id, location_id, issue, priority, on_hand, days_left, incoming_qty, incoming_date,
                                 action_type, suggested_action, source_location_id, po_number, overstock_value, status)
    SELECT c.alert_key, c.product_id, c.location_id, c.issue, c.priority, c.on_hand, c.days_left, c.incoming_qty, c.incoming_date,
           c.action_type, c.suggested_action, c.source_location_id, c.po_number, c.overstock_value, 'OPEN'
    FROM load.stock_alert_change c
    WHERE c.op = 'INSERT'
      AND NOT EXISTS (SELECT 1 FROM ops.stock_alert a WHERE a.alert_key = c.alert_key AND a.status IN ('OPEN','ACCEPTED'));

    COMMIT;
END
GO

-- Keep the hourly read model to a rolling window.
CREATE OR ALTER PROCEDURE load.usp_purge_sales_summary @keep_days INT = 8
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM ops.sales_summary WHERE sales_hour < DATEADD(DAY, -@keep_days, SYSUTCDATETIME());
END
GO

-- stage tables are owned by dbo; dbt reads them, the pipeline replaces them through the procedures above.
GRANT SELECT ON SCHEMA::stage TO rv_dbt;
GRANT SELECT, INSERT, UPDATE, DELETE, ALTER ON SCHEMA::load TO rv_pipeline;
GRANT EXECUTE ON SCHEMA::load TO rv_pipeline;
GO

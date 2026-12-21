-- RetailView operational read models (Azure SQL in production).
-- All timestamps are UTC. Local stack uses the UTC date as the business date.
USE RetailView;
GO

-- ---------------------------------------------------------------- reference
IF OBJECT_ID(N'ops.location') IS NULL
CREATE TABLE ops.location (
    location_id    INT            NOT NULL PRIMARY KEY,   -- stores 101.., online 900, DCs 950..
    location_name  NVARCHAR(100)  NOT NULL,
    location_type  VARCHAR(10)    NOT NULL,               -- STORE | ONLINE | DC
    region         VARCHAR(10)    NOT NULL,               -- NSW, VIC, QLD, WA, SA, TAS, ACT, NATIONAL
    format         VARCHAR(20)    NULL,                   -- SUPERSTORE | STANDARD | COMPACT | ONLINE | DC
    is_pilot       BIT            NOT NULL DEFAULT 0,
    is_legacy_pos  BIT            NOT NULL DEFAULT 0,     -- sends files instead of events
    updated_at     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF OBJECT_ID(N'ops.supplier') IS NULL
CREATE TABLE ops.supplier (
    supplier_id    VARCHAR(10)    NOT NULL PRIMARY KEY,   -- SUP001
    supplier_name  NVARCHAR(100)  NOT NULL,
    category       NVARCHAR(50)   NOT NULL,
    updated_at     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF OBJECT_ID(N'ops.product') IS NULL
CREATE TABLE ops.product (
    product_id     VARCHAR(20)    NOT NULL PRIMARY KEY,   -- P000001; 'UNKNOWN' member exists
    product_name   NVARCHAR(150)  NOT NULL,
    category       NVARCHAR(50)   NOT NULL,
    subcategory    NVARCHAR(50)   NULL,
    supplier_id    VARCHAR(10)    NULL,
    unit_cost      DECIMAL(18,2)  NULL,
    unit_price     DECIMAL(18,2)  NULL,
    updated_at     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF OBJECT_ID(N'ops.measure_target') IS NULL
CREATE TABLE ops.measure_target (
    measure        VARCHAR(40)    NOT NULL PRIMARY KEY,   -- gross_margin, availability, fill_rate, on_time_delivery
    target         DECIMAL(9,4)   NOT NULL,
    updated_at     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ---------------------------------------------------------------- sales
IF OBJECT_ID(N'ops.sales_summary') IS NULL
CREATE TABLE ops.sales_summary (                           -- hourly, rolling recent days, from streaming Gold
    location_id    INT            NOT NULL,
    category       NVARCHAR(50)   NOT NULL,
    channel        VARCHAR(10)    NOT NULL,               -- STORE | ONLINE
    sales_hour     DATETIME2(0)   NOT NULL,               -- UTC hour bucket
    net_sales      DECIMAL(18,2)  NOT NULL,
    cost_of_goods  DECIMAL(18,2)  NOT NULL,
    units          INT            NOT NULL,
    transactions   INT            NOT NULL,
    updated_at     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT pk_sales_summary PRIMARY KEY (location_id, category, channel, sales_hour)
);
GO
IF OBJECT_ID(N'ops.sales_daily') IS NULL
CREATE TABLE ops.sales_daily (                             -- daily history (EOD files) + today (streaming)
    location_id    INT            NOT NULL,
    category       NVARCHAR(50)   NOT NULL,
    channel        VARCHAR(10)    NOT NULL,
    sales_date     DATE           NOT NULL,
    net_sales      DECIMAL(18,2)  NOT NULL,
    cost_of_goods  DECIMAL(18,2)  NOT NULL,
    units          INT            NOT NULL,
    transactions   INT            NOT NULL,               -- category-level transaction counts (a basket can span categories)
    source         VARCHAR(10)    NOT NULL,               -- EOD | STREAM
    updated_at     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT pk_sales_daily PRIMARY KEY (location_id, category, channel, sales_date)
);
GO
IF OBJECT_ID(N'ops.location_daily') IS NULL
CREATE TABLE ops.location_daily (                          -- location-level daily totals (true basket and conversion)
    location_id    INT            NOT NULL,
    sales_date     DATE           NOT NULL,
    net_sales      DECIMAL(18,2)  NOT NULL,
    transactions   INT            NOT NULL,               -- distinct baskets
    visitors       INT            NULL,                   -- store footfall / online sessions
    source         VARCHAR(10)    NOT NULL,               -- EOD | STREAM
    updated_at     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT pk_location_daily PRIMARY KEY (location_id, sales_date)
);
GO

-- ---------------------------------------------------------------- stock
IF OBJECT_ID(N'ops.stock_position') IS NULL
CREATE TABLE ops.stock_position (
    product_id            VARCHAR(20)   NOT NULL,
    location_id           INT           NOT NULL,
    on_hand               INT           NOT NULL,
    on_order              INT           NOT NULL DEFAULT 0,
    next_receipt_date     DATE          NULL,
    avg_daily_sales_28d   DECIMAL(18,4) NOT NULL DEFAULT 0,
    days_of_cover         DECIMAL(18,2) NULL,             -- NULL when no sales in 28 days
    expected_to_stock     BIT           NOT NULL DEFAULT 1, -- ranged at this location
    low_confidence        BIT           NOT NULL DEFAULT 0, -- movements disagree with last count
    unit_cost             DECIMAL(18,2) NULL,
    last_movement_at      DATETIME2(3)  NULL,
    updated_at            DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT pk_stock_position PRIMARY KEY (product_id, location_id)
);
GO
IF OBJECT_ID(N'ops.stock_alert') IS NULL
CREATE TABLE ops.stock_alert (
    alert_id            BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    alert_key           VARCHAR(80)   NOT NULL,            -- product_id|location_id|issue
    product_id          VARCHAR(20)   NOT NULL,
    location_id         INT           NOT NULL,
    issue               VARCHAR(20)   NOT NULL,            -- OUT_OF_STOCK | STOCK_OUT_RISK | LOW | OVERSTOCK
    priority            TINYINT       NOT NULL,            -- 1 = highest
    on_hand             INT           NOT NULL,
    days_left           DECIMAL(18,2) NULL,
    incoming_qty        INT           NULL,
    incoming_date       DATE          NULL,
    action_type         VARCHAR(20)   NOT NULL,            -- TRANSFER | EXPEDITE_PO | REALLOCATE | NO_ACTION | REVIEW_MARKDOWN
    suggested_action    NVARCHAR(200) NOT NULL,            -- e.g. 'Transfer 40 from Sydney DC'
    source_location_id  INT           NULL,
    po_number           VARCHAR(20)   NULL,
    overstock_value     DECIMAL(18,2) NULL,
    status              VARCHAR(12)   NOT NULL DEFAULT 'OPEN', -- OPEN | ACCEPTED | DISMISSED | DONE | CLOSED
    status_reason       NVARCHAR(400) NULL,                -- kept when closed
    decided_by          NVARCHAR(100) NULL,
    decided_at          DATETIME2(3)  NULL,
    notified_at         DATETIME2(3)  NULL,
    created_at          DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    updated_at          DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'ux_stock_alert_active_key')
    CREATE UNIQUE INDEX ux_stock_alert_active_key ON ops.stock_alert(alert_key) WHERE status IN ('OPEN','ACCEPTED');
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'ix_stock_alert_location')
    CREATE INDEX ix_stock_alert_location ON ops.stock_alert(location_id, status, priority);
GO

-- ---------------------------------------------------------------- suppliers
IF OBJECT_ID(N'ops.purchase_order') IS NULL
CREATE TABLE ops.purchase_order (
    po_number      VARCHAR(20)   NOT NULL,
    po_line        INT           NOT NULL,
    supplier_id    VARCHAR(10)   NOT NULL,
    product_id     VARCHAR(20)   NOT NULL,
    location_id    INT           NOT NULL,
    ordered_qty    INT           NOT NULL,
    received_qty   INT           NOT NULL DEFAULT 0,
    order_date     DATE          NOT NULL,
    due_date       DATE          NOT NULL,
    received_date  DATE          NULL,
    status         VARCHAR(10)   NOT NULL,               -- OPEN | PARTIAL | RECEIVED | CANCELLED
    updated_at     DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT pk_purchase_order PRIMARY KEY (po_number, po_line)
);
GO
IF OBJECT_ID(N'ops.supplier_summary') IS NULL
CREATE TABLE ops.supplier_summary (                         -- calculated daily, rolling 90 days
    supplier_id          VARCHAR(10)   NOT NULL PRIMARY KEY,
    supplier_name        NVARCHAR(100) NOT NULL,
    category             NVARCHAR(50)  NOT NULL,
    fill_rate            DECIMAL(9,4)  NULL,               -- units received / units ordered
    on_time_rate         DECIMAL(9,4)  NULL,               -- deliveries on or before due date / deliveries
    avg_lead_time_days   DECIMAL(9,2)  NULL,
    quality_return_rate  DECIMAL(9,4)  NULL,               -- quality returns / units received
    open_pos             INT           NOT NULL DEFAULT 0,
    late_pos             INT           NOT NULL DEFAULT 0,
    status               VARCHAR(10)   NOT NULL,           -- PREFERRED | GOOD | WATCH | REVIEW
    period_start         DATE          NOT NULL,
    period_end           DATE          NOT NULL,
    updated_at           DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ---------------------------------------------------------------- access, quality, freshness
IF OBJECT_ID(N'ops.user_scope') IS NULL
CREATE TABLE ops.user_scope (                               -- synchronised from Entra ID groups in production
    user_id        NVARCHAR(100) NOT NULL,                  -- UPN
    display_name   NVARCHAR(100) NOT NULL,
    email          NVARCHAR(200) NOT NULL,
    role           VARCHAR(30)   NOT NULL,                  -- EXECUTIVE | REGIONAL_MANAGER | STORE_MANAGER | MERCHANDISER | MARKETING_ANALYST | SUPPLY_CHAIN_PLANNER | ADMIN
    scope_type     VARCHAR(10)   NOT NULL,                  -- ALL | REGION | STORE
    scope_value    VARCHAR(20)   NOT NULL DEFAULT '*',      -- region code or location_id
    updated_at     DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT pk_user_scope PRIMARY KEY (user_id, scope_type, scope_value)
);
GO
IF OBJECT_ID(N'ops.data_freshness') IS NULL
CREATE TABLE ops.data_freshness (
    source          VARCHAR(30)   NOT NULL,                 -- POS_SALES | ONLINE_SALES | STOCK | TRAFFIC | ERP | CRM | SUPPLIER
    location_id     INT           NOT NULL DEFAULT 0,       -- 0 = whole source
    last_event_at   DATETIME2(3)  NULL,
    last_loaded_at  DATETIME2(3)  NULL,
    delay_minutes   INT           NULL,
    is_delayed      BIT           NOT NULL DEFAULT 0,
    updated_at      DATETIME2(3)  NOT NULL DEFAULT SYSUTCDATETIME(),
    CONSTRAINT pk_data_freshness PRIMARY KEY (source, location_id)
);
GO
IF OBJECT_ID(N'ops.dq_result') IS NULL
CREATE TABLE ops.dq_result (
    dq_result_id   BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    run_id         VARCHAR(40)    NOT NULL,
    check_name     VARCHAR(60)    NOT NULL,                 -- sales_vs_pos_eod | valid_product | stock_reconciliation | consent | freshness
    entity         NVARCHAR(100)  NOT NULL,                 -- e.g. location:214
    status         VARCHAR(4)     NOT NULL,                 -- PASS | WARN | FAIL
    failed_count   INT            NOT NULL DEFAULT 0,
    details        NVARCHAR(1000) NULL,
    checked_at     DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'ix_dq_result_checked')
    CREATE INDEX ix_dq_result_checked ON ops.dq_result(checked_at DESC);
GO

-- ---------------------------------------------------------------- audit (protected)
IF OBJECT_ID(N'audit.event_log') IS NULL
CREATE TABLE audit.event_log (
    event_id     BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    event_time   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    user_id      NVARCHAR(100)  NOT NULL,
    action       VARCHAR(50)    NOT NULL,                   -- ALERT_DECISION | EXPORT | EXPORT_REQUEST | EXPORT_APPROVAL | CUSTOMER_VIEW
    entity       VARCHAR(50)    NOT NULL,
    entity_id    NVARCHAR(100)  NULL,
    details      NVARCHAR(2000) NULL                         -- JSON, never personal identifiers
);
GO
IF OBJECT_ID(N'audit.export_request') IS NULL
CREATE TABLE audit.export_request (
    request_id   BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    user_id      NVARCHAR(100)  NOT NULL,
    dataset      VARCHAR(40)    NOT NULL,
    reason       NVARCHAR(400)  NOT NULL,
    status       VARCHAR(10)    NOT NULL DEFAULT 'PENDING', -- PENDING | APPROVED | REJECTED | USED
    decided_by   NVARCHAR(100)  NULL,
    created_at   DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME(),
    decided_at   DATETIME2(3)   NULL
);
GO
IF OBJECT_ID(N'audit.export_log') IS NULL
CREATE TABLE audit.export_log (
    export_id    BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    user_id      NVARCHAR(100)  NOT NULL,
    dataset      VARCHAR(40)    NOT NULL,
    filters      NVARCHAR(1000) NULL,
    row_count    INT            NOT NULL,
    request_id   BIGINT         NULL,
    exported_at  DATETIME2(3)   NOT NULL DEFAULT SYSUTCDATETIME()
);
GO

-- ---------------------------------------------------------------- permissions
-- dbt owns mart (creates and drops its own relations). Ownership change drops grants, so do it first.
ALTER AUTHORIZATION ON SCHEMA::mart TO rv_dbt;
GRANT SELECT ON SCHEMA::ops  TO rv_api;
GRANT SELECT ON SCHEMA::mart TO rv_api;
GRANT UPDATE ON ops.stock_alert TO rv_api;                 -- alert decisions only
GRANT SELECT, INSERT ON SCHEMA::audit TO rv_api;
GRANT UPDATE ON audit.export_request TO rv_api;

GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::ops TO rv_pipeline;
GRANT SELECT, INSERT, UPDATE, DELETE, ALTER ON SCHEMA::load  TO rv_pipeline;
GRANT SELECT, INSERT, UPDATE, DELETE, ALTER ON SCHEMA::stage TO rv_pipeline;
GRANT EXECUTE ON SCHEMA::load TO rv_pipeline;
GRANT CREATE TABLE TO rv_pipeline;

GRANT SELECT ON SCHEMA::stage TO rv_dbt;
GRANT CREATE TABLE, CREATE VIEW TO rv_dbt;

GRANT SELECT ON ops.stock_alert TO rv_notifier;
GRANT UPDATE ON ops.stock_alert TO rv_notifier;
GRANT SELECT ON ops.location TO rv_notifier;
GRANT SELECT ON ops.product TO rv_notifier;
GRANT SELECT ON ops.user_scope TO rv_notifier;
GO

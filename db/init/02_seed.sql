-- Reference seed: measure targets and demo personas (stand-in for Entra ID group sync).
USE RetailView;
GO
MERGE ops.measure_target AS t
USING (VALUES
    ('gross_margin',      0.3800),
    ('availability',      0.9600),
    ('fill_rate',         0.9700),
    ('on_time_delivery',  0.9500)
) AS s(measure, target)
ON t.measure = s.measure
WHEN MATCHED THEN UPDATE SET target = s.target, updated_at = SYSUTCDATETIME()
WHEN NOT MATCHED THEN INSERT (measure, target) VALUES (s.measure, s.target);
GO
MERGE ops.user_scope AS t
USING (VALUES
    ('exec@retailview.local',       'Erin Executive',        'EXECUTIVE',            'ALL',    '*'),
    ('rm.nsw@retailview.local',     'Riley Regional (NSW)',  'REGIONAL_MANAGER',     'REGION', 'NSW'),
    ('rm.vic@retailview.local',     'Val Regional (VIC)',    'REGIONAL_MANAGER',     'REGION', 'VIC'),
    ('sm.101@retailview.local',     'Sam Store Manager 101', 'STORE_MANAGER',        'STORE',  '101'),
    ('merch@retailview.local',      'Morgan Merchandiser',   'MERCHANDISER',         'ALL',    '*'),
    ('marketing@retailview.local',  'Max Marketing',         'MARKETING_ANALYST',    'ALL',    '*'),
    ('planner@retailview.local',    'Pat Planner',           'SUPPLY_CHAIN_PLANNER', 'ALL',    '*'),
    ('admin@retailview.local',      'Alex Admin',            'ADMIN',                'ALL',    '*')
) AS s(user_id, display_name, role, scope_type, scope_value)
ON t.user_id = s.user_id AND t.scope_type = s.scope_type AND t.scope_value = s.scope_value
WHEN MATCHED THEN UPDATE SET display_name = s.display_name, role = s.role, email = s.user_id, updated_at = SYSUTCDATETIME()
WHEN NOT MATCHED THEN INSERT (user_id, display_name, email, role, scope_type, scope_value)
     VALUES (s.user_id, s.display_name, s.user_id, s.role, s.scope_type, s.scope_value);
GO

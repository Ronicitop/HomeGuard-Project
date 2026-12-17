BEGIN;

INSERT INTO public.hg_events (
id,
household_id,
camera_id,
rule_version_id,
source,
category,
event_type,
severity,
summary,
confidence,
occurred_at,
received_at,
status,
decisions,
evidence,
producer,
revision,
late
)
SELECT
gen_random_uuid(),
h.id,
NULL,
NULL,
'SIMULATED',
CASE (i % 4)
WHEN 0 THEN 'SECURITY'
WHEN 1 THEN 'MOVEMENT'
WHEN 2 THEN 'EMERGENCY'
ELSE 'SYSTEM'
END,
CASE (i % 4)
WHEN 0 THEN 'INTRUSION_TEST'
WHEN 1 THEN 'MOTION_DETECTED'
WHEN 2 THEN 'POSSIBLE_FALL'
ELSE 'HEARTBEAT_CHECK'
END,
CASE (i % 3)
WHEN 0 THEN 'INFO'
WHEN 1 THEN 'WARNING'
ELSE 'CRITICAL'
END,
format('Prueba de carga #%s en %s', i, h.name),
round((0.50 + ((i % 50) / 100.0))::numeric, 2)::double precision,
now() - (i || ' minutes')::interval,
now() - (i || ' minutes')::interval,
CASE (i % 4)
WHEN 0 THEN 'NEW'
WHEN 1 THEN 'ACKNOWLEDGED'
WHEN 2 THEN 'RESOLVED'
ELSE 'FALSE_POSITIVE'
END,
'{}'::jsonb,
jsonb_build_object('batch', 'load_test_1000', 'index', i),
jsonb_build_object('origin', 'sql_generate_series'),
1,
false
FROM generate_series(1, 1000) AS i
CROSS JOIN LATERAL (
SELECT id, name FROM public.hg_households ORDER BY id LIMIT 1
) AS h;

COMMIT;

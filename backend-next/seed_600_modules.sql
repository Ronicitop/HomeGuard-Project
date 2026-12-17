BEGIN;

DO $$
DECLARE
v_household_id uuid;
v_esp_device_id text;
v_conn_id uuid;
v_channel_id uuid;
v_cam_id integer;
v_inc_id uuid;
v_ev record;
v_idx integer := 0;
BEGIN
SELECT id INTO v_household_id
FROM public.hg_households
ORDER BY id
LIMIT 1;

IF v_household_id IS NULL THEN
RAISE EXCEPTION 'No existe ningun registro en public.hg_households';
END IF;

-- 1) 300 señales de sensores en hg_sensor_signals
INSERT INTO public.hg_sensor_signals (household_id, device_id, sensor_type, state, source, occurred_at)
SELECT
v_household_id,
'ESP32_CENTRAL_01',
CASE (i % 5)
  WHEN 0 THEN 'puerta'
  WHEN 1 THEN 'movimiento'
  WHEN 2 THEN 'humo'
  WHEN 3 THEN 'temperatura'
  ELSE 'agua'
END,
CASE (i % 5)
  WHEN 0 THEN CASE WHEN i % 10 = 0 THEN 'OPEN' ELSE 'CLOSED' END
  WHEN 1 THEN CASE WHEN i % 8 = 0 THEN 'MOTION_DETECTED' ELSE 'NORMAL' END
  WHEN 2 THEN CASE WHEN i % 15 = 0 THEN 'SMOKE_DETECTED' ELSE 'NORMAL' END
  WHEN 3 THEN CASE WHEN i % 12 = 0 THEN 'HIGH_TEMP' ELSE 'NORMAL' END
  ELSE CASE WHEN i % 14 = 0 THEN 'WATER_LEAK' ELSE 'NORMAL' END
END,
'SIMULATED',
now() - (i || ' minutes')::interval
FROM generate_series(1, 300) AS i;

-- 2) 150 lecturas eléctricas en consumoelectrico (asegurando dispositivoesp32 válido)
SELECT device_id INTO v_esp_device_id
FROM public.dispositivoesp32
ORDER BY device_id
LIMIT 1;

IF v_esp_device_id IS NULL THEN
v_esp_device_id := 'ESP32_DEMO_01';
INSERT INTO public.dispositivoesp32 (device_id, nombre, ubicacion, estado)
VALUES (v_esp_device_id, 'Nodo Energia Demo', 'Tablero Principal', 'ONLINE')
ON CONFLICT (device_id) DO NOTHING;
END IF;

INSERT INTO public.consumoelectrico (device_id, voltaje_v, corriente_a, potencia_w, energia_kwh, fecha_registro, source)
SELECT
v_esp_device_id,
round((218.0 + (i % 6) * 0.5)::numeric, 1)::real,
round((1.2 + (i % 10) * 0.35)::numeric, 2)::real,
round((260.0 + (i % 15) * 85.0)::numeric, 1)::real,
round((10.0 + i * 0.08)::numeric, 2)::real,
(now() - (i || ' minutes')::interval)::timestamp without time zone,
'LEGACY_UNVERIFIED'
FROM generate_series(1, 150) AS i;

-- 3) 4 cámaras en camara y 4 perfiles en perfilfacial
INSERT INTO public.camara (nombre, household_id, enabled, webcam_device_id, detection_settings, detection_revision)
VALUES
('Camara Entrada Principal (Demo)', v_household_id, true, 'cam-entrada-demo', '{"pets":true,"faces":true,"motion":true,"people":true,"posture":false}'::jsonb, 1),
('Camara Sala Estar (Demo)', v_household_id, true, 'cam-sala-demo', '{"pets":true,"faces":true,"motion":true,"people":true,"posture":true}'::jsonb, 1),
('Camara Patio Trasero (Demo)', v_household_id, false, 'cam-patio-demo', '{"pets":true,"faces":false,"motion":true,"people":true,"posture":false}'::jsonb, 1),
('Camara Cochera (Demo)', v_household_id, true, 'cam-cochera-demo', '{"pets":false,"faces":true,"motion":true,"people":true,"posture":false}'::jsonb, 1)
ON CONFLICT DO NOTHING;

SELECT id INTO v_cam_id
FROM public.camara
WHERE household_id = v_household_id
ORDER BY id
LIMIT 1;

INSERT INTO public.perfilfacial (nombre, modelo, descriptores, household_id)
VALUES
('Residente Principal (Demo)', 'facenet-local-v1', '{"batch":"demo_600_2026","role":"resident","samples":5}'::jsonb, v_household_id),
('Familiar Adulto Mayor (Demo)', 'facenet-local-v1', '{"batch":"demo_600_2026","role":"senior","samples":5}'::jsonb, v_household_id),
('Visitante Frecuente (Demo)', 'facenet-local-v1', '{"batch":"demo_600_2026","role":"guest","samples":3}'::jsonb, v_household_id),
('Tecnico Mantenimiento (Demo)', 'facenet-local-v1', '{"batch":"demo_600_2026","role":"service","samples":2}'::jsonb, v_household_id)
ON CONFLICT DO NOTHING;

-- 4) 100 muestras en hg_connection_samples (requiere conexión y canal)
SELECT id INTO v_conn_id
FROM public.hg_connections
WHERE household_id = v_household_id AND deleted_at IS NULL
ORDER BY created_at DESC
LIMIT 1;

IF v_conn_id IS NULL THEN
v_conn_id := gen_random_uuid();
INSERT INTO public.hg_connections (
  id, household_id, name, kind, transport, location, model, enabled, heartbeat_seconds, camera_id, packet_count
)
VALUES (
  v_conn_id, v_household_id, 'Gateway MQTT Demo', 'GATEWAY', 'MQTT', 'Sala Principal', 'ESP32-S3', true, 15, NULL, 100
);
END IF;

SELECT id INTO v_channel_id
FROM public.hg_connection_channels
WHERE household_id = v_household_id AND connection_id = v_conn_id
LIMIT 1;

IF v_channel_id IS NULL THEN
v_channel_id := gen_random_uuid();
INSERT INTO public.hg_connection_channels (id, household_id, connection_id, channel_key, direction, value_type)
VALUES (v_channel_id, v_household_id, v_conn_id, 'telemetry', 'INBOUND', 'JSON')
ON CONFLICT DO NOTHING;
SELECT id INTO v_channel_id FROM public.hg_connection_channels LIMIT 1;
END IF;

IF v_channel_id IS NOT NULL THEN
INSERT INTO public.hg_connection_samples (
  household_id, connection_id, channel_id, message_id, value, observed_at, received_at, late, source
)
SELECT
  v_household_id,
  v_conn_id,
  v_channel_id,
  gen_random_uuid(),
  jsonb_build_object('batch', 'demo_600_2026', 'sample', i, 'temp_c', 23.5 + (i % 5) * 0.4, 'rssi', -55 - (i % 15)),
  now() - (i || ' minutes')::interval,
  now() - (i || ' minutes')::interval,
  false,
  'LIVE'
FROM generate_series(1, 100) AS i;
END IF;

-- 5) 12 incidentes de emergencia y 12 llamadas simuladas ligadas a eventos de hg_events
FOR v_ev IN
SELECT id
FROM public.hg_events
WHERE household_id = v_household_id
  AND id NOT IN (SELECT event_id FROM public.hg_emergency_incidents)
ORDER BY occurred_at DESC
LIMIT 12
LOOP
v_idx := v_idx + 1;
v_inc_id := gen_random_uuid();

INSERT INTO public.hg_emergency_incidents (
  id, household_id, event_id, state, response_deadline, policy_snapshot, profile_snapshot, state_revision, cancellation_requested
)
VALUES (
  v_inc_id,
  v_household_id,
  v_ev.id,
  CASE (v_idx % 3)
    WHEN 1 THEN 'PENDING_RESPONSE'
    WHEN 2 THEN 'CLOSED'
    ELSE 'CANCELLED'
  END,
  now() + interval '5 minutes',
  '{"batch":"demo_600_2026","transport":"SIMULATED","response_seconds":20}'::jsonb,
  '{"batch":"demo_600_2026","household":"Demo"}'::jsonb,
  1,
  false
);

INSERT INTO public.hg_simulated_calls (
  id, household_id, incident_id, state, audio_status, transcript, attempts
)
VALUES (
  gen_random_uuid(),
  v_household_id,
  v_inc_id,
  CASE (v_idx % 3)
    WHEN 1 THEN 'RINGING'
    WHEN 2 THEN 'CLOSED'
    ELSE 'CANCELLED'
  END,
  'PENDING',
  format('Simulacion de asistencia #%s para incidente de prueba en hogar.', v_idx),
  1
);
END LOOP;
END $$;

COMMIT;
import { useState } from "react";
import type { FormEvent } from "react";
import { Plus, Save } from "lucide-react";
import { api, errorMessage, refreshData } from "../../shared/api";
import { Notice, Panel } from "../../shared/ui";

const incidentTypes = [
  ["RESTRICTED_AREA_ACCESS", "Acceso a zona restringida"],
  ["AFTER_HOURS_ACTIVITY", "Actividad fuera de horario"],
  ["POSSIBLE_PROPERTY_REMOVAL", "Posible retiro o daño de bienes"],
  ["OTHER", "Otro incidente"],
] as const;

function localDateTime() {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
}

export function ManualIncidentForm() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [form, setForm] = useState({
    incident_type: "RESTRICTED_AREA_ACCESS",
    person_mentioned: "",
    zone: "",
    details: "",
    occurred_at: localDateTime(),
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await api.post("/events/reports", {
        ...form,
        person_mentioned: form.person_mentioned || undefined,
        zone: form.zone || undefined,
        occurred_at: new Date(form.occurred_at).toISOString(),
      });
      setMessage("Reporte registrado en Eventos.");
      setForm({
        incident_type: "RESTRICTED_AREA_ACCESS",
        person_mentioned: "",
        zone: "",
        details: "",
        occurred_at: localDateTime(),
      });
      refreshData();
    } catch (reason) {
      setError(errorMessage(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Reportar incidente"
      description="Registra un relato para revisión en el historial del hogar."
      action={
        <button
          className="button secondary"
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Plus size={16} />
          {open ? "Cerrar" : "Nuevo reporte"}
        </button>
      }
    >
      {message && <Notice tone="success">{message}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
      {open && (
        <form className="stack" onSubmit={submit}>
          <Notice>
            Este reporte no verifica los hechos ni identifica automáticamente a
            una persona. No activa alarmas, llamadas ni grabaciones.
          </Notice>
          <div className="form-columns">
            <label>
              Tipo de incidente
              <select
                value={form.incident_type}
                onChange={(event) =>
                  setForm({ ...form, incident_type: event.target.value })
                }
              >
                {incidentTypes.map(([value, label]) => (
                  <option value={value} key={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Fecha y hora del incidente
              <input
                type="datetime-local"
                required
                value={form.occurred_at}
                onChange={(event) =>
                  setForm({ ...form, occurred_at: event.target.value })
                }
              />
            </label>
            <label>
              Persona mencionada (opcional)
              <input
                maxLength={100}
                value={form.person_mentioned}
                onChange={(event) =>
                  setForm({ ...form, person_mentioned: event.target.value })
                }
              />
            </label>
            <label>
              Zona (opcional)
              <input
                maxLength={100}
                value={form.zone}
                onChange={(event) =>
                  setForm({ ...form, zone: event.target.value })
                }
              />
            </label>
          </div>
          <label>
            Relato del incidente
            <textarea
              required
              minLength={10}
              maxLength={2000}
              rows={4}
              value={form.details}
              onChange={(event) =>
                setForm({ ...form, details: event.target.value })
              }
            />
          </label>
          <button className="button primary" disabled={busy}>
            <Save size={16} />
            Registrar reporte
          </button>
        </form>
      )}
    </Panel>
  );
}

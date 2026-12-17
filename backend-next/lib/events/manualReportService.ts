import { randomUUID } from "node:crypto";
import { assertPermission, type AuthContext } from "../auth/permissions";
import { withTransaction } from "../db/transaction";
import { audit, emit } from "../audit/auditService";
import { fail } from "../http/errors";
import { idempotent } from "../http/idempotency";

export type ManualIncidentType =
  | "RESTRICTED_AREA_ACCESS"
  | "AFTER_HOURS_ACTIVITY"
  | "POSSIBLE_PROPERTY_REMOVAL"
  | "OTHER";

export interface ManualIncidentInput {
  incident_type: ManualIncidentType;
  person_mentioned?: string;
  zone?: string;
  details: string;
  occurred_at: string;
}

const incidentLabels: Record<ManualIncidentType, string> = {
  RESTRICTED_AREA_ACCESS: "Acceso a zona restringida",
  AFTER_HOURS_ACTIVITY: "Actividad fuera de horario",
  POSSIBLE_PROPERTY_REMOVAL: "Posible retiro o daño de bienes",
  OTHER: "Otro incidente reportado",
};

export async function createManualIncidentReport(
  ctx: AuthContext,
  input: ManualIncidentInput,
  key: string,
) {
  assertPermission(ctx, "events.create");
  const occurredAt = new Date(input.occurred_at);
  if (!Number.isFinite(occurredAt.getTime()))
    fail(400, "INVALID_OCCURRED_AT", "La fecha del incidente no es válida.");
  if (occurredAt.getTime() > Date.now() + 5 * 60 * 1000)
    fail(400, "FUTURE_OCCURRED_AT", "La fecha del incidente no puede ser futura.");

  return withTransaction(async (tx) =>
    idempotent(tx, ctx, "event.manual_report", key, input, async () => {
      const id = randomUUID();
      const event = (
        await tx.query(
          "INSERT INTO hg_events(id,household_id,source,category,event_type,severity,summary,occurred_at,decisions,evidence,producer) VALUES($1,$2,'MANUAL','SECURITY','MANUAL_STAFF_REPORT','WARNING',$3,$4,$5,$6,$7) RETURNING *",
          [
            id,
            ctx.household_id,
            `Reporte manual: ${incidentLabels[input.incident_type]}`,
            occurredAt,
            JSON.stringify({
              manual_report: true,
              notify_requested: false,
              clip_requested: false,
              alarm_requested: false,
              emergency_requested: false,
            }),
            JSON.stringify({
              incident_type: input.incident_type,
              person_mentioned: input.person_mentioned?.trim() || null,
              zone: input.zone?.trim() || null,
              details: input.details.trim(),
            }),
            JSON.stringify({ name: "manual-report", version: "1.0" }),
          ],
        )
      ).rows[0];
      await audit(tx, ctx, "event.manual_report_created", id, null, {
        source: "MANUAL",
        incident_type: input.incident_type,
      });
      await emit(tx, ctx.household_id, "event.created", id);
      return event;
    }),
  );
}

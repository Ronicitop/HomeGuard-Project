/* eslint-disable react-refresh/only-export-components -- Shared UI/session exports are intentionally colocated; development refresh may reload this module. */
import type { ReactNode } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import { Link } from "react-router-dom";

export const dateTime = (value: string) =>
  new Intl.DateTimeFormat("es-BO", {
    timeZone: "America/La_Paz",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));

export const labels: Record<string, string> = {
  NEW: "Nuevo",
  ACKNOWLEDGED: "Revisado",
  RESOLVED: "Resuelto",
  FALSE_POSITIVE: "Falsa alarma",
  SECURITY: "Seguridad",
  MOVEMENT: "Movimientos",
  EMERGENCY: "Emergencia",
  SYSTEM: "Sistema",
  LIVE: "En vivo",
  REPLAY: "Grabación",
  SIMULATED: "Simulación",
  MANUAL: "Reporte manual",
  CRITICAL: "Crítica",
  WARNING: "Atención",
  INFO: "Información",
  PENDING_RESPONSE: "Esperando respuesta",
  CANCELLED: "Cancelada",
  CALLING_SIMULATED: "Llamada simulada",
  CONNECTED_SIMULATED: "En atención",
  CLOSED: "Cerrada",
  FAILED: "Falló",
  NEEDS_REVIEW: "Requiere revisión",
  ONLINE: "En línea",
  WAITING: "Esperando datos",
  DISABLED: "Deshabilitado",
  OFFLINE: "Sin conexión",
  NOT_REQUESTED: "No solicitado",
  PENDING: "Preparando",
  READY: "Disponible",
  PARTIAL: "Parcial",
  EXPIRED: "Vencido",
  DELETED: "Eliminado",
  REQUESTED: "Solicitado",
  CONFIRMED: "Confirmado",
  QUEUED: "Pendiente",
  RUNNING: "En proceso",
  COMPLETED: "Completado",
  UNKNOWN: "Sin confirmación",
  SENT: "Aceptado por proveedor",
  SKIPPED: "Omitido",
};

export function formatEventTitle(
  summary: string | null | undefined,
  eventType?: string | null,
): string {
  const raw = (summary ?? "").trim();
  const normalized = raw.toLowerCase();
  const type = (eventType ?? "").toUpperCase();

  const cleaned = raw
    .replace(/^simulaci[oó]n:\s*/i, "")
    .replace(/^evento de demostraci[oó]n:\s*/i, "")
    .replace(/^reporte manual:\s*/i, "")
    .replace(/\.+$/, "")
    .trim();

  const cleanedLower = cleaned.toLowerCase();
  if (
    cleaned &&
    cleanedLower !== "posible caída e inmovilidad observada" &&
    cleanedLower !== "posible caida e inmovilidad observada"
  ) {
    return `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}`;
  }

  if (
    type === "POSSIBLE_FALL" ||
    normalized.includes("posible caída") ||
    normalized.includes("posible caida") ||
    normalized.includes("inmovilidad")
  ) {
    return "Posible caída en el hogar";
  }

  if (
    type === "INTRUSION" ||
    normalized.includes("intrusión") ||
    normalized.includes("intrusion") ||
    normalized.includes("zona protegida")
  ) {
    return "Aviso de movimiento o acceso";
  }

  if (!cleaned) {
    return type === "SYSTEM" ? "Aviso del sistema" : "Evento en el hogar";
  }

  return `${cleaned.charAt(0).toUpperCase()}${cleaned.slice(1)}`;
}

export function Badge({ value }: { value: string }) {
  return (
    <span className={`badge badge-${value.toLowerCase()}`}>
      {labels[value] || value}
    </span>
  );
}

export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-title">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        <p className="muted">{description}</p>
      </div>
      {action}
    </div>
  );
}

export function Panel({
  title,
  description,
  children,
  action,
  className = "",
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {title && (
        <div className="panel-head">
          <div>
            <h2>{title}</h2>
            {description && <p className="muted text-small">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export function Notice({
  children,
  tone = "info",
}: {
  children: ReactNode;
  tone?: "info" | "error" | "success";
}) {
  return (
    <div
      className={`notice notice-${tone}`}
      role={tone === "error" ? "alert" : "status"}
    >
      {tone === "success" ? <Check size={18} /> : <AlertCircle size={18} />}
      <div>{children}</div>
    </div>
  );
}

export function Empty({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function Loading() {
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spin" size={20} />
      Cargando información…
    </div>
  );
}

export function ResourceError({
  message,
  retry,
}: {
  message: string;
  retry: () => void;
}) {
  return (
    <Notice tone="error">
      <p>{message}</p>
      <button className="text-button" onClick={retry}>
        <RefreshCw size={14} />
        Volver a intentar
      </button>
    </Notice>
  );
}

export function SeeAll({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link className="text-button" to={to}>
      {children}
      <ArrowUpRight size={16} />
    </Link>
  );
}
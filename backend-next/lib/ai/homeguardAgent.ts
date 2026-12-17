import { randomUUID } from "node:crypto";
import pool from "../db";
import { type AuthContext, assertPermission } from "../auth/permissions";
import {
  getMode,
  setMode,
  requestActuatorCommand,
} from "../actuators/commandService";
import { listEvents } from "../events/eventService";
import { audit } from "../audit/auditService";

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type ExecutedTool = {
  name: string;
  arguments: Record<string, unknown>;
  result: unknown;
};

const AGENT_TOOLS = [
  {
    type: "function" as const,
    function: {
      name: "get_home_overview",
      description:
        "Obtiene el estado general actual del hogar: modo de protección (HOME, AWAY, DISARMED), contadores de eventos/emergencias abiertas y dispositivos/actuadores registrados.",
      parameters: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_recent_events",
      description:
        "Consulta los últimos eventos y alertas registradas en el hogar para diagnosticar actividad o incidentes.",
      parameters: {
        type: "object",
        properties: {
          limit: {
            type: "number",
            description: "Cantidad máxima de eventos a devolver (1 a 15).",
          },
        },
        additionalProperties: false,
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "set_security_mode",
      description:
        "Cambia el modo de protección del sistema de seguridad del hogar a HOME (en casa), AWAY (ausencia) o DISARMED (desarmado).",
      parameters: {
        type: "object",
        properties: {
          mode: {
            type: "string",
            enum: ["HOME", "AWAY", "DISARMED"],
            description: "Nuevo modo de seguridad a activar.",
          },
        },
        required: ["mode"],
        additionalProperties: false,
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "control_actuator",
      description:
        "Envía un comando ON u OFF a un actuador del hogar (por ejemplo sirena, válvula o relé) usando su código.",
      parameters: {
        type: "object",
        properties: {
          code: {
            type: "string",
            description: "Código técnico del actuador (ej. SIRENA_PRINCIPAL).",
          },
          state: {
            type: "string",
            enum: ["ON", "OFF"],
            description: "Estado deseado del actuador.",
          },
        },
        required: ["code", "state"],
        additionalProperties: false,
      },
    },
  },
];

async function executeAgentTool(
  ctx: AuthContext,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  if (name === "get_home_overview") {
    const mode = await getMode(ctx);
    const eventsSummary = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'NEW')::int AS eventos_nuevos,
         COUNT(*) FILTER (WHERE severity IN ('HIGH','CRITICAL') AND status <> 'RESOLVED')::int AS alertas_criticas
       FROM hg_events WHERE household_id = $1`,
      [ctx.household_id],
    );
    const actuators = await pool.query(
      "SELECT id, nombre, codigo, estado_actual FROM actuador WHERE household_id = $1 ORDER BY id",
      [ctx.household_id],
    );
    const devices = await pool.query(
      "SELECT COUNT(*)::int AS total FROM dispositivoesp32 WHERE household_id = $1",
      [ctx.household_id],
    );
    return {
      modo_proteccion: mode.mode,
      revision: mode.revision,
      resumen_eventos: eventsSummary.rows[0] || {
        eventos_nuevos: 0,
        alertas_criticas: 0,
      },
      dispositivos_registrados: devices.rows[0]?.total ?? 0,
      actuadores: actuators.rows,
    };
  }

  if (name === "list_recent_events") {
    const limit = Math.min(Math.max(Number(args.limit) || 6, 1), 15);
    const result = await listEvents(ctx, { limit: String(limit) });
    return {
      total: result.items.length,
      eventos: result.items.map((ev: any) => ({
        id: ev.id,
        titulo: ev.summary || ev.event_type || ev.category || "Evento registrado",
        categoria: ev.category,
        severidad: ev.severity,
        estado: ev.status,
        origen: ev.source,
        fecha: ev.occurred_at,
      })),
    };
  }

  if (name === "set_security_mode") {
    const targetMode = String(args.mode || "").toUpperCase();
    if (!["HOME", "AWAY", "DISARMED"].includes(targetMode)) {
      return { ok: false, error: "Modo inválido. Usa HOME, AWAY o DISARMED." };
    }
    const current = await getMode(ctx);
    const updated = await setMode(
      ctx,
      targetMode as "HOME" | "AWAY" | "DISARMED",
      current.revision,
    );
    return { ok: true, mode: updated.mode, revision: updated.revision };
  }

  if (name === "control_actuator") {
    assertPermission(ctx, "actuators.command");
    const code = String(args.code || "").trim();
    const state = String(args.state || "").toUpperCase();
    if (!code || !["ON", "OFF"].includes(state)) {
      return { ok: false, error: "Código de actuador o estado (ON/OFF) inválido." };
    }
    const cmd = await requestActuatorCommand(ctx, {
      code,
      state: state as "ON" | "OFF",
      idempotency_key: randomUUID(),
    });
    return { ok: true, command: cmd };
  }

  return { ok: false, error: `Herramienta desconocida: ${name}` };
}

function getLlmConfig() {
  const azureEndpoint = (process.env.AZURE_OPENAI_ENDPOINT || "").replace(
    /\/$/,
    "",
  );
  const azureKey = process.env.AZURE_OPENAI_API_KEY || "";
  const azureDeployment = process.env.AZURE_OPENAI_DEPLOYMENT || "gpt-4o-mini";
  const azureVersion =
    process.env.AZURE_OPENAI_API_VERSION || "2024-08-01-preview";

  if (azureEndpoint && azureKey) {
    return {
      provider: "AZURE_OPENAI_AGENT",
      url: `${azureEndpoint}/openai/deployments/${azureDeployment}/chat/completions?api-version=${azureVersion}`,
      headers: {
        "Content-Type": "application/json",
        "api-key": azureKey,
      },
      model: azureDeployment,
    };
  }

  const openAiKey = process.env.OPENAI_API_KEY || "";
  if (openAiKey) {
    return {
      provider: "OPENAI_AGENT",
      url: "https://api.openai.com/v1/chat/completions",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${openAiKey}`,
      },
      model: process.env.OPENAI_MODEL || "gpt-4o-mini",
    };
  }

  return null;
}

async function runLocalFallbackAgent(
  ctx: AuthContext,
  userMessage: string,
): Promise<{ reply: string; tools_executed: ExecutedTool[]; provider: string }> {
  const q = userMessage.toLowerCase();
  const tools: ExecutedTool[] = [];

  // 1. Intención de cambiar modo de seguridad
  if (
    q.includes("modo ausencia") ||
      q.includes("activar ausencia") ||
      q.includes("armar ausencia") ||
      q.includes("salgo de casa") ||
      q.includes("salir de casa") ||
      q.includes("me voy") ||
      q.includes("away")
  ) {
    const res = await executeAgentTool(ctx, "set_security_mode", {
      mode: "AWAY",
    });
    tools.push({
      name: "set_security_mode",
      arguments: { mode: "AWAY" },
      result: res,
    });
    return {
      provider: "LOCAL_DETERMINISTIC_AGENT",
      tools_executed: tools,
      reply:
        "Listo. El sistema de seguridad cambió a **Modo Ausencia (AWAY)**. Las alertas de intrusión y reconocimiento facial de desconocidos quedan activas.",
    };
  }

  if (
    q.includes("modo casa") ||
      q.includes("en casa") ||
      q.includes("llego a casa") ||
      q.includes("llegué a casa") ||
      q.includes("volver a casa") ||
      q.includes("home")
  ) {
    const res = await executeAgentTool(ctx, "set_security_mode", {
      mode: "HOME",
    });
    tools.push({
      name: "set_security_mode",
      arguments: { mode: "HOME" },
      result: res,
    });
    return {
      provider: "LOCAL_DETERMINISTIC_AGENT",
      tools_executed: tools,
      reply:
        "Modo actualizado a **En Casa (HOME)**. La supervisión perimetral permanece activa mientras se evitan avisos internos.",
    };
  }

  if (
      q.includes("desarma") ||
      q.includes("desarmar") ||
      q.includes("desarmado") ||
      q.includes("desactivar alarma") || q.includes("desactiva la alarma") || q.includes("desactivar el sistema") || q.includes("desactiva el sistema") ||
      q.includes("disarmed")
    ) {
    const res = await executeAgentTool(ctx, "set_security_mode", {
      mode: "DISARMED",
    });
    tools.push({
      name: "set_security_mode",
      arguments: { mode: "DISARMED" },
      result: res,
    });
    return {
      provider: "LOCAL_DETERMINISTIC_AGENT",
      tools_executed: tools,
      reply:
        "Sistema **Desarmado (DISARMED)**. No se dispararán alertas automáticas de intrusión hasta que vuelvas a armar el hogar.",
    };
  }

  // 1b. Intención de controlar actuadores (sirena, válvula, relé, etc.)
    const mentionsActuator =
      q.includes("sirena") ||
      q.includes("valvula") ||
      q.includes("válvula") ||
      q.includes("rele") ||
      q.includes("relé") ||
      q.includes("actuador");

    if (mentionsActuator) {
      const targetState =
        q.includes("apaga") ||
        q.includes("apagar") ||
        q.includes("desactiva") ||
        q.includes("desactivar") ||
        q.includes("cierra") ||
        q.includes("cerrar") ||
        q.includes("off")
          ? "OFF"
          : q.includes("enciende") ||
              q.includes("encender") ||
              q.includes("activa") ||
              q.includes("activar") ||
              q.includes("abre") ||
              q.includes("abrir") ||
              q.includes("on")
            ? "ON"
            : null;

      if (!targetState) {
        const listRes = await pool.query(
          "SELECT id, nombre, codigo, estado_actual FROM actuador WHERE household_id = $1 ORDER BY id",
          [ctx.household_id],
        );
        const itemsText =
          listRes.rows.length > 0
            ? listRes.rows
                .map((a: any) => `• **${a.nombre}** (\`${a.codigo}\`): **${a.estado_actual}**`)
                .join("\n")
            : "• No hay actuadores registrados en este hogar.";
        return {
          provider: "LOCAL_DETERMINISTIC_AGENT",
          tools_executed: tools,
          reply: `Estado actual de tus actuadores:\n${itemsText}`,
        };
      }

      const actRows = await pool.query(
        "SELECT id, nombre, codigo, estado_actual FROM actuador WHERE household_id = $1 ORDER BY id",
        [ctx.household_id],
      );

      const matched =
        actRows.rows.find((a: any) => {
          const nom = String(a.nombre || "").toLowerCase();
          const cod = String(a.codigo || "").toLowerCase();
          return (
            (q.includes("sirena") && (nom.includes("sirena") || cod.includes("sirena") || cod.includes("sir"))) ||
            ((q.includes("valvula") || q.includes("válvula")) && (nom.includes("valvula") || nom.includes("válvula") || cod.includes("val"))) ||
            ((q.includes("rele") || q.includes("relé")) && (nom.includes("rele") || nom.includes("relé") || cod.includes("rel"))) ||
            (nom && q.includes(nom)) ||
            (cod && q.includes(cod))
          );
        }) || actRows.rows[0];

      if (!matched) {
        return {
          provider: "LOCAL_DETERMINISTIC_AGENT",
          tools_executed: tools,
          reply: "No encontré ningún actuador registrado en tu hogar para ejecutar esa acción.",
        };
      }

      try {
        const res: any = await executeAgentTool(ctx, "control_actuator", {
          code: matched.codigo,
          state: targetState,
        });
        tools.push({
          name: "control_actuator",
          arguments: { code: matched.codigo, state: targetState },
          result: res,
        });
        return {
          provider: "LOCAL_DETERMINISTIC_AGENT",
          tools_executed: tools,
          reply: `Comando **${targetState}** enviado al actuador **${matched.nombre}** (` + matched.codigo + `).`,
        };
      } catch (err: any) {
        return {
          provider: "LOCAL_DETERMINISTIC_AGENT",
          tools_executed: tools,
          reply: `No se pudo accionar **${matched.nombre}** (` + matched.codigo + `): ${err?.message || "error de permisos o conexión"}`,
        };
      }
    }

    // 2. Intención de consultar eventos / alertas / qué pasó
  if (
    q.includes("evento") ||
    q.includes("alerta") ||
    q.includes("paso") ||
    q.includes("pasó") ||
    q.includes("intrusion") ||
    q.includes("incidente") ||
    q.includes("incidentes") ||
    q.includes("historial")
  ) {
    const res: any = await executeAgentTool(ctx, "list_recent_events", {
      limit: 5,
    });
    tools.push({
      name: "list_recent_events",
      arguments: { limit: 5 },
      result: res,
    });
    if (!res.eventos || res.eventos.length === 0) {
      return {
        provider: "LOCAL_DETERMINISTIC_AGENT",
        tools_executed: tools,
        reply:
          "Revisé el historial del hogar y **no hay eventos ni alertas recientes** registradas.",
      };
    }
    const lista = res.eventos
      .map(
        (e: any) =>
          `• [${e.severidad}] **${e.titulo}** (${e.estado} · ${e.origen})`,
      )
      .join("\n");
    return {
      provider: "LOCAL_DETERMINISTIC_AGENT",
      tools_executed: tools,
      reply: `Encontré los siguientes **${res.total} eventos recientes** en tu hogar:\n\n${lista}`,
    };
  }

  // 3. Consulta general del estado del hogar
  const overview: any = await executeAgentTool(ctx, "get_home_overview", {});
  tools.push({ name: "get_home_overview", arguments: {}, result: overview });

  const modos: Record<string, string> = {
    HOME: "En Casa (HOME)",
    AWAY: "Modo Ausencia (AWAY)",
    DISARMED: "Desarmado (DISARMED)",
  };

  return {
    provider: "LOCAL_DETERMINISTIC_AGENT",
    tools_executed: tools,
    reply:
      `Estado actual de tu hogar:\n` +
      `• **Modo de protección:** ${modos[overview.modo_proteccion] || overview.modo_proteccion}\n` +
      `• **Eventos nuevos pendientes:** ${overview.resumen_eventos.eventos_nuevos}\n` +
      `• **Alertas críticas activas:** ${overview.resumen_eventos.alertas_criticas}\n` +
      `• **Dispositivos registrados:** ${overview.dispositivos_registrados}\n\n` +
      `Puedes pedirme cosas como: *"Muéstrame los últimos eventos"*, *"Activa modo ausencia"* o *"Desarma el sistema"*.`,
  };
}

export async function runHomeGuardAgent(
  ctx: AuthContext,
  history: ChatMessage[],
  userMessage: string,
) {
  const llm = getLlmConfig();
  const toolsExecuted: ExecutedTool[] = [];

  if (!llm) {
    const fallback = await runLocalFallbackAgent(ctx, userMessage);
      const client = await pool.connect();
      try {
        await audit(
          client,
          ctx,
          "assistant.chat",
          String(ctx.household_id),
          null,
          {
              provider: fallback.provider,
              tools: fallback.tools_executed.map((t) => t.name),
          },
      );

      } finally {
        client.release();
      }

    return fallback;
  }

  const systemPrompt = `Eres HomeGuard AI, el agente autónomo inteligente de seguridad residencial del hogar.
Usuario autenticado: ${ctx.user_id} | Rol: ${ctx.role}.
Reglas estrictas:
1. Usa siempre las herramientas (tools) disponibles para consultar datos reales de PostgreSQL antes de responder sobre estado, eventos, sensores o actuadores.
2. Si el usuario pide cambiar el modo de seguridad o accionar un dispositivo, ejecuta la herramienta correspondiente y confirma el resultado exacto.
3. Responde siempre en español claro, directo y profesional.
4. Los reportes manuales son relatos no verificados; nunca los presentes como identificación automática ni como prueba de culpabilidad.`;

  const messages: any[] = [
    { role: "system", content: systemPrompt },
    ...history.slice(-8).map((m) => ({ role: m.role, content: m.content })),
    { role: "user", content: userMessage },
  ];

  // Bucle de razonamiento del Agente (hasta 4 pasos de Tool Calling)
  for (let step = 0; step < 4; step++) {
    const response = await fetch(llm.url, {
      method: "POST",
      headers: llm.headers,
      body: JSON.stringify({
        model: llm.model,
        messages,
        tools: AGENT_TOOLS,
        tool_choice: "auto",
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(25000),
    },
        );

    if (!response.ok) {
      const fallback = await runLocalFallbackAgent(ctx, userMessage);
      return fallback;
    }

    const data = await response.json();
    const choice = data.choices?.[0]?.message;
    if (!choice) break;

    messages.push(choice);

    if (Array.isArray(choice.tool_calls) && choice.tool_calls.length > 0) {
      for (const call of choice.tool_calls) {
        const fnName = call.function?.name || "";
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = JSON.parse(call.function?.arguments || "{}");
        } catch {
          parsedArgs = {};
        }

        let toolResult: unknown;
        try {
          toolResult = await executeAgentTool(ctx, fnName, parsedArgs);
        } catch (err: any) {
          toolResult = {
            ok: false,
            error: err?.message || "Permiso denegado o error ejecutando acción.",
          };
        }

        toolsExecuted.push({
          name: fnName,
          arguments: parsedArgs,
          result: toolResult,
        });

        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: JSON.stringify(toolResult),
        });
      }
      continue;
    }

    const finalReply =
      typeof choice.content === "string" && choice.content.trim()
        ? choice.content.trim()
        : "Operación completada.";

      const client = await pool.connect();
    try {
      await audit(
        client,
        ctx,
        "assistant.chat",
        String(ctx.household_id),
        null,
        {
              provider: llm.provider,
              tools: toolsExecuted.map((t) => t.name),
          },
      );
    } finally {
      client.release();
    }



    return {
      provider: llm.provider,
      tools_executed: toolsExecuted,
      reply: finalReply,
    };
  }

  return runLocalFallbackAgent(ctx, userMessage);
}
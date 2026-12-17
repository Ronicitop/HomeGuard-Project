import { z } from "zod";
import { type AuthContext } from "../auth/permissions";
import { body, json } from "./response";
import { runHomeGuardAgent } from "../ai/homeguardAgent";

export async function assistantRoutes(
  request: Request,
  p: string[],
  ctx: AuthContext,
): Promise<Response | null> {
  if (p[0] === "assistant" && p[1] === "chat" && p.length === 2) {
    if (request.method !== "POST") return null;
    const input = await body(
      request,
      z
        .object({
          message: z.string().min(1).max(2000),
          history: z
            .array(
              z.object({
                role: z.enum(["user", "assistant"]),
                content: z.string().max(4000),
              }),
            )
            .max(20)
            .default([]),
        })
        .strict(),
    );

    const result = await runHomeGuardAgent(ctx, input.history, input.message);
    return json(result);
  }
  return null;
}
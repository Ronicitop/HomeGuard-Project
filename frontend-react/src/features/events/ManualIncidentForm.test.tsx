import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ManualIncidentForm } from "./ManualIncidentForm";
import { api, refreshData } from "../../shared/api";

vi.mock("../../shared/api", () => ({
  api: { post: vi.fn() },
  errorMessage: vi.fn(() => "No se pudo registrar."),
  refreshData: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("submits a manual incident report and refreshes the event history", async () => {
  vi.mocked(api.post).mockResolvedValue({});
  render(<ManualIncidentForm />);

  fireEvent.click(screen.getByRole("button", { name: "Nuevo reporte" }));
  fireEvent.change(screen.getByLabelText("Tipo de incidente"), {
    target: { value: "AFTER_HOURS_ACTIVITY" },
  });
  fireEvent.change(screen.getByLabelText("Persona mencionada (opcional)"), {
    target: { value: "Persona mencionada" },
  });
  fireEvent.change(screen.getByLabelText("Relato del incidente"), {
    target: { value: "Se reportó actividad fuera del horario establecido." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Registrar reporte" }));

  await waitFor(() =>
    expect(api.post).toHaveBeenCalledWith(
      "/events/reports",
      expect.objectContaining({
        incident_type: "AFTER_HOURS_ACTIVITY",
        person_mentioned: "Persona mencionada",
        details: "Se reportó actividad fuera del horario establecido.",
        occurred_at: expect.any(String),
      }),
    ),
  );
  expect(await screen.findByText("Reporte registrado en Eventos.")).toBeTruthy();
  expect(refreshData).toHaveBeenCalled();
});

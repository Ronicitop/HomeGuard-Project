import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { AppShell } from "./AppShell";

const navigateMock = vi.fn();
const signOutMock = vi.fn().mockResolvedValue(undefined);
let mockUser: { nombre: string; rol: string } | null = null;

vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>("react-router-dom");
  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

vi.mock("./SessionProvider", () => ({
  useSession: () => ({
    user: mockUser,
    signOut: signOutMock,
  }),
}));

describe("AppShell", () => {
  beforeEach(() => {
    navigateMock.mockReset();
    signOutMock.mockReset();
    mockUser = null;
  });

  it("renders nothing when there is no active session user", () => {
    const { container } = render(
      <MemoryRouter>
        <AppShell />
      </MemoryRouter>,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders navigation including Asistente IA and submits search to /events", () => {
    mockUser = { nombre: "Admin", rol: "ADMINISTRADOR" };
    render(
      <MemoryRouter initialEntries={["/"]}>
        <AppShell />
      </MemoryRouter>,
    );

    expect(screen.getByRole("link", { name: /Asistente IA/i })).toBeInTheDocument();

    const input = screen.getByLabelText("Buscar en eventos");
    fireEvent.change(input, { target: { value: "Carlos Mendoza" } });
    fireEvent.submit(input.closest("form")!);

    expect(navigateMock).toHaveBeenCalledWith("/events?search=Carlos%20Mendoza");
  });
});

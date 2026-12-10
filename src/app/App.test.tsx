import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { App } from "@/app/App";

describe("Universal DB Studio Phase 1 Shell", () => {
  beforeEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  it("renders main layout regions and opens a new SQL tab", async () => {
    render(<App />);

    expect(
      await screen.findByRole("heading", { name: "Universal DB Studio" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Database Explorer")).toBeInTheDocument();
    expect(screen.getByLabelText("Workspace Output Panel")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "New SQL" }));
    expect(screen.getByLabelText("SQL Editor")).toBeInTheDocument();
  });

  it("opens and closes settings dialog", async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Open Settings" }));
    expect(screen.getByRole("dialog", { name: "Studio Settings" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close Settings" }));
    expect(
      screen.queryByRole("dialog", { name: "Studio Settings" }),
    ).not.toBeInTheDocument();
  });

  it("opens connection dialog and saves a PostgreSQL profile", async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "Add Connection" }));
    expect(
      screen.getByRole("dialog", { name: "New PostgreSQL Connection" }),
    ).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Connection Name"), {
      target: { value: "Staging Postgres" },
    });
    fireEvent.click(screen.getByLabelText("Use SSH Tunnel (Local Port Forwarding)"));
    expect(screen.getByLabelText("SSH Hostname")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("SSH Hostname"), {
      target: { value: "bastion.example.com" },
    });
    fireEvent.change(screen.getByLabelText("SSH Username"), {
      target: { value: "ubuntu" },
    });

    const dialog = screen.getByRole("dialog", { name: "New PostgreSQL Connection" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Staging Postgres")).toBeInTheDocument();
  });

  it("renames a SQL tab via context menu without reverting", async () => {
    render(<App />);

    fireEvent.click(screen.getByRole("button", { name: "New SQL" }));
    const tabBtn = screen.getAllByRole("button", { name: /Query \d+/i })[0];
    fireEvent.contextMenu(tabBtn.closest("[role='tab']")!);

    fireEvent.click(screen.getByRole("menuitem", { name: "Rename Tab" }));
    const renameInput = screen.getByLabelText("Rename tab");
    fireEvent.change(renameInput, { target: { value: "Users Report" } });
    fireEvent.keyDown(renameInput, { key: "Enter" });

    expect(await screen.findByText("Users Report")).toBeInTheDocument();
  });
});

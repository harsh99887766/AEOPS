import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { vi } from "vitest";
import { SessionPage } from "./SessionPage";

vi.mock("../api/ws", () => ({
  useSessionEvents: () => ({ events: [], connected: false }),
}));

test("sends the supplied database query as the new session target", async () => {
  const user = userEvent.setup();
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ thread_id: "session-123" }),
  });
  vi.stubGlobal("fetch", fetchMock);
  const onCreated = vi.fn();

  render(<SessionPage threadId={null} onCreated={onCreated} />);
  await user.click(screen.getByText("Options"));
  await user.type(
    screen.getByLabelText("Database SELECT query"),
    "SELECT * FROM public.orders WHERE customer_id = 42",
  );
  await user.type(screen.getByLabelText("message"), "The PostgreSQL database query is slow; please fix it.");
  await user.click(screen.getByRole("button", { name: "Send" }));

  await waitFor(() => expect(onCreated).toHaveBeenCalledWith("session-123"));
  const request = fetchMock.mock.calls[0][1];
  expect(JSON.parse(String(request.body))).toMatchObject({
    message: "The PostgreSQL database query is slow; please fix it.",
    target: { query: "SELECT * FROM public.orders WHERE customer_id = 42" },
  });
  vi.unstubAllGlobals();
});

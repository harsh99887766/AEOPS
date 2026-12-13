import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DemoPage } from "./DemoPage";

test("classifies a database issue and walks through diagnosis, approval, verification and revert", async () => {
  const user = userEvent.setup();
  render(<DemoPage />);

  expect(screen.getByText(/Simulated routing and actions/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Slow database" }));
  await user.click(screen.getByRole("button", { name: /Classify issue/ }));
  expect(screen.getByText("Routed to database")).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /Run diagnosis/ }));
  expect(screen.getByText(/2.4M rows scanned/)).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /Review proposed change/ }));
  expect(screen.getByText("Create an index for the orders status and created_at lookup")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Approve" }));
  await user.click(screen.getByRole("button", { name: /Run commit-time check/ }));
  expect(screen.getByText(/System fingerprint is unchanged/)).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /Execute approved change/ }));
  await user.click(screen.getByRole("button", { name: /Verify service health/ }));
  expect(screen.getByText(/180 ms/)).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /Request a revert/ }));
  expect(screen.getByText("Revert: Create an index for the orders status and created_at lookup")).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: "Approve" }));
  await user.click(screen.getByRole("button", { name: /Recheck and apply revert/ }));
  expect(screen.getByText("Undo completed")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: /Replay walkthrough/ })).toBeInTheDocument();
});

test.each([
  ["GitHub tests", "github", /pytest failure/i],
  ["AWS instance", "aws", /EC2 instance i-0abc1234 is stopped/i],
])("routes the %s sample to its matching plugin", async (sample, plugin, evidence) => {
  const user = userEvent.setup();
  render(<DemoPage />);

  await user.click(screen.getByRole("button", { name: sample }));
  await user.click(screen.getByRole("button", { name: /Classify issue/ }));

  expect(screen.getByText(`Routed to ${plugin}`)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Run diagnosis/ }));
  expect(screen.getByText(evidence)).toBeInTheDocument();
});

test("asks for a plugin when issue classification is ambiguous", async () => {
  const user = userEvent.setup();
  render(<DemoPage />);

  await user.type(screen.getByLabelText("INCIDENT DESCRIPTION"), "Something is broken");
  await user.click(screen.getByRole("button", { name: /Classify issue/ }));
  expect(screen.getByRole("alert")).toHaveTextContent(/couldn't confidently identify one domain/i);
  await user.click(screen.getByRole("button", { name: "Use AWS" }));
  expect(screen.getByText("Routed to aws")).toBeInTheDocument();
});

test("rejection ends the simulation without executing a change", async () => {
  const user = userEvent.setup();
  render(<DemoPage />);

  await user.click(screen.getByRole("button", { name: "Slow database" }));
  await user.click(screen.getByRole("button", { name: /Classify issue/ }));
  await user.click(screen.getByRole("button", { name: /Run diagnosis/ }));
  await user.click(screen.getByRole("button", { name: /Review proposed change/ }));
  await user.click(screen.getByRole("button", { name: "Reject" }));

  expect(screen.getByText("Rejected · no changes were made.")).toBeInTheDocument();
});

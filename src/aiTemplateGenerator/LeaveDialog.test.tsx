import { fireEvent, render, screen } from "@testing-library/react";
import React, { useState } from "react";
import { LeaveDialog } from "./LeaveDialog";

const Harness = ({ onLeave = () => undefined }: { onLeave?: () => void }) => {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open leave dialog
      </button>
      <LeaveDialog open={open} onStay={() => setOpen(false)} onLeave={onLeave} />
    </div>
  );
};

describe("LeaveDialog", () => {
  it("moves focus into the dialog, traps Tab, closes on Escape, and restores focus", () => {
    render(<Harness />);
    const opener = screen.getByRole("button", { name: "Open leave dialog" });
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole("dialog");
    const leave = screen.getByRole("button", { name: "Leave anyway" });
    const stay = screen.getByRole("button", { name: "Stay on this page" });
    expect(dialog).toHaveFocus();

    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(leave).toHaveFocus();

    stay.focus();
    fireEvent.keyDown(stay, { key: "Tab" });
    expect(leave).toHaveFocus();

    fireEvent.keyDown(leave, { key: "Tab", shiftKey: true });
    expect(stay).toHaveFocus();

    fireEvent.keyDown(stay, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
  });
});

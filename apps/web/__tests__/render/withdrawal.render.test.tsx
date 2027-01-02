import React from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import WithdrawalPage from "../../app/withdrawal/page";
const send = vi.hoisted(() => vi.fn());
vi.mock("../../lib/api", () => ({ apiFetch: send }));
vi.mock("../../lib/locale-context", () => ({ useOptionalLocale: () => "de" }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); send.mockReset(); });
it("reviews without sending, then retries an uncertain declaration under its original ID", async () => {
  const id = "493a850e-e40c-48be-8eba-c419d05ac690";
  vi.stubGlobal("crypto", { randomUUID: () => id });
  send.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce({ id, receivedAt:"2027-01-02T00:00:00.000Z" });
  render(<WithdrawalPage/>);
  const fields = screen.getAllByRole("textbox");
  ["Test Person","test@example.org","Storage 500 GB"].forEach((value,i) =>
    fireEvent.change(fields[i]!, { target: { value } }));
  fireEvent.click(screen.getByText("Angaben prüfen"));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Ändern"));
  fireEvent.click(screen.getByText("Angaben prüfen"));
  fireEvent.click(screen.getByText("Widerruf bestätigen"));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByText("Widerruf bestätigen"));
  await screen.findByText(id);
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[0]![0]).toBe("/v1/withdrawals");
  expect(send.mock.calls[0]![1].body).toBe(send.mock.calls[1]![1].body);
  expect(send.mock.calls[0]![2]).toEqual({ anonymous:true });
});

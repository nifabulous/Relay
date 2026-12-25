import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { RelaySelect } from "./RelaySelect";

const options = [
  { value: "all", label: "All markets" },
  { value: "gb", label: "United Kingdom" },
];

describe("RelaySelect", () => {
  function StatefulSelect() {
    const [value, setValue] = useState("all");
    return (
      <RelaySelect
        ariaLabel="Market"
        value={value}
        options={options}
        onValueChange={setValue}
      />
    );
  }

  it("opens its list, changes the selected value, and labels the trigger", async () => {
    const user = userEvent.setup();
    const onValueChange = vi.fn();
    render(
      <RelaySelect
        ariaLabel="Market"
        value="all"
        options={options}
        onValueChange={onValueChange}
      />,
    );

    await user.click(screen.getByRole("combobox", { name: "Market" }));
    expect(screen.getByRole("combobox", { name: "Market" })).toHaveClass("relay-select__trigger");
    await user.click(await screen.findByRole("option", { name: "United Kingdom" }));

    expect(onValueChange).toHaveBeenCalledWith("gb");
  });

  it("propagates a controlled choice back into the trigger", async () => {
    const user = userEvent.setup();
    render(<StatefulSelect />);

    await user.click(screen.getByRole("combobox", { name: "Market" }));
    const option = await screen.findByRole("option", { name: "United Kingdom" });
    option.focus();
    await user.keyboard("{Enter}");

    expect(screen.getByRole("combobox", { name: "Market" })).toHaveTextContent(
      "United Kingdom",
    );
  });

  it("carries the landing scope on its popup, which renders outside the page root", async () => {
    const user = userEvent.setup();
    const { container } = render(<StatefulSelect />);

    await user.click(screen.getByRole("combobox", { name: "Market" }));
    const popup = (await screen.findByRole("option", { name: "United Kingdom" })).closest(".relay-select__popup");
    expect(popup).toHaveClass("surface-landing");
    expect(container).not.toContainElement(popup as HTMLElement);
  });
});

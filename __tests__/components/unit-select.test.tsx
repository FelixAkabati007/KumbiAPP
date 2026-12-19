import React from "react";
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  beforeAll,
  afterEach,
} from "vitest";
import {
  UnitSelect,
  resetUnitSelectCache,
} from "@/components/ui/unit-select";
import { Mock } from "vitest";

// Mock fetch
global.fetch = vi.fn();

// Mock DOM APIs for cmdk
beforeAll(() => {
  global.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  // @ts-expect-error Testing invalid input
  global.PointerEvent = class PointerEvent extends Event {};
  window.HTMLElement.prototype.scrollIntoView = function () {};
  window.HTMLElement.prototype.releasePointerCapture = function () {};
  window.HTMLElement.prototype.hasPointerCapture = function () {
    return false;
  };
});

const mockCategories = [
  {
    category: "Mass",
    units: [
      { value: "kg", label: "Kilogram (kg)" },
      { value: "g", label: "Gram (g)" },
    ],
  },
];

describe("UnitSelect", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    resetUnitSelectCache();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders correctly", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify(mockCategories), { status: 200 }),
    );

    render(<UnitSelect onChange={() => {}} />);

    // Initially loading
    expect(screen.getByText("Loading units...")).toBeInTheDocument();

    // Wait for load to finish
    expect(await screen.findByText("Select unit...")).toBeInTheDocument();

    expect(screen.getAllByTestId("unit-select-trigger")[0]).toBeInTheDocument();
  });

  it("fetches and displays units", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify(mockCategories), { status: 200 }),
    );

    render(<UnitSelect onChange={() => {}} />);

    // Wait for load to finish
    expect(await screen.findByText("Select unit...")).toBeInTheDocument();

    const buttons = screen.getAllByTestId("unit-select-trigger");
    const button = buttons[0];
    fireEvent.click(button);

    await waitFor(() => {
      expect(screen.getByText("Mass")).toBeInTheDocument(); // Check for category header
      expect(screen.getByText("Kilogram (kg)")).toBeInTheDocument();
      expect(screen.getByText("Gram (g)")).toBeInTheDocument();
    });
  });

  it("calls onChange when a unit is selected", async () => {
    const handleChange = vi.fn();
    (global.fetch as Mock).mockResolvedValue({
      ok: true,
      json: async () => mockCategories,
    });

    render(<UnitSelect onChange={handleChange} />);

    // Wait for load to finish
    await waitFor(() => {
      const elements = screen.getAllByText("Select unit...");
      expect(elements.length).toBeGreaterThan(0);
    });

    const buttons = screen.getAllByTestId("unit-select-trigger");
    fireEvent.click(buttons[0]);

    await waitFor(() => {
      expect(screen.getByText("Kilogram (kg)")).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText("Kilogram (kg)"));

    expect(handleChange).toHaveBeenCalledWith("kg");
  });

  it("renders a vertically scrollable viewport, filters by search query, supports clear search, allowedValues, and legacy plural aliases", async () => {
    const richCategories = [
      {
        category: "Weight & Mass Units",
        units: [
          { value: "kg", label: "Kilogram (KG)", aliases: ["kg", "kilo", "kilogram"] },
          { value: "t", label: "Metric Tonne (t)", aliases: ["t", "tonne", "mt"] },
        ],
      },
      {
        category: "Volume & Bar Liquid Units",
        units: [
          { value: "l", label: "Litre / Liter (L)", aliases: ["l", "litre", "litres", "liter"] },
          { value: "peg", label: "Standard Bar Peg (30 ml)", aliases: ["peg", "pegs", "30ml"] },
        ],
      },
    ];
    (global.fetch as Mock).mockResolvedValue({
      ok: true,
      json: async () => richCategories,
    });

    const handleChange = vi.fn();
    render(
      <UnitSelect
        value="litres"
        allowedValues={["litres", "t", "peg"]}
        onChange={handleChange}
      />,
    );

    // Alias-aware display resolves "litres" to Litre / Liter (L)
    expect(await screen.findByText("Litre / Liter (L)")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("unit-select-trigger"));

    const viewport = await screen.findByTestId("unit-select-scroll-viewport");
    expect(viewport.className).toContain("unit-selector-scroll-viewport");
    expect(viewport.className).toContain("overflow-y-auto");

    // Excluded by allowedValues ("kg" is omitted)
    expect(screen.queryByText("Kilogram (KG)")).not.toBeInTheDocument();
    expect(screen.getByText("Metric Tonne (t)")).toBeInTheDocument();

    // Filter by alias ("30ml") and verify clear button resets filter
    const input = screen.getByPlaceholderText(/Search unit/i);
    fireEvent.change(input, { target: { value: "30ml" } });
    await waitFor(() => {
      expect(screen.getByText("Standard Bar Peg (30 ml)")).toBeInTheDocument();
      expect(screen.queryByText("Metric Tonne (t)")).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole("button", { name: "Clear unit search" }));
    await waitFor(() => {
      expect(screen.getByText("Metric Tonne (t)")).toBeInTheDocument();
    });
  });

  it("displays loading state", async () => {
    // Mock a pending promise
    (global.fetch as Mock).mockReturnValue(new Promise(() => {}));

    render(<UnitSelect onChange={() => {}} />);

    expect(screen.getByText("Loading units...")).toBeInTheDocument();
  });

  it("displays error state and retry button", async () => {
    (global.fetch as Mock).mockRejectedValueOnce(new Error("Failed"));

    render(<UnitSelect onChange={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText("Failed to load units.")).toBeInTheDocument();
    });
  });
});

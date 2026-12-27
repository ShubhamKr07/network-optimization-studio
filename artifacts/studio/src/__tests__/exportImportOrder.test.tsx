// MUX-1 (F22): "Import" is listed before "Export" on Super's Data menu, like the table toolbars.
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SuperDataMenu } from "@/components/workspace/super/SuperDataMenu";

describe("Import before Export (F22)", () => {
  it("Super Data menu: table Import < table Export, network Import < Export", async () => {
    render(
      <SuperDataMenu
        network={{ importNetwork: () => {}, exportNetwork: () => {} }}
        tableFiles={{ table: "products", onUpload: () => {}, onDownload: () => {} } as never}
      />,
    );
    await userEvent.click(screen.getByTestId("super-data-menu"));
    const pos = (id: string) => Array.from(document.querySelectorAll("[data-testid]")).findIndex((e) => e.getAttribute("data-testid") === id);
    expect(pos("super-products-upload-csv")).toBeLessThan(pos("super-products-download-csv"));
    expect(pos("super-toolbar-import")).toBeLessThan(pos("super-toolbar-export-csv"));
    expect(screen.getByText("Import")).toBeTruthy();
    expect(screen.getAllByText("Export").length).toBeGreaterThan(0);
    expect(screen.queryByText(/^(Upload|Download)$/)).toBeNull();
  });
});

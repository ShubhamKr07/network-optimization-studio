import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** MPF-7 — choose an EntityPicker option: open the trigger, click the option whose accessible name contains `label` as a word (its city or display id). */
export async function pickEntity(testId: string, label: string) {
  await userEvent.click(screen.getByTestId(testId));
  const esc = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await userEvent.click(await screen.findByRole("option", { name: new RegExp(`(^|\\s)${esc}(\\s|,|$)`) }));
}

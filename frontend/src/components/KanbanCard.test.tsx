import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext } from "@dnd-kit/sortable";
import { KanbanCard } from "@/components/KanbanCard";
import type { Card } from "@/lib/kanban";

const CardHarness = ({ card }: { card: Card }) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } })
  );
  return (
    <DndContext sensors={sensors}>
      <SortableContext items={[card.id]}>
        <KanbanCard
          card={card}
          onEdit={vi.fn().mockResolvedValue(true)}
          onDelete={vi.fn().mockResolvedValue(true)}
          isBusy={false}
        />
      </SortableContext>
    </DndContext>
  );
};

describe("KanbanCard", () => {
  it("opens the edit form with the latest card values", async () => {
    const user = userEvent.setup();
    const { rerender } = render(
      <CardHarness card={{ id: "card-1", title: "Old title", details: "Old" }} />
    );

    rerender(
      <CardHarness card={{ id: "card-1", title: "New title", details: "New" }} />
    );
    await user.click(screen.getByRole("button", { name: "Edit New title" }));

    expect(screen.getByLabelText("Edit card title")).toHaveValue("New title");
    expect(screen.getByLabelText("Edit card details")).toHaveValue("New");
  });

  it("shows a placeholder for empty details without saving it", async () => {
    const user = userEvent.setup();
    render(<CardHarness card={{ id: "card-1", title: "Bare", details: "" }} />);

    expect(screen.getByText("No details yet.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Edit Bare" }));
    expect(screen.getByLabelText("Edit card details")).toHaveValue("");
  });
});

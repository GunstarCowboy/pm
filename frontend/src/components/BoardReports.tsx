"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ErrorText, Modal, ModalHeader, PriorityBadge } from "@/components/ui";
import * as api from "@/lib/api";
import {
  formatDueDate,
  type BoardReports as Reports,
  type ReportCard,
  type User,
} from "@/lib/kanban";

const PERIODS = [30, 90, 180, 365];
const BAR_COLOR = "#209dd7";
// Validated categorical order (adjacent pairs pass CVD checks); columns past 8 fold into the last slot.
const SERIES = [
  "#257de0",
  "#f47230",
  "#00b894",
  "#f2a600",
  "#ee7fac",
  "#008a17",
  "#6a4ce2",
  "#ec4647",
];

const formatDays = (days: number | null) =>
  days === null
    ? "-"
    : days < 1
      ? "under 1 day"
      : `${days} ${days === 1 ? "day" : "days"}`;

const userName = (user: User | null, fallback = "Unassigned") =>
  user?.display_name ?? fallback;

const Section = ({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children: ReactNode;
}) => (
  <section className="border-t border-stroke py-5 first:border-t-0 first:pt-0">
    <h3 className="text-sm font-semibold text-navy">{title}</h3>
    {note && <p className="mt-0.5 text-xs text-muted">{note}</p>}
    <div className="mt-3">{children}</div>
  </section>
);

const Stat = ({ label, value }: { label: string; value: ReactNode }) => (
  <div className="rounded-lg border border-stroke px-3 py-2">
    <p className="text-xs text-muted">{label}</p>
    <p className="text-lg font-semibold text-ink">{value}</p>
  </div>
);

const Empty = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted">{children}</p>
);

/** Horizontal bars, one series, value at the tip. */
const BarList = ({
  rows,
}: {
  rows: { key: string; label: string; value: number; detail?: string }[];
}) => {
  const max = Math.max(1, ...rows.map((row) => row.value));
  return (
    <ul className="space-y-1.5">
      {rows.map((row) => (
        <li
          key={row.key}
          className="grid grid-cols-[8rem_1fr] items-center gap-3 text-sm"
        >
          <span className="truncate text-ink" title={row.label}>
            {row.label}
          </span>
          <span className="flex items-center gap-2" title={row.detail}>
            {row.value > 0 && (
              <span
                className="h-3 rounded-r"
                style={{
                  width: `${(row.value / max) * 80}%`,
                  background: BAR_COLOR,
                }}
              />
            )}
            <span className="text-xs tabular-nums text-muted">
              {row.value}
              {row.detail && <span className="ml-2">{row.detail}</span>}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
};

/** Vertical columns per week. Hover or focus a column for its readout. */
const WeeklyColumns = ({
  weeks,
  segments,
  describe,
}: {
  weeks: string[];
  segments: { value: number; color: string }[][];
  describe: (index: number) => string;
}) => {
  const [active, setActive] = useState<number | null>(null);
  const totals = segments.map((stack) =>
    stack.reduce((sum, part) => sum + part.value, 0),
  );
  const max = Math.max(1, ...totals);
  const shown = active ?? weeks.length - 1;
  return (
    <div>
      <p className="mb-2 h-5 text-xs text-muted" aria-live="polite">
        {describe(shown)}
      </p>
      <div
        className="flex h-32 items-end gap-0.5 border-b border-[#c2c2c2]"
        onMouseLeave={() => setActive(null)}
      >
        {segments.map((stack, index) => (
          <div
            key={weeks[index]}
            tabIndex={0}
            role="img"
            aria-label={describe(index)}
            onMouseEnter={() => setActive(index)}
            onFocus={() => setActive(index)}
            onBlur={() => setActive(null)}
            className="flex h-full min-w-0 flex-1 flex-col justify-end outline-none focus-visible:bg-column"
            style={{ opacity: active === null || active === index ? 1 : 0.6 }}
          >
            <div className="mx-auto flex w-full max-w-6 flex-col-reverse gap-0.5">
              {stack.map(
                (part, partIndex) =>
                  part.value > 0 && (
                    <span
                      key={partIndex}
                      className="block first:rounded-b-none last:rounded-t"
                      style={{
                        height: `${Math.max(2, (part.value / max) * 128 - 2)}px`,
                        background: part.color,
                      }}
                    />
                  ),
              )}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-muted">
        <span>{formatDueDate(weeks[0])}</span>
        <span>{formatDueDate(weeks[weeks.length - 1])}</span>
      </div>
    </div>
  );
};

const CardList = ({
  cards,
  metric,
  onOpenCard,
  empty,
}: {
  cards: ReportCard[];
  metric: (card: ReportCard) => string;
  onOpenCard: (cardId: string) => void;
  empty: string;
}) =>
  cards.length === 0 ? (
    <Empty>{empty}</Empty>
  ) : (
    <ul className="divide-y divide-stroke rounded-lg border border-stroke">
      {cards.map((card) => (
        <li key={card.id}>
          <button
            type="button"
            onClick={() => onOpenCard(card.id)}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-surface-muted"
          >
            <span className="min-w-0 flex-1 truncate font-medium text-ink">
              {card.title}
            </span>
            {card.priority && <PriorityBadge priority={card.priority} />}
            <span className="text-xs text-muted">{card.column_title}</span>
            <span className="w-24 text-right text-xs tabular-nums text-muted">
              {metric(card)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

const Table = ({ head, rows }: { head: string[]; rows: ReactNode[][] }) => (
  <table className="w-full text-sm">
    <thead>
      <tr className="text-left text-xs text-muted">
        {head.map((cell, index) => (
          <th
            key={cell}
            className={
              index === 0 ? "py-1 font-medium" : "py-1 text-right font-medium"
            }
          >
            {cell}
          </th>
        ))}
      </tr>
    </thead>
    <tbody className="tabular-nums">
      {rows.map((row, rowIndex) => (
        <tr key={rowIndex} className="border-t border-stroke">
          {row.map((cell, index) => (
            <td
              key={index}
              className={
                index === 0 ? "py-1.5 text-ink" : "py-1.5 text-right text-muted"
              }
            >
              {cell}
            </td>
          ))}
        </tr>
      ))}
    </tbody>
  </table>
);

const ReportBody = ({
  data,
  onOpenCard,
}: {
  data: Reports;
  onOpenCard: (cardId: string) => void;
}) => {
  const { snapshot, due, cycle_time: cycle, flow } = data;
  const weeks = data.throughput.map((week) => week.week_start);
  const flowColumns = snapshot.columns.map((column, index) => ({
    title:
      index >= SERIES.length - 1 && snapshot.columns.length > SERIES.length
        ? "Other"
        : column.title,
    color: SERIES[Math.min(index, SERIES.length - 1)],
  }));
  const legend = flowColumns.filter(
    (column, index) =>
      flowColumns.findIndex((other) => other.title === column.title) === index,
  );
  const doneTitle = snapshot.columns.at(-1)?.title ?? "Done";
  const reviewTitle = snapshot.columns.find(
    (column) => column.id === data.review_column_id,
  )?.title;

  return (
    <>
      <Section
        title="Board snapshot"
        note={`The last column (${doneTitle}) counts as done.`}
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Open cards" value={snapshot.open} />
          <Stat label="Done" value={snapshot.done} />
          <Stat
            label="Complete"
            value={
              snapshot.total
                ? `${Math.round((snapshot.done / snapshot.total) * 100)}%`
                : "-"
            }
          />
          <Stat label="Overdue" value={due.overdue} />
        </div>
        <div className="mt-4 grid gap-6 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-medium text-muted">
              All cards by column
            </p>
            <BarList
              rows={snapshot.columns.map((column) => ({
                key: column.id,
                label: column.title,
                value: column.count,
              }))}
            />
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-muted">
              Open cards by priority
            </p>
            <BarList
              rows={Object.entries(snapshot.open_by_priority).map(
                ([priority, count]) => ({
                  key: priority,
                  label:
                    priority === "none"
                      ? "No priority"
                      : priority[0].toUpperCase() + priority.slice(1),
                  value: count,
                }),
              )}
            />
          </div>
        </div>
      </Section>

      <Section title="Workload" note="Open cards per person.">
        <Table
          head={["Person", "Open", "Urgent or high", "Overdue"]}
          rows={data.workload.map((row) => [
            userName(row.user),
            row.open,
            row.high_priority,
            row.overdue,
          ])}
        />
      </Section>

      <Section title="Due dates" note="Open cards only.">
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Overdue" value={due.overdue} />
          <Stat label="Due in 7 days" value={due.due_this_week} />
          <Stat label="Later" value={due.later} />
          <Stat label="No due date" value={due.no_date} />
        </div>
        <CardList
          cards={due.overdue_cards}
          metric={(card) => `${formatDays(card.days)} late`}
          onOpenCard={onOpenCard}
          empty="Nothing is overdue."
        />
      </Section>

      <Section
        title="Throughput"
        note={`Cards moved to ${doneTitle} each week.`}
      >
        <WeeklyColumns
          weeks={weeks}
          segments={data.throughput.map((week) => [
            { value: week.count, color: BAR_COLOR },
          ])}
          describe={(index) =>
            `Week of ${formatDueDate(weeks[index])}: ${data.throughput[index].count} done`
          }
        />
      </Section>

      <Section
        title="Cycle time"
        note={
          `Cards finished in the last ${data.days} days.` +
          (cycle.missing_done_time
            ? ` ${cycle.missing_done_time} done ${cycle.missing_done_time === 1 ? "card has" : "cards have"} no finish time and ${cycle.missing_done_time === 1 ? "is" : "are"} left out.`
            : "")
        }
      >
        {cycle.completed === 0 ? (
          <Empty>No cards finished in this period.</Empty>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Stat label="Finished" value={cycle.completed} />
              <Stat
                label="Created to done, median"
                value={formatDays(cycle.lead.median_days)}
              />
              <Stat
                label="Created to done, 85%"
                value={formatDays(cycle.lead.p85_days)}
              />
              <Stat
                label="Review to done, median"
                value={formatDays(cycle.review.median_days)}
              />
            </div>
            <div className="mt-4 grid gap-6 sm:grid-cols-2">
              <Table
                head={["Priority", "Cards", "Median"]}
                rows={cycle.by_priority.map((group) => [
                  group.key === "none" ? "No priority" : group.key,
                  group.count,
                  formatDays(group.median_days),
                ])}
              />
              <Table
                head={["Assignee", "Cards", "Median"]}
                rows={cycle.by_assignee.map((group) => [
                  userName(group.user),
                  group.count,
                  formatDays(group.median_days),
                ])}
              />
            </div>
          </>
        )}
      </Section>

      <Section
        title="Review queue"
        note={
          reviewTitle
            ? `Cards in ${reviewTitle}, longest waiting first.`
            : undefined
        }
      >
        <CardList
          cards={data.review_queue}
          metric={(card) =>
            card.days === null ? "unknown" : `waiting ${formatDays(card.days)}`
          }
          onOpenCard={onOpenCard}
          empty="Nothing is waiting for review."
        />
      </Section>

      <Section
        title="Aging and stale work"
        note="Open cards by age, and those unchanged for 14 days or more."
      >
        <BarList
          rows={data.aging.buckets.map((bucket) => ({
            key: bucket.label,
            label: bucket.label,
            value: bucket.count,
          }))}
        />
        <div className="mt-3">
          <CardList
            cards={data.aging.stale}
            metric={(card) => `idle ${formatDays(card.days)}`}
            onOpenCard={onOpenCard}
            empty="No stale cards."
          />
        </div>
      </Section>

      <Section title="Labels">
        {data.labels.length === 0 ? (
          <Empty>No cards have labels.</Empty>
        ) : (
          <Table
            head={["Label", "Open", "Done", "Median cycle"]}
            rows={data.labels.map((row) => [
              row.label,
              row.open,
              row.done,
              formatDays(row.median_cycle_days),
            ])}
          />
        )}
      </Section>

      <Section title="Collaboration" note={`Last ${data.days} days.`}>
        <div className="grid gap-6 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-medium text-muted">
              Board changes per person
            </p>
            {data.collaboration.activity.length === 0 ? (
              <Empty>No activity.</Empty>
            ) : (
              <BarList
                rows={data.collaboration.activity.map((row, index) => ({
                  key: row.user?.id ?? `removed-${index}`,
                  label: userName(row.user, "Removed user"),
                  value: row.count,
                }))}
              />
            )}
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-muted">
              Most discussed cards
            </p>
            {data.collaboration.most_discussed.length === 0 ? (
              <Empty>No comments.</Empty>
            ) : (
              <ul className="space-y-1 text-sm">
                {data.collaboration.most_discussed.map((card) => (
                  <li
                    key={card.id}
                    className="flex items-center justify-between gap-2"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenCard(card.id)}
                      className="truncate text-left text-ink hover:text-blue"
                    >
                      {card.title}
                    </button>
                    <span className="text-xs tabular-nums text-muted">
                      {card.comments}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Section>

      <Section
        title="Flow"
        note="Built from card move history, which starts when this feature was added; earlier moves are not counted."
      >
        <p className="mb-2 text-xs font-medium text-muted">
          Cards per column at the end of each week
        </p>
        <ul className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
          {legend.map((column) => (
            <li key={column.title} className="flex items-center gap-1.5">
              <span
                className="h-2.5 w-2.5 rounded-sm"
                style={{ background: column.color }}
              />
              {column.title}
            </li>
          ))}
        </ul>
        <WeeklyColumns
          weeks={flow.cumulative.map((point) => point.date)}
          segments={flow.cumulative.map((point) =>
            point.counts.map((value, index) => ({
              value,
              color: flowColumns[index].color,
            })),
          )}
          describe={(index) => {
            const point = flow.cumulative[index];
            return `${formatDueDate(point.date)}: ${point.counts
              .map(
                (count, column) => `${snapshot.columns[column].title} ${count}`,
              )
              .join(", ")}`;
          }}
        />
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-xs text-blue">
            Show as table
          </summary>
          <div className="mt-2 overflow-x-auto">
            <Table
              head={["Date", ...snapshot.columns.map((column) => column.title)]}
              rows={flow.cumulative.map((point) => [
                formatDueDate(point.date),
                ...point.counts,
              ])}
            />
          </div>
        </details>

        <div className="mt-5 grid gap-6 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-medium text-muted">
              Average time in each column
            </p>
            <Table
              head={["Column", "Stays", "Average"]}
              rows={flow.time_in_column.map((column) => [
                column.title,
                column.stays,
                formatDays(column.average_days),
              ])}
            />
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-muted">
              Moved to {doneTitle}, by person
            </p>
            {flow.completed_by.length === 0 ? (
              <Empty>No cards finished.</Empty>
            ) : (
              <BarList
                rows={flow.completed_by.map((row, index) => ({
                  key: row.user?.id ?? `assistant-${index}`,
                  label: userName(row.user, "Unknown"),
                  value: row.count,
                }))}
              />
            )}
            <p className="mt-3 text-sm text-ink">
              Reopened: <span className="font-semibold">{flow.reopened}</span>
              <span className="text-xs text-muted">
                {" "}
                (moved out of {doneTitle})
              </span>
            </p>
          </div>
        </div>
      </Section>
    </>
  );
};

type BoardReportsProps = {
  boardId: string;
  onClose: () => void;
  onOpenCard: (cardId: string) => void;
};

export const BoardReports = ({
  boardId,
  onClose,
  onOpenCard,
}: BoardReportsProps) => {
  const [days, setDays] = useState(90);
  const [result, setResult] = useState<{ days: number; data: Reports } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    api.getReports(boardId, days).then(
      (data) => current && setResult({ days, data }),
      (cause) =>
        current && setError(api.errorMessage(cause, "Unable to load reports.")),
    );
    return () => {
      current = false;
    };
  }, [boardId, days]);

  const data = result?.days === days ? result.data : null;

  return (
    <Modal title="Reports" onClose={onClose} size="lg">
      <ModalHeader title="Reports" onClose={onClose} />
      <div className="px-5 py-4">
        <label className="mb-4 flex items-center gap-2 text-sm text-muted">
          Period
          <select
            value={days}
            onChange={(event) => {
              setError(null);
              setDays(Number(event.target.value));
            }}
            className="field !w-auto !py-1"
          >
            {PERIODS.map((period) => (
              <option key={period} value={period}>
                Last {period} days
              </option>
            ))}
          </select>
        </label>
        <ErrorText>{error}</ErrorText>
        {!data && !error && (
          <p className="text-sm text-muted">Loading reports...</p>
        )}
        {data && <ReportBody data={data} onOpenCard={onOpenCard} />}
      </div>
    </Modal>
  );
};

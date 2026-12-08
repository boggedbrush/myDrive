import dayjs from "dayjs";
import formatStorageSize from "../../utils/formatStorageSize";

/** Drive-style short date: "3:30 PM" today, "Dec 5" this year, else "Dec 5, 2024". */
export const formatBrowserDate = (value?: string | Date | null) => {
  if (!value) return "—";
  const date = dayjs(value);
  if (!date.isValid()) return "—";
  const now = dayjs();
  if (date.isSame(now, "day")) return date.format("h:mm A");
  if (date.isSame(now, "year")) return date.format("MMM D");
  return date.format("MMM D, YYYY");
};

/** Long form for tooltips / screen readers. */
export const formatBrowserDateLong = (value?: string | Date | null) => {
  if (!value) return "";
  const date = dayjs(value);
  return date.isValid() ? date.format("MMM D, YYYY h:mm A") : "";
};

/** Drive-style size: "2.3 MB", "86 KB", "12 bytes". */
export const formatBrowserSize = formatStorageSize;

export type RecentGroup =
  | "Today"
  | "Yesterday"
  | "Earlier this week"
  | "Earlier this month"
  | "Earlier this year"
  | "Older";

/** Drive's Recent page grouping. */
export const recentGroupFor = (value: string | Date): RecentGroup => {
  const date = dayjs(value);
  const now = dayjs();
  if (date.isSame(now, "day")) return "Today";
  if (date.isSame(now.subtract(1, "day"), "day")) return "Yesterday";
  if (date.isAfter(now.subtract(7, "day"))) return "Earlier this week";
  if (date.isSame(now, "month")) return "Earlier this month";
  if (date.isSame(now, "year")) return "Earlier this year";
  return "Older";
};

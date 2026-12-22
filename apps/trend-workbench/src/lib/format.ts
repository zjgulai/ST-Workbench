export function formatTimestamp(value: string | null | undefined): string {
  if (!value) return "未测";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (part: number): string => String(part).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function truncateIdentifier(
  value: string | null | undefined,
  length = 8,
): string {
  if (!value) return "未测";
  return value.length <= length ? value : `${value.slice(0, length)}...`;
}

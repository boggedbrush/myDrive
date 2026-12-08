/**
 * Drive-style size, used everywhere sizes are shown: "12 bytes", "86 KB",
 * "2.3 MB", "15 GB" (binary units, one decimal under 100).
 */
const formatStorageSize = (size?: number | null) => {
  if (size === undefined || size === null || Number.isNaN(size)) return "—";
  if (size < 1024) return `${Math.round(size)} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = size / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unit]}`;
};

export default formatStorageSize;

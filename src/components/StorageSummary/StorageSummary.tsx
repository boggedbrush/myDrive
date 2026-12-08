import { useStorageUsage } from "../../hooks/files";
import formatStorageSize from "../../utils/formatStorageSize";
import Tooltip from "../ui/Tooltip";

type Segment = {
  key: "system" | "mydrive" | "free";
  label: string;
  bytes: number;
};

const percentOf = (part: number, total: number) =>
  total > 0 ? Math.max(0, Math.min(100, (part / total) * 100)) : 0;

const StorageSummary = () => {
  const { data: storageUsage } = useStorageUsage();

  const used = storageUsage?.used || 0;
  const total = storageUsage?.total || 0;
  const system = storageUsage?.system || 0;
  const myDrive = storageUsage?.myDrive || 0;
  const free = storageUsage?.free || 0;

  const segments: Segment[] = [
    { key: "system", label: "System", bytes: system },
    { key: "mydrive", label: "myDrive", bytes: myDrive },
    { key: "free", label: "Free", bytes: free },
  ];

  const description = segments
    .map((s) => `${formatStorageSize(s.bytes)} ${s.label}`)
    .join(", ");

  return (
    <section className="storage-summary" aria-labelledby="storage-total">
      <h2 className="storage-summary__total" id="storage-total">
        <span className="storage-summary__used">{formatStorageSize(used)}</span>
        {total > 0 && (
          <span className="storage-summary__of">
            of {formatStorageSize(total)} used
          </span>
        )}
      </h2>

      <div
        className="storage-summary__bar"
        role="img"
        aria-label={description}
      >
        {segments.map((segment) => {
          const width = percentOf(segment.bytes, total);
          if (width <= 0) return null;
          return (
            <Tooltip
              key={segment.key}
              label={`${segment.label}: ${formatStorageSize(segment.bytes)}`}
              placement="top"
              delay={100}
            >
              <span
                className={`storage-summary__segment storage-summary__segment--${segment.key}`}
                style={{ width: `${width}%` }}
              />
            </Tooltip>
          );
        })}
      </div>

      <dl className="storage-summary__legend">
        {segments.map((segment) => (
          <div
            key={segment.key}
            className={`storage-summary__legend-item storage-summary__legend-item--${segment.key}`}
          >
            <dt>{segment.label}</dt>
            <dd>{formatStorageSize(segment.bytes)}</dd>
          </div>
        ))}
      </dl>

      <p className="storage-summary__note">
        System includes storage used by the operating system, applications,
        and data stored outside myDrive.
      </p>
    </section>
  );
};

export default StorageSummary;

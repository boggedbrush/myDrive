import { useStorageUsage } from "../../hooks/files";
import formatStorageSize from "../../utils/formatStorageSize";

const StorageSummary = () => {
  const { data: storageUsage } = useStorageUsage();

  const used = storageUsage?.used || 0;
  const total = storageUsage?.total || 0;
  const system = storageUsage?.system || 0;
  const myDrive = storageUsage?.myDrive || 0;
  const free = storageUsage?.free || 0;
  const systemPercent = total ? Math.min(100, (system / total) * 100) : 0;
  const myDrivePercent = total ? Math.min(100, (myDrive / total) * 100) : 0;

  return (
    <section className="drive-storage-summary" aria-labelledby="storage-total">
      <div className="drive-storage-summary__total" id="storage-total">
        <strong>{formatStorageSize(used)}</strong>
        {total > 0 && <span>of {formatStorageSize(total)} used</span>}
      </div>

      <div
        className="drive-storage-summary__bar"
        role="img"
        aria-label={`${formatStorageSize(system)} System, ${formatStorageSize(
          myDrive
        )} myDrive, ${formatStorageSize(free)} free`}
      >
        <span
          className="drive-storage-summary__segment drive-storage-summary__segment--system"
          style={{ width: `${systemPercent}%` }}
        />
        <span
          className="drive-storage-summary__segment drive-storage-summary__segment--mydrive"
          style={{ width: `${myDrivePercent}%` }}
        />
      </div>

      <dl className="drive-storage-summary__legend">
        <div className="drive-storage-summary__legend-item drive-storage-summary__legend-item--system">
          <dt>System</dt>
          <dd>{formatStorageSize(system)}</dd>
        </div>
        <div className="drive-storage-summary__legend-item drive-storage-summary__legend-item--mydrive">
          <dt>myDrive</dt>
          <dd>{formatStorageSize(myDrive)}</dd>
        </div>
        <div className="drive-storage-summary__legend-item drive-storage-summary__legend-item--free">
          <dt>Free</dt>
          <dd>{formatStorageSize(free)}</dd>
        </div>
      </dl>

      <p className="drive-storage-summary__note">
        System includes storage used by the operating system, applications,
        and data stored outside myDrive.
      </p>
    </section>
  );
};

export default StorageSummary;

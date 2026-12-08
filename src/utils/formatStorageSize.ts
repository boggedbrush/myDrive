const formatStorageSize = (size: number) => {
  if (size >= 1_000_000_000) return `${(size / 1_000_000_000).toFixed(2)} GB`;
  if (size >= 1_000_000) return `${(size / 1_000_000).toFixed(2)} MB`;
  if (size >= 1_000) return `${(size / 1_000).toFixed(2)} KB`;
  return `${size} B`;
};

export default formatStorageSize;

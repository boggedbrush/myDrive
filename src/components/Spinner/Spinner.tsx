import { CircularProgress } from "../ui/Progress";

/** Page/section loading spinner (M3 circular indicator). */
const Spinner = ({ size = 48 }: { size?: number }) => (
  <CircularProgress size={size} />
);

export default Spinner;

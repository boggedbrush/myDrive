import { ComponentType, lazy } from "react";

/**
 * React.lazy that tries a failed dynamic import once more before giving up.
 * A single blip (flaky network) then recovers silently; an offline tab or a
 * stale tab whose hashed chunk no longer exists after a deploy still rejects,
 * and the surrounding LazyBoundary shows a recoverable message.
 *
 *   const SettingsPage = lazyWithRetry(() => import("./SettingsPage"));
 */
const lazyWithRetry = <T extends ComponentType<any>>( // eslint-disable-line @typescript-eslint/no-explicit-any
  factory: () => Promise<{ default: T }>,
) =>
  lazy(() =>
    factory().catch(
      () =>
        new Promise<{ default: T }>((resolve, reject) => {
          setTimeout(() => factory().then(resolve, reject), 600);
        }),
    ),
  );

export default lazyWithRetry;

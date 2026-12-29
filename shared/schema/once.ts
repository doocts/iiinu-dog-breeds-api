/** Runs `read` on the first call and hands every call the same promise. */
export const once = <T>(read: () => Promise<T>): (() => Promise<T>) => {
  let promise: Promise<T> | undefined;
  return () => {
    promise ??= read();
    return promise;
  };
};

// error logging for workers observability.
//
// console.error(err) reached the workers logs as the stack frames alone, without the
// "Error: ..." line, which hid the message (and the upstream status code inside it).
// a plain string keeps it.

/** logs `where: message` on one line, with the message of each error in the cause chain. */
export function logError(where: string, err: unknown): void {
  console.error(`${where}: ${describeError(err)}`);
}

export function describeError(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  // depth cap: a cause chain could loop.
  for (let depth = 0; current !== undefined && depth < 5; depth++) {
    parts.push(current instanceof Error ? `${current.name}: ${current.message}` : String(current));
    current = current instanceof Error ? current.cause : undefined;
  }
  return parts.join(" <- caused by ");
}

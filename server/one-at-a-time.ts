/** Runs a job once for everyone who asks meanwhile. Whoever joins a run that fails gets a run of their own. */
export function oneAtATime(job: () => Promise<void>) {
  let running: Promise<void> | null = null;
  const start = () => {
    running ??= job().finally(() => {
      running = null;
    });
    return running;
  };
  return Object.assign(() => running?.catch(start) ?? start(), {
    settled: () => running?.catch(() => {}),
  });
}

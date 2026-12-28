const appPort = Number(process.env.TRY_PORT || 9470);
const controlPort = Number(process.env.TRY_CONTROL_PORT || 9471);
const originOf = (given: string | undefined, port: number) =>
  new URL(given || `http://localhost:${port}`).origin;

export const settings = {
  appPort,
  controlPort,
  appUrl: originOf(process.env.TRY_URL, appPort),
  controlUrl: originOf(process.env.TRY_CONTROL_URL, controlPort),
};

/** The server reads the address of the world only once, so starting over takes a new process. */
export const START_AGAIN = 75;

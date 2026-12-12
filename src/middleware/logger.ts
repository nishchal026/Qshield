/** Structured logger. Fields are scalars only, so request bodies cannot be logged by accident. */
export type LogFields = Record<string, string | number | boolean | null | undefined>;

export interface Logger {
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
}

const write = (level: string) => (msg: string, fields: LogFields = {}) => {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...fields });
  (level === 'error' ? process.stderr : process.stdout).write(`${line}\n`);
};

export const consoleLogger: Logger = { info: write('info'), warn: write('warn'), error: write('error') };

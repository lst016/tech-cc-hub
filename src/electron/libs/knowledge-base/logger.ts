import log from "electron-log";

type LogPayload = Record<string, unknown> | unknown;

const createContextLogger = (context: string) => ({
  debug: (message: string, payload?: LogPayload): void => log.debug(`[${context}] ${message}`, payload ?? ""),
  info: (message: string, payload?: LogPayload): void => log.info(`[${context}] ${message}`, payload ?? ""),
  warn: (message: string, ...payload: LogPayload[]): void => log.warn(`[${context}] ${message}`, ...payload),
  error: (message: string, ...payload: LogPayload[]): void => log.error(`[${context}] ${message}`, ...payload),
});

/** 宿主日志适配；索引领域代码仍使用上游的 withContext 调用约定。 */
export const knowledgeLoggerService = {
  withContext: createContextLogger,
};

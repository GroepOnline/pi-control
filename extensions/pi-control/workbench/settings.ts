export function workbenchSettings(settings: object) {
  const raw: unknown = Reflect.get(settings, "workbench");
  const source = raw && typeof raw === "object" ? raw : {};
  function integer(name: string, fallback: number, min: number, max: number) {
    const n: unknown = Reflect.get(source, name);
    return typeof n === "number" &&
      Number.isSafeInteger(n) &&
      n >= min &&
      n <= max
      ? n
      : fallback;
  }
  const enabled = (name: string) => Reflect.get(source, name) !== false;
  return {
    autoMs: integer("autoMs", 300, 0, 5000),
    jobTokens: integer("jobTokens", 1024, 1, 2048),
    codeTokens: integer("codeTokens", 2048, 0, 10000),
    warnTokens: integer("warnTokens", 2048, 0, 10000),
    stripAnsi: enabled("stripAnsi"),
    compactLogs: enabled("compactLogs"),
    hints: enabled("hints"),
    repair: enabled("repair"),
  };
}
export type WorkbenchSettings = ReturnType<typeof workbenchSettings>;

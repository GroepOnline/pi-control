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
    housekeeping: enabled("housekeeping"),
    repair: enabled("repair"),
  };
}
export type WorkbenchSettings = ReturnType<typeof workbenchSettings>;

export const preferences = {
  housekeeping: "Local checks",
  repair: "Argument repair",
  hints: "Usage hints",
  compactLogs: "Compact logs",
  stripAnsi: "Strip escapes",
  autoMs: "Auto wait · ms",
  jobTokens: "Job tail · est. tokens",
  codeTokens: "Code Mode · est. tokens",
  warnTokens: "Warn · est. tokens",
} satisfies Record<keyof WorkbenchSettings, string>;

export function adjust(
  settings: WorkbenchSettings,
  key: keyof WorkbenchSettings,
  step: number
) {
  const current = settings[key];
  const values =
    key === "autoMs"
      ? [0, 100, 300, 800, 1500, 3000, 5000]
      : key === "jobTokens"
        ? [128, 256, 512, 1024, 2048]
        : [0, 256, 512, 1024, 2048, 4096, 8192, 10000];
  const next =
    typeof current === "boolean"
      ? !current
      : step > 0
        ? (values.find((n) => n > current) ?? current)
        : (values.findLast((n) => n < current) ?? current);
  return { ...settings, [key]: next };
}

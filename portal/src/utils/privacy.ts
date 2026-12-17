// Quote JSON scalars so nested fields survive a round trip and cannot run as formulas.
export function privacyCsv(data: unknown) {
  const cell = (v: unknown) => '"' + (JSON.stringify(v) ?? "null").replaceAll('"', '""') + '"';
  const rows = ["section,index,json"];
  for (const [key, section] of Object.entries(data && typeof data === "object" ? data : { data })) {
    const entries = Array.isArray(section) ? section : [section];
    entries.forEach((value, i) => rows.push([cell(key), i, cell(value)].join(",")));
  }
  return rows.join("\r\n");
}

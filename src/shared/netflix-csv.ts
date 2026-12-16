import { parse } from "csv-parse/sync";

export type NetflixDateOrder = "auto" | "mdy" | "dmy";
export function parseNetflixCsv(csv: string, order: NetflixDateOrder = "auto") {
  return parseNetflixExport(csv, order).entries;
}
export function parseNetflixExport(csv: string, order: NetflixDateOrder = "auto") {
  const header = csv.replace(/^\uFEFF/, "").split(/\r?\n/)[0];
  const delimiter = header.includes("\t") ? "\t" : header.includes(";") ? ";" : ",";
  const rows = parse(csv, {columns: true, bom: true, trim: true, delimiter, skip_empty_lines: true}) as Array<Record<string,string>>;
  if (!rows.length) throw new Error("The Netflix CSV contains no viewing entries");
  const headers = Object.keys(rows[0]);
  const normalize = (value: string) => value.toLowerCase().replace(/[^a-z]/g, "");
  const titleKey = headers.find(key => normalize(key) === "title");
  const dateKey = headers.find(key => ["date", "starttime", "watchedon", "viewedat"].includes(normalize(key)));
  if (!titleKey || !dateKey) throw new Error("Expected Netflix CSV columns Title and Date (or Start Time)");
  let inferred: "mdy" | "dmy" | null = null;
  if (order === "auto") for (const row of rows) {
    const match = row[dateKey]?.trim().match(/^(\d{1,2})\/(\d{1,2})\/\d{2,4}$/);
    if (!match) continue;
    const evidence = Number(match[1]) > 12 ? "dmy" : Number(match[2]) > 12 ? "mdy" : null;
    if (evidence && inferred && evidence !== inferred) throw new Error("Mixed day/month and month/day dates; choose the correct date format");
    if (evidence) inferred = evidence;
  }
  const skippedRows: number[] = [];
  const entries = rows.flatMap((row, index) => {
    const title = row[titleKey]?.trim();
    if (!title) {skippedRows.push(index + 2); return [];}
    const raw = row[dateKey]?.trim() || "";
    const slash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
    const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?$/);
    let year: number, month: number, day: number;
    if (slash) {
      const dmy = (order === "auto" ? inferred || "mdy" : order) === "dmy";
      month = Number(slash[dmy ? 2 : 1]); day = Number(slash[dmy ? 1 : 2]); year = Number(slash[3]);
      if (year < 100) year += 2000;
    } else if (iso) {year = Number(iso[1]); month = Number(iso[2]); day = Number(iso[3]);}
    else throw new Error(`Row ${index + 2}: unsupported viewing date. Use month/day/year, day/month/year or YYYY-MM-DD`);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (!title || year < 1900 || !Number.isFinite(date.getTime()) || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new Error(`Row ${index + 2}: missing title or invalid viewing date`);
    return [{title, watchedOn: date.toISOString().slice(0,10)}];
  });
  return {entries, skippedRows};
}

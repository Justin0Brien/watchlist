import {describe, it, expect} from "vitest";
import {parseNetflixCsv, parseNetflixExport} from "../src/shared/netflix-csv";

describe("Netflix export formats", () => {
  it("reports blank-title records without rejecting the valid history", () => {
    expect(parseNetflixExport('Title,Date\n" ",4/20/24\nFilm,4/20/24')).toEqual({entries:[{title:"Film",watchedOn:"2024-04-20"}],skippedRows:[2]});
  });
  it("parses older quoted CSV with embedded commas and quotes", () => {
    expect(parseNetflixCsv('Title,Date\r\n"Show: Season 1: A, B and ""C""","9/20/26"\r\n')).toEqual([{title:'Show: Season 1: A, B and "C"',watchedOn:"2026-09-20"}]);
  });
  it("detects day-first dates across the whole file, including ambiguous first rows", () => {
    const rows = parseNetflixCsv('Title,Date\nFirst,01/02/2025\nSecond,21/02/2025');
    expect(rows[0].watchedOn).toBe("2025-02-01");
  });
  it("allows explicit date ordering and ISO timestamps", () => {
    expect(parseNetflixCsv('Title,Date\nFilm,01/02/2025',"dmy")[0].watchedOn).toBe("2025-02-01");
    expect(parseNetflixCsv('\uFEFFTitle;Start Time\nFilm;2025-02-21 12:00:00')[0].watchedOn).toBe("2025-02-21");
  });
  it("rejects invalid dates and missing columns", () => {
    expect(() => parseNetflixCsv('Title,Date\nFilm,2/30/26')).toThrow("Row 2");
    expect(() => parseNetflixCsv('Title,Date\nFilm,4/31/26')).toThrow("Row 2");
    expect(() => parseNetflixCsv('Title,Other\nFilm,unknown')).toThrow("columns");
  });
});

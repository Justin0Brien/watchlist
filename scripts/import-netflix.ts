import fs from "node:fs";
import { importNetflix } from "../src/server/netflix";
for (const filename of process.argv.slice(2)) {
  console.log(JSON.stringify(importNetflix(fs.readFileSync(filename, "utf8"))));
}

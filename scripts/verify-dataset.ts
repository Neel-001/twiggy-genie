import { readDataset, reportDataset } from "./dataset.ts";

console.log(JSON.stringify(reportDataset(await readDataset()), null, 2));

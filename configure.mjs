import {readFile, writeFile, access} from "node:fs/promises";
import {createInterface} from "node:readline/promises";
import {stdin, stdout} from "node:process";

async function configure() {
  for (const path of ["wrangler.json", "setup.sql"]) {
    try { await access(path); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    throw Error(path + " already exists. See the manual setup instructions for existing configurations.");
  }
  const prompt = createInterface({input:stdin, output:stdout});
  try {
    const database = (await prompt.question("D1 database ID printed by Wrangler: ")).trim();
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(database)) throw Error("Expected a D1 database UUID.");
    const source = /^https:\/\/t\.me\/c\/([1-9]\d*)\/[1-9]\d*$/.exec((await prompt.question("Message link from your private Backup channel: ")).trim());
    if (!source) throw Error("Use Copy Message Link on a post in your private backup channel.");
    const target = /^https:\/\/t\.me\/c\/([1-9]\d*)\/([1-9]\d*)\/[1-9]\d*$/.exec((await prompt.question("Message link from the destination photos topic: ")).trim());
    if (!target || Number(target[2]) <= 1 || target[1] === source[1]) throw Error("Choose a dedicated topic in a different private group.");
    const config = JSON.parse(await readFile("wrangler.example.json","utf8"));
    config.d1_databases[0].database_id = database;
    await writeFile("wrangler.json", JSON.stringify(config,null,2)+"\n",{flag:"wx"});
    await writeFile("setup.sql", `INSERT INTO binding(id,source,chat,topic) VALUES(1,'-100${source[1]}','-100${target[1]}',${target[2]});\nINSERT INTO progress(id,next_message,last_message) VALUES(1,1,0);\n`,{flag:"wx"});
    console.log("Created wrangler.json and setup.sql for an empty queue. Continue with the database and deployment commands in the README.");
  } finally { prompt.close(); }
}
configure().catch(error=>{console.error(error.message);process.exitCode=1;});

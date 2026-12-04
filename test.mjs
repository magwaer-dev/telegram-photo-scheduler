import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import test from "node:test";
import {runSlot,slotAt} from "./worker.mjs";
function fixture(){
  const db=new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./schema.sql",import.meta.url),"utf8"));
  db.exec("INSERT INTO binding VALUES(1,'-10011','-10022',2);");
  db.exec("INSERT INTO progress(id,next_message,last_message) VALUES(1,8,13)");
  return {db,env:{ENABLED:"true",BOT_TOKEN:"fixture",DB:{prepare(sql){
    const s=db.prepare(sql);
    const stmt=(...args)=>({first:async()=>s.get(...args),run:async()=>s.run(...args),bind:stmt});
    return stmt();
  }}}};
}
test("all three local slots, concurrent triggers, no backlog, correct topic and exhaustion",async()=>{
  const {db,env}=fixture(),calls=[];
  const fake=async(url,opt)=>{assert.equal(opt.redirect,"manual");assert.ok(url.endsWith("/copyMessage"));calls.push(JSON.parse(opt.body));return Response.json({ok:true,result:{message_id:100+calls.length}})};
  for(const hour of ["07","13","18"]){
    const utc=Date.parse("2026-12-03T"+hour+":00:00Z");
    await Promise.all([runSlot(env,utc,()=>utc,fake),runSlot(env,utc,()=>utc,fake)]);
    await runSlot(env,utc,()=>utc,fake);
  }
  assert.deepEqual(calls.map(c=>c.message_id),[8,9,10,11,12,13]);
  assert.ok(calls.every(c=>c.chat_id==="-10022" && c.message_thread_id===2));
  const next=Date.parse("2026-12-04T07:00:00Z");
  await runSlot(env,next,()=>next,fake);assert.equal(calls.length,6);
  assert.equal(slotAt(next,next+3600000),undefined);
  const summer=Date.parse("2026-07-01T06:00:00Z");assert.equal(slotAt(summer,summer),"2026-07-01/09");
  db.close();
});
test("ambiguous response blocks the second photo and later slots",async()=>{
  const {db,env}=fixture();let sends=0;
  const fake=async()=>{sends++;throw Error("lost response")};
  const time=Date.parse("2026-12-03T07:00:00Z");
  await assert.rejects(runSlot(env,time,()=>time,fake));
  const next=time+6*3600000;await runSlot(env,next,()=>next,fake);
  assert.equal(sends,1);assert.equal(db.prepare("SELECT state FROM progress WHERE next_message=8").get().state,"uncertain");
  db.close();
});


test("countdown follows Moldova clocks across both DST transitions and slot boundaries", async () => {
  const {countdown} = await import("./worker.mjs");
  for (const [time,duration] of [
    ["2026-03-28T18:00:00Z","12h 0m 0s"],
    ["2026-10-24T17:00:00Z","14h 0m 0s"],
    ["2026-12-03T12:59:59Z","0h 0m 1s"],
    ["2026-12-03T13:00:00Z","5h 0m 0s"]
  ]) assert.ok(countdown(Date.parse(time)).includes(duration));
});
test("authenticated private messages receive a countdown; group messages are ignored",async () => {
  const {handleMessage,webhookSecret} = await import("./worker.mjs");
  const {db,env} = fixture();
  const secret = await webhookSecret(env.BOT_TOKEN);
  const call = (type,text,key) => handleMessage(new Request("https://example.com/telegram",{
    method:"POST",headers:{"X-Telegram-Bot-Api-Secret-Token":key},
    body:JSON.stringify({message:{chat:{type,id:17},text}})
  }),env);
  assert.equal((await call("private","/next","wrong")).status,403);
  for (const text of ["/start","/next","hello"]) {
    const reply = await (await call("private",text,secret)).json();
    assert.equal(reply.chat_id,17);
    assert.match(reply.text,/Moldova time/);
  }
  assert.equal(await (await call("supergroup","hello",secret)).text(),"");
  db.close();
});

test("new Backup photos follow archive, deduplicate, and resume after idle slots", async () => {
  const {handleMessage,webhookSecret} = await import("./worker.mjs");
  const {db,env} = fixture();
  const secret = await webhookSecret(env.BOT_TOKEN);
  const post = async (id,chat=-10011,photo=[{}]) => handleMessage(new Request("https://example.com/telegram",{
    method:"POST", headers:{"X-Telegram-Bot-Api-Secret-Token":secret},
    body:JSON.stringify({channel_post:{chat:{id:chat,type:"channel"},message_id:id,photo}})
  }),env);
  db.exec("UPDATE progress SET next_message=13");
  await post(22); await post(18); await post(18); await post(10); await post(15,-999); await post(16,-10011,[]);
  const sent=[];
  const fake=async (_,options)=>{sent.push(JSON.parse(options.body).message_id);return Response.json({ok:true,result:{message_id:100+sent.length}});};
  const slot=async iso=>{const now=Date.parse(iso);await runSlot(env,now,()=>now,fake);};
  await slot("2026-12-03T07:00Z");
  assert.deepEqual(sent,[13,18]);
  await post(18);
  await slot("2026-12-03T13:00Z");
  await slot("2026-12-03T18:00Z");
  assert.deepEqual(sent,[13,18,22]);
  await post(21); await post(29);
  await slot("2026-12-04T07:00Z");
  assert.deepEqual(sent,[13,18,22,21,29]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM extra_photos WHERE sent=0").get().n,0);
  db.close();
});

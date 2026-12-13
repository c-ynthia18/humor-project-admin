import { strict as assert } from "node:assert";
import { readFile, readdir } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";

const migrations = new URL("../../humor-project/supabase/migrations/", import.meta.url);
const sql = (path) => readFile(new URL(path, import.meta.url), "utf8");

test("shared migrations preserve ordering, feed, observability, and access controls", async (t) => {
  const db = await PGlite.create();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create role supabase_auth_admin;
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated;
    create schema storage;
    create table storage.buckets (id text primary key, name text, public boolean);
    create table storage.objects (bucket_id text, name text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql as
      $$ select regexp_split_to_array(name, '/') $$;
    create table public.jokes (id integer);
  `);
  for (const file of (await readdir(migrations)).sort()) await db.exec(await readFile(new URL(file, migrations), "utf8"));
  await db.exec(await sql("../supabase/admin_migration.sql"));
  await db.exec(await sql("../supabase/week7_admin_data.sql"));
  await db.exec(await sql("../supabase/shared_submission.sql"));
  await db.exec(await sql("../supabase/shared_submission.sql"));

  const user = "baadce26-be6a-4e5a-a989-e4362740d039";
  await db.query("insert into auth.users values ($1, 'student@example.edu')", [user]);
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  await db.exec("set role authenticated");
  await assert.rejects(db.query("update profiles set is_superadmin = true"), /permission denied/);
  await assert.rejects(db.query("insert into profiles(id,is_superadmin) values ($1,true)", [user]), /permission denied/);
  await assert.rejects(db.query("select humor_admin_metrics()"), /permission denied/);
  assert.equal((await db.query("update profiles set first_name = 'Test' where id = $1 returning first_name", [user])).rows[0].first_name, "Test");
  await db.exec("reset role");
  await db.query("update profiles set is_superadmin = true where id = $1", [user]);

  await db.exec("set role service_role");
  const scalar = async (query, args = []) => Object.values((await db.query(query, args)).rows[0])[0];
  const provider = await scalar("insert into llm_providers(name) values ('Google') returning id");
  const model = await scalar("insert into llm_models(name,provider_id) values ('gemini-3.5-flash-lite',$1) returning id", [provider]);
  assert.equal(await scalar("select get_active_llm_model()"), "gemini-3.5-flash-lite");
  await db.query("update llm_providers set is_active = false where id = $1", [provider]);
  assert.equal(await scalar("select get_active_llm_model()"), "");
  await db.query("update llm_providers set is_active = true where id = $1", [provider]);
  const orphan = await scalar("insert into llm_models(name) values ('gemini-3.6-flash') returning id");
  const imageModel = await scalar("insert into llm_models(name,provider_id) values ('gemini-3.1-flash-image',$1) returning id", [provider]);
  await db.exec("reset role");
  await db.exec(await sql("../supabase/llm_model_default.sql"));
  await db.exec(await sql("../supabase/consumer_chain_mix.sql"));
  await db.exec("set role service_role");
  assert.equal(await scalar("select provider_id from llm_models where id = $1", [orphan]), provider);
  assert.equal(await scalar("select get_active_llm_model()"), "gemini-3.5-flash-lite");
  await db.query("select set_default_generation_model($1)", [orphan]);
  assert.equal(await scalar("select id from get_default_generation_model()"), orphan);
  await assert.rejects(db.query("select set_default_generation_model($1)", [imageModel]), /active text-capable Gemini/);
  await db.exec("set role authenticated");
  assert.equal(await scalar("select get_active_llm_model()"), "gemini-3.6-flash");
  await assert.rejects(db.query("select set_default_generation_model($1)", [model]), /permission denied/);
  await db.exec("set role service_role");
  assert.equal(await scalar("select count(*)::int from llm_models where is_default"), 1);
  await db.query("update llm_models set is_active = false where id = $1", [orphan]);
  assert.equal(await scalar("select get_active_llm_model()"), "");
  await db.query("select set_default_generation_model($1)", [model]);

  const chain = await scalar("insert into prompt_chains(name, model_id) values ('Photo captions',$1) returning id", [model]);
  const command = (action, id, fields, order, expected) =>
    db.query("select edit_prompt_chain_steps($1,$2,$3,$4,$5,$6)", [chain, action, id, fields, order, expected]);
  await command("add", null, { title: "Observe", role: "user", template: "Describe", input_type: "image", output_type: "text" }, null, null);
  await command("add", null, { title: "Caption", role: "user", template: "Write five captions", input_type: "text", output_type: "text" }, null, null);
  const ids = await scalar("select array_agg(id order by step_order) from prompt_chain_steps");
  const reversed = ids.toReversed();
  await command("reorder", null, null, reversed, ids);
  assert.deepEqual(await scalar("select array_agg(id order by step_order) from prompt_chain_steps"), reversed);
  await assert.rejects(command("reorder", null, null, reversed, ids), /Steps changed/);
  await command("edit", ids[1], { title: "Write captions", role: "user", template: "Write caption choices", input_type: "text", output_type: "text" }, null, null);
  assert.equal(await scalar("select title from prompt_chain_steps where id = $1", [ids[1]]), "Write captions");

  const otherChain = await scalar("insert into prompt_chains(name) values ('Another chain') returning id");
  const saveMix = weights => db.query("select save_consumer_chain_mix($1::jsonb)", [JSON.stringify(weights)]);
  assert.deepEqual((await db.query("select id, has_steps, weight from get_consumer_chain_mix() order by has_steps")).rows, [
    { id: otherChain, has_steps: false, weight: 0 }, { id: chain, has_steps: true, weight: 0 },
  ]);
  assert.equal(await scalar("select choose_consumer_prompt_chain()"), null);
  await assert.rejects(saveMix([{ id: otherChain, weight: 100 }]), /active chains with steps/);
  await db.query("insert into prompt_chain_mix(prompt_chain_id,label,weight) values ($1, 'Existing guidance', 75)", [chain]);
  await saveMix([{ id: chain, weight: 100 }]);
  assert.equal(await scalar("select bool_and(choose_consumer_prompt_chain() = $1) from generate_series(1,20)", [chain]), true);
  await db.query("insert into prompt_chain_steps(prompt_chain_id,step_order,template) values ($1,1,'Another prompt')", [otherChain]);
  await assert.rejects(saveMix([{ id: otherChain, weight: 20 }]), /cannot exceed 100 percent/);
  assert.equal(await scalar("select weight from get_consumer_chain_mix() where id = $1", [otherChain]), 0);
  await saveMix([{ id: chain, weight: 0 }, { id: otherChain, weight: 100 }]);
  assert.equal(await scalar("select choose_consumer_prompt_chain()"), otherChain);
  await db.query("update prompt_chains set is_active = false where id = $1", [otherChain]);
  assert.equal(await scalar("select choose_consumer_prompt_chain()"), null);
  await saveMix([{ id: otherChain, weight: 0 }, { id: chain, weight: 100 }]);
  assert.equal(await scalar("select weight from prompt_chain_mix where label = 'Existing guidance'"), 75);
  await db.query("delete from prompt_chains where id = $1", [otherChain]);
  await db.exec("set role authenticated");
  assert.equal(await scalar("select has_consumer_chain_mix()"), true);
  await assert.rejects(saveMix([{ id: chain, weight: 0 }]), /permission denied/);
  await assert.rejects(db.query("select choose_consumer_prompt_chain()"), /permission denied/);
  await db.exec("set role service_role");

  const run = await scalar("insert into generation_requests (requester_id,prompt_chain_id,model_id,prompt,status,source) values ($1,$2,$3,'run','processing','consumer') returning id", [user, chain, model]);
  await db.query("insert into llm_responses(generation_request_id,model_id,provider_id,response_text,step_order,step_title) values ($1,$2,$3,'real response fixture',1,'Describe the image')", [run, model, provider]);
  const image = "promptsmith/photo.png";
  await assert.rejects(db.query("select complete_prompt_chain_request($1,$2,$3,'gemini-3.5-flash-lite')", [run, image, ["Caption A", "Caption B"]]), /image does not exist/);
  assert.equal(await scalar("select status from generation_requests where id = $1", [run]), "processing");
  await db.exec("reset role");
  await db.query("insert into storage.objects values ('memes',$1)", [image]);
  await db.exec("set role service_role");
  await db.query("select complete_prompt_chain_request($1,$2,$3,'gemini-3.5-flash-lite')", [run, image, ["Caption A", "Caption B"]]);
  await assert.rejects(db.query("select complete_prompt_chain_request($1,$2,$3,'gemini-3.5-flash-lite')", [run, image, ["Duplicate"]]), /no longer processing/);
  const generation = await scalar("select id from generations where caption = 'Caption A' and prompt_chain_id = $1", [chain]);
  assert.deepEqual((await db.query(`
    select g.prompt_chain_id, r.source, l.step_title from generations g
    join generation_requests r on r.id = g.generation_request_id
    join llm_responses l on l.generation_request_id = r.id where g.id = $1
  `, [generation])).rows[0], { prompt_chain_id: chain, source: "consumer", step_title: "Describe the image" });
  await db.exec("reset role");
  await assert.rejects(db.query("delete from storage.objects where name = $1", [image]), /Detach this image/);
  await assert.rejects(db.query("update storage.objects set name = 'renamed.png' where name = $1", [image]), /Detach this image/);
  await db.exec("set role authenticated");
  await db.query("insert into votes(generation_id,user_id,value) values ($1,$2,1)", [generation, user]);
  await db.exec("set role anon");
  const feed = (await db.query("select * from get_generation_feed()")).rows;
  assert.equal(feed.length, 2);
  assert.equal(feed.find(row => row.id === generation).score, 1);

  await db.exec("set role service_role");
  const metrics = await scalar("select humor_admin_metrics()");
  assert.equal(metrics.media, 2);
  assert.equal(metrics.upvotes, 1);
  assert.equal(metrics.popular[0].id, generation);
  assert.deepEqual(metrics.outcomes, [{ label: "completed", total: 1 }]);
  assert.deepEqual(metrics.providers, [{ label: "Google", total: 1 }]);
  await db.exec("insert into allowed_signup_domains(domain) values ('example.edu'); insert into whitelisted_email_addresses(email) values ('reviewer@external.test')");
  await db.exec("set role supabase_auth_admin");
  const eligibility = (email) => scalar("select humor_before_user_created($1)", [{ user: { email } }]);
  assert.deepEqual(await eligibility("STUDENT@EXAMPLE.EDU"), {});
  assert.deepEqual(await eligibility("reviewer@external.test"), {});
  assert.equal((await eligibility("other@external.test")).error.http_code, 403);
  await db.exec("set role service_role");
  await command("delete", ids[0], null, null, null);
  assert.equal(await scalar("select count(*)::int from prompt_chain_steps"), 1);
  await db.query("delete from prompt_chains where id = $1", [chain]);
  assert.equal(await scalar("select count(*)::int from prompt_chain_steps"), 0);
  assert.equal(await scalar("select count(*)::int from generations"), 2);
});

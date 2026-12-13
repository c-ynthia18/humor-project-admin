# Humor Project final submission

Use one Supabase project for all three applications and create one Vercel project for each application directory.

| Environment variable | Meme Caption Lab | Admin Panel | Promptsmith |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Required | Required | Required |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Required | Required | Required |
| `SUPABASE_SERVICE_ROLE_KEY` | | Server only | Server only |
| `GEMINI_API_KEY` | Server only | | Server only |
| `PROMPTSMITH_URL` | Server only, required for weighted chains | | |

Set these in each application's `.env.local` for development and in its Vercel project for deployed environments. The public URL and anon key must point to the same Supabase project in all three apps.

## Database setup

1. Use the existing Meme Caption Lab Supabase project. Confirm the recovered consumer migrations under `humor-project/supabase/migrations` have been applied in filename order. Those migrations assume the original `public.jokes` relation is present.
2. Apply any missing admin migrations in order. Run [admin_migration.sql](supabase/admin_migration.sql), [week7_admin_data.sql](supabase/week7_admin_data.sql), [shared_submission.sql](supabase/shared_submission.sql), [llm_model_default.sql](supabase/llm_model_default.sql), and [consumer_chain_mix.sql](supabase/consumer_chain_mix.sql). For an existing database with the default-model migration applied, run only `consumer_chain_mix.sql`. The older `active_model_connection.sql` is superseded.
3. In Supabase Authentication settings, enable the Google provider. In Google Cloud, add the Supabase callback `https://YOUR_PROJECT_REF.supabase.co/auth/v1/callback` to the OAuth client. In Supabase URL Configuration, add the routes below and the corresponding exact callback for each deployed domain.
   - `http://localhost:3000/auth/callback`
   - `http://localhost:3001/auth/callback`
   - `http://localhost:3002/auth/callback`
4. Sign in with the intended Google account once. In the SQL Editor, grant access to that account by replacing the placeholder below. Sign out and choose a different Google account from the app's login screen if necessary.

   ```sql
   update public.profiles
   set is_superadmin = true
   where id = (select id from auth.users where lower(email) = lower('YOUR_GOOGLE_EMAIL'))
   returning id, is_superadmin;
   ```

5. Under Authentication → Hooks, select `public.humor_before_user_created` as the SQL **Before User Created** hook. An empty signup configuration permits registration. Once either list contains entries, new users need an active matching domain or an individual email exception. Existing accounts can continue signing in.
6. In Admin Panel, configure an active provider named `Google` with API base URL `https://generativelanguage.googleapis.com`. In **LLM models**, select that provider for an active text-capable Gemini model and click **Set as default model**. New consumer captions use that model. Promptsmith uses it when the step and chain have no override. For image output, choose an image-generation model on the chain or step. Check **AI media** for the saved model and **LLM responses** for the model used at each Promptsmith step.
7. To route consumer requests through Promptsmith, set `PROMPTSMITH_URL` in the consumer app's server environment to the Promptsmith origin, such as `http://localhost:3002` for local development. In **Admin records → Chain mix**, set and save the weights for active chains with steps. Choose **Use 100%** to route every request through one chain. The standard meme generator receives any unallocated share. Consumer executions appear under **Generation requests** with the source `consumer` and under **LLM responses** with their step titles and models.

## Start locally

Use Node.js 24 LTS or a compatible newer Node.js version. Run each command in its own terminal.

```sh
cd ~/Downloads/humor-project && npm ci && npm run dev -- --port 3000
cd ~/Downloads/humor-project-admin-main && npm ci && npm run dev -- --port 3001
cd ~/Downloads/promptsmith-prompt-chains-main && npm ci && npm run dev -- --port 3002
```

## Submit

Configure each Vercel project with its own root and environment variables. In each project, open **Settings → Deployment Protection** and disable project-level access gates for the submission URLs. New visitors can reach the login screens and the public consumer feed in Incognito. The Admin Panel and Promptsmith still require a superadmin account.

For a cross-app demo, create a Promptsmith chain with an image-to-text first step, then text-to-text steps. In Admin, give that chain 100% consumer weight and run Meme Caption Lab with a new upload. The final chain text becomes the caption. If the text provides no song, a separate song-only step appears in LLM responses. Keep the final caption within 500 characters. Prompt guidance stored on a chain still uses its own relative weights.

Media records and storage files can be managed independently. Deleting a caption keeps the image available in the Admin image library. The library blocks deletion while any generated media references the image. Replacing an image keeps its existing path.

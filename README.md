# CRM cleanup

The same student is in the CRM twice, once as محمد أحمد and once as Mohammed Ahmed, with the phone number typed two different ways. This tool finds both records and shows why they match. A person decides, then n8n updates Airtable and HubSpot. Every run can be undone.

**[Try it](https://crm-cleanup.mosalah-77.workers.dev)** · [Watch the demo](#demo) · [n8n workflows](n8n/workflows) · [Matching rules](public/rules.js)

![A real run: matches are approved, n8n writes them, crashes halfway, restarts and writes nothing twice](docs/walkthrough.gif)

This is a portfolio project. The training centre and everyone in its lists are made up, and no business uses this. The Airtable base and the HubSpot account behind it are real.

## Demo

https://github.com/user-attachments/assets/3508c43c-ff08-4688-bde1-d1403f01db3d

The video is 100 seconds long, with captions and no sound. It shows one run from start to finish, with the Airtable table before, after and undone. The waiting parts are sped up and labelled. The file is also in [docs/demo.mp4](docs/demo.mp4).

## Try it

1. Pick one of three messy lists and go through the matches. The contact detail they share is in colour.
2. Open **Write**, choose something to go wrong, and send the job.
3. Watch n8n work through it, then undo it.

n8n runs on my Mac. When the Mac is asleep the page says so, keeps your job for up to 24 hours, and offers a recorded run to watch.

## How a job travels

![The browser sends choices to a Cloudflare Worker, which keeps the jobs. n8n on my Mac asks the Worker for work every 15 seconds, then writes to Airtable and HubSpot.](docs/how-a-job-travels.png)

n8n always calls out, so nothing on the internet can reach the machine it runs on.

![The n8n workflow that writes one job: set the stage, read before writing, write then report](docs/n8n-workflow.png)

There are four workflows: one looks for jobs, one writes a job, one puts the demo list back to its starting state, and one reports a crash to the page.

## What can go wrong

You can trigger each of these from the page.

| Problem | What happens |
|---|---|
| The CRM says "too many requests" | n8n reads the waiting time from the reply, waits, then reads the records again before it retries. The page counts down. |
| Someone edits a record after you reviewed it | n8n compares every field with what you saw. If one differs, it skips that person and says so. |
| n8n dies after writing but before reporting | On restart it finds the new values already there and moves on, so nobody is written twice. |
| You approved the wrong match | Undo puts the old values back, newest first. It skips records that were edited after the run. |

The rate limit, the colleague's edit and the crash are staged and labelled as pretend in the log. The edit really changes the Airtable record, and the rate limit is a real 429 reply from my own Worker, so n8n handles both through its normal path.

There is one gap I can't close. n8n reads a person's records and writes them about a second later, and an edit inside that second would be overwritten.

## Matching rules

There is no AI in the matching. The first row that fits decides.

| # | Two records have | Result |
|---|---|---|
| 1 | Both emails and both phones, and all of them differ | Separate |
| 2 | The same email or phone, and names that agree | Likely the same |
| 3 | The same email or phone, but different names | A person checks. It could be a sibling or a shared office |
| 4 | The same name, course and start date, with a contact detail missing | A person checks |
| 5 | Anything else, including only the same name | Separate |

Names agree after cleaning: Mohammed, Muhammad and Mohamed are one name, "Abd El Rahman" and "Abdelrahman" are one name, and a table of 42 names links Arabic and English spellings. Names that aren't in the table never match across scripts. The original spelling stays on the record.

A date like 03/04/2026 could be April or March, so it is flagged and left alone.

## Test results

Each list has an [answer key](answers) that records who each row was made from. `npm run score` compares the rules with it, pair by pair.

| List | Records | Same-person pairs | Likely, and right | Likely, and wrong | Sent to a person | Missed |
|---|---|---|---|---|---|---|
| Two branches | 80 | 13 | 10 | 0 | 3 (2 were the same person) | 1 |
| Two languages | 60 | 8 | 5 | 0 | 3 (2 were the same person) | 1 |
| HubSpot and a partner | 90 | 8 | 7 | 0 | 5 (none were the same person) | 1 |

I wrote the lists myself, so these numbers show that the rules do what I meant them to. They don't predict how the rules would do on a real company's data.

Two of the misses are people who changed both their email and their phone. The third has a name outside the table and no contact detail in common.

`npm test` runs 20 checks on the rules and on the queue: who may call it, what a visitor may send, restart, undo and the limits, including requests that arrive at the same moment.

## Security

- A visitor sends choices, never values. The Worker works out every value from the sample lists, and n8n works it out again from the live records and refuses to write if the two differ.
- The CRM keys live in n8n's encrypted credentials. The Worker never has them.
- n8n and the Worker share a separate key, stored as a Worker secret.
- The HubSpot key can read and write contacts, and nothing else I have tried with it. The Airtable token can only open one base.
- Cloudflare Turnstile checks visitors, five jobs can wait at once, and live runs stop before the month's free Airtable calls run out.

## Run your own

You need Node.js 22.13 or newer, n8n 2.x, and free Airtable, HubSpot and Cloudflare accounts.

1. In Airtable, make a table called `Enrolments` with these text fields: `record_key`, `list`, `name`, `name_ar`, `email`, `phone`, `course`, `start_date`, `status`, `source`, `duplicate_of`.
2. In HubSpot, add two contact properties: `demo_key` with unique values turned on, and `duplicate_of`.
3. In n8n, add three credentials: an Airtable token, a HubSpot service key, and a Header Auth called `x-n8n-key` with a long random value.
4. Copy `n8n/config.example.json` to `n8n/config.local.json` and fill in your page address, base ID and credential IDs.
5. Create a D1 database and a Turnstile widget, and put your own IDs in `wrangler.jsonc`. Then run `npx wrangler d1 migrations apply crm-cleanup --remote`, set the secrets `N8N_KEY` and `TURNSTILE_SECRET`, and deploy.
6. `node scripts/build-workflows.js --local` writes `n8n/.build/all.json`. Import it into n8n and publish the four workflows.

For local work, put the two secrets in `.dev.vars` and run `npm run dev`.

## When it stops

- **The page says n8n was last seen a while ago.** The Mac is asleep or n8n is off. Jobs wait for 24 hours.
- **A run says it stopped.** Press Restart. It checks each record before going on.
- **A person is marked as refused.** The CRM rejected the change. The log has the status code, and n8n's execution list has the full reply.

## Fonts and marks

[Hanken Grotesk](https://github.com/marcologous/hanken-grotesk) and [IBM Plex Sans Arabic](https://github.com/IBM/plex), both under the SIL Open Font License. The Airtable, HubSpot and n8n marks belong to their owners.

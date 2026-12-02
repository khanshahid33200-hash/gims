# School Mock Test + Admin Panel

An online mock test for your students and an admin panel where you see every student's details and score.

- **Student page** (`/`): students enter name*, mobile*, email (optional) and city*, then write the 100-question test with a timer and question palette. Answers save to the server every few seconds, so a dead battery or refresh doesn't lose them. They can resume on another phone with the same details.
- **Admin page** (`/mrshahidbabu`): email + password login. Shows who registered, who is writing right now, scores, ranks, accuracy and time taken. Search and filter by class, open any student to see all 100 answers, download everything as an Excel-ready CSV, and see which questions students found hardest.
- **Settings** (in the admin page): open or close the test, set an access code so only your students can start, allow one attempt per student, and choose whether students see the correct answers after submitting.

The answer key stays on the server and is scored there, so students can't find it in the page.

## Folder layout

| Path | What it is |
| --- | --- |
| `public/index.html` | Student test page |
| `public/mrshahidbabu.html` | Admin panel |
| `api/test.js` | Student API: start, autosave, submit |
| `api/admin.js` | Admin API: login, results, settings, delete |
| `lib/questions.js` | **The 100 questions and answer key.** Edit this to change questions. |
| `lib/config.js` | Test title, branding, duration and marking (+1 / −0.25) |
| `lib/store.js` | Saves data to Upstash Redis on Vercel, or a local file when testing |
| `dev-server.js` | Runs the site on your own computer for testing |
| `test/api.test.js` | Automated checks (`npm test`) |

## Try it on your computer

Needs Node.js 18 or newer. No packages to install.

```bash
cd mock-test
npm run dev
```

Open http://localhost:3000 for the student page and http://localhost:3000/mrshahidbabu for the admin panel. Locally, the login comes from a git-ignored `.env` file with `ADMIN_EMAIL=...` and `ADMIN_PASSWORD=...`. Test data is saved in `mock-test/.data/db.json`.

## Put it online with Vercel

1. Go to [vercel.com](https://vercel.com), sign in with GitHub, and click **Add New → Project**.
2. Import the `Nitya-Dhakar/Nitya-Dhakar` repository.
3. Set **Root Directory** to `mock-test`. Leave **Framework Preset** as **Other** and the build settings empty.
4. Under **Environment Variables**, add `ADMIN_EMAIL` and `ADMIN_PASSWORD` (the admin login).
5. Click **Deploy**.
6. Add the database: in the project, open the **Storage** tab, choose **Upstash → Redis** (free plan), create it and connect it to this project. This adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` automatically.
7. Open **Deployments**, click the three dots on the latest one, and choose **Redeploy** so it picks up the database.
8. Visit `https://<your-project>.vercel.app/mrshahidbabu`, log in, and in **Settings** set an access code. Copy the student link from there and share it with your class along with the code.

Until steps 6–7 are done, the student page says "The test is not ready yet", and the admin page refuses to log in until `ADMIN_EMAIL` and `ADMIN_PASSWORD` are set.

**Capacity:** 100–200 students writing at the same time is well within the free Vercel and Upstash plans. A 200-student test uses roughly 15,000 database requests.

## Running a test day

1. Before the test: in Admin → Settings, tick **Test is open** and set the access code.
2. During the test: the Results tab refreshes every 30 seconds. "Writing now" shows each student's answered count and time left.
3. After the test: untick **Test is open**. Anyone who didn't press Submit is scored automatically from their saved answers when the 2 hours run out (status "Time over").
4. Download the CSV for your records.
5. If a student needs to retake, open their row and choose **Delete this result**.
6. For a new batch, download the CSV, then use **Clear all results** in Settings.

## Changing the questions

Edit `lib/questions.js`. Each question is:

```js
{"q": "Question text", "o": ["Option A", "Option B", "Option C", "Option D"], "a": 1}
```

`a` is the correct option: 0 = A, 1 = B, 2 = C, 3 = D. You can use any number of questions. For a new test, also change `id` in `lib/config.js` (for example `gims-mock-2`) so its results are kept separate from the old test. Commit the change and Vercel redeploys automatically.

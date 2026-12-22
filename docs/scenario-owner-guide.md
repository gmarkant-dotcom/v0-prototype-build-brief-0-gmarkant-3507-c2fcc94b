# Try Ligament with a test project: owner guide

This tool builds a made-up project in **staging** (the practice copy of the database), so you can
look at any stage of the product without touching real customers. It refuses to run against
production. No email is sent and no AI (artificial intelligence) model is called.

You need a terminal opened in the folder of this project that holds the `.env.scenario` settings
file. You never need to open that file.

## 1. Start the app

```bash
pnpm scenario:serve
```

Wait for the line that says **Ready**. Leave this terminal open: the app runs as long as it does.
Use a **second terminal**, in the same folder, for everything below.

## 2. Create a project at the stage you want

```bash
pnpm scenario:create --stage delivery
```

Change the last word to choose the stage:

| Word | What you get |
|---|---|
| `draft` | An agency with two vendors, a client, a project and a budget |
| `broadcast` | The RFP (request for proposal) has been sent and both vendors opened it |
| `bids` | Both vendors have bid and one is shortlisted |
| `awarded` | Vendor 1 has won and a deposit is scheduled |
| `onboarding` | Vendor 1 has received its onboarding package |
| `delivery` | Vendor 1 has reported progress twice |

Each stage includes everything before it.

## 3. Find who to sign in as

```bash
pnpm scenario:show
```

This lists every test project, the email address for each person, and the file that holds the
passwords. Passwords are only in that file. It looks like this, with your own run id:

```
.scenario/runs/<run id>/secrets.json
```

Open it in a text editor and copy the password on the line named after the person
(`agencyAdmin`, `vendor1` and so on), without the quotation marks.

## 4. Look at it as the agency

1. Open <http://localhost:3100/auth/login>.
2. Sign in with the **Agency A admin** address and the `agencyAdmin` password.
3. Follow the six steps in the side menu. The project is called **Spring Launch Film**.

## 5. Look at it as the vendor

1. Open a **private browser window**, so both people can stay signed in.
2. Open <http://localhost:3100/auth/login> there.
3. Sign in with the **Vendor 1** address and the `vendor1` password. Vendor 1 is the one who wins.
   Vendor 2 is the one who loses.

## 6. Run the smoke test (a quick check of the whole path)

```bash
pnpm scenario:smoke
```

It makes its own project, goes through all six stages and prints PASS or FAIL for each check, with
totals at the end. Failures listed under "known defect" are app bugs already written up in
`docs/scenario-tool-report.md`. Anything under "failing with no known cause" is new.

## 7. Clean up

Copy the run id from `pnpm scenario:show`, then:

```bash
pnpm scenario:clean --run <run id>
```

Look for the line that starts with **PROOF**. It confirms that only that project was removed and
that everything else is unchanged. Do not create or edit anything while it runs.

## 8. Stop the app

Go to the first terminal and press **Control + C**.

## If something goes wrong

- **"Refusing to start"**: the lines under it say what is missing. Nothing was changed.
- **"No scenario server marker"**: the app is not running. Do step 1 first.
- **Uploading a file fails**: staging has no file storage set up yet. Everything else works.

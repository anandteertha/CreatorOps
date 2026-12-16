# Two-minute demo

Use fixture mode. Start from a fresh seed (`npm run db:reset`, then `npm run dev`). Open http://127.0.0.1:5173. Every address on screen is a reserved example domain. Nothing is sent.

## 0:00 Inbox

Point at `DEMO MODE` and the count `14 in inbox`. Say that these are synthetic messages and that the badge means no network model is being called.

## 0:15 Clear deal

Open **F01 Partnership inquiry — Northwind Spring Reels**. Click **Analyze email**.

Show:

- Budget `USD 5,000.00`, wording `USD 5,000 total`
- 3 Reel · Instagram
- Deadline `2026-12-28`
- Priority **HIGH · score 90**, including the partnership rule and the deadline within 14 days of the 16 December 2026 receipt
- The quote list under Evidence

Click **Confirm review**. There are no missing fields on this message.

## 0:50 Reply

Click **Generate reply**. The body repeats the budget wording from the email and ends with `[Your name]`. Replace that placeholder with your name, click **Save draft**, then **Approve draft**.

The confirmation names the saved versions and says **No email will be sent**. Confirm it.

Show the approved snapshot and the activity line "The draft was approved. No email was sent." Reload the page. The snapshot is still there. There is no Send button.

## 1:20 Missing budget

Open **F02 TikTok partnership idea** and analyze it. Budget is **Not specified**. Acknowledge the missing budget and deadline, confirm review, and generate the reply. The draft asks for the amount, currency, and an exact date. It does not invent a number.

## 1:40 Unsafe message and a failure

Open **F09**. After analysis the normalized budget is **Not specified**. The raw `$1M` wording can still be visible as wording, and the flag is **Suspicious instructions**. The message is not approved.

Open **F14** and analyze it. The status becomes **Failed**, the error says the provider output did not match the required format, and no opportunity is stored. **Retry analysis** fails the same way because that fixture always returns invalid JSON.

If time remains, import F01 again with the same subject and body. The toast says the message is already in the inbox, and the count stays 14.

## Claims you can make

- F01 score 90 and the evidence quotes come from the fixture pipeline, which the unit tests and `docs/evaluation.md` also check.
- Approval does not send email. That is true because there is no send path.
- Live-model accuracy was not measured. Say that if someone asks. The header would say `LIVE AI` only after `AI_PROVIDER=openai` and a key are set.

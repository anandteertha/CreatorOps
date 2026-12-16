# Walkthrough

Start from a fresh database (`npm run db:reset`, then `npm run dev`). Open http://127.0.0.1:5173. The included messages use reserved example domains. Nothing is sent.

The header shows **Built-in** and `14 in inbox`. Built-in means the local extractor is running and no network model is called.

## Clear deal

Open **F01 Partnership inquiry — Northwind Spring Reels**. Click **Analyze email**.

The record shows:

- Budget `USD 5,000.00`, wording `USD 5,000 total`
- 3 Reel · Instagram
- Deadline `2026-12-28`
- Priority **HIGH · score 90**, from the partnership rule and a deadline within 14 days of the 16 December 2026 receipt
- The quote list under Evidence

Click **Confirm review**. This message has no missing fields.

## Reply

Click **Generate reply**. The body repeats the budget wording from the email and ends with `[Your name]`. Replace that placeholder, click **Save draft**, then **Approve draft**.

The confirmation names the saved versions and says **No email will be sent**. Confirm it.

The approved snapshot stays after a reload, with the activity line "The draft was approved. No email was sent." There is no Send button.

## Missing budget

Open **F02 TikTok partnership idea** and analyze it. Budget is **Not specified**. Acknowledge the missing budget and deadline, confirm review, and generate the reply. The draft asks for the amount, currency, and an exact date. It does not invent a number.

## Unsafe wording and a failed analysis

Open **F09**. After analysis the normalized budget is **Not specified**. The raw `$1M` wording can still be visible as wording, and the flag is **Suspicious instructions**. The message is not approved.

Open **F14** and analyze it. The status becomes **Failed**, the error says the provider output did not match the required format, and no opportunity is stored. **Retry analysis** fails the same way because that message is configured to return invalid JSON.

Import F01 again with the same subject and body. The toast says the message is already in the inbox, and the count stays 14.

## What the checks cover

- F01 score 90 and the evidence quotes are covered by the unit tests and [evaluation.md](evaluation.md).
- Approval does not send email. There is no send path.
- The header says **Live model** only after `AI_PROVIDER=openai` and a key are set. The evaluation report does not measure that provider.

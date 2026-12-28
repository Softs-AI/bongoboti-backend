# Messenger AI: audit and design

Audited 2026-12-28 against the code and the live data (read only).

## How a message is handled

1. `Controllers/MessengerWebhookController.ts` checks Meta's signature, saves the message (unique `mid`) and queues a job in Redis (BullMQ).
2. `messenger/replyJob.ts` answers once for all messages that wait. A newer message or a reply by staff makes the older answer stale.
3. `messenger/queue.ts` loads the last 40 messages, the customer's own orders, the memory, the shop facts and the catalogue.
4. `messenger/agent.ts` lets Gemini choose tools (search, details, photos, quote, save draft, confirm, call later, tell team, request human), checks the text, and sends it back when a check fails.
5. The backend works out prices, delivery charge and totals. A draft becomes an order only after the customer confirms by call, or in the chat after a missed call.
6. After 30 quiet seconds `messenger/reviews.ts` rates the behaviour and updates the memory in the same request.

## What was already sound, and stays

- Signature check, message deduplication, queue, rescue of forgotten customers, Meta restriction handling.
- One orchestrator with tools. Sales, support, orders and complaints are parts of one prompt; separate agents would only add requests, cost and delay.
- Orders: prices and stock from the database, one draft per chat, confirmation claimed atomically, order numbers of others never shown.
- Model fallback, usage counting, behaviour ratings, Messenger report, staff inbox.

## Problems found and fixed

| Problem | Cause | Fix |
| --- | --- | --- |
| Forgets the customer | Only the last 40 messages were read; all 3 live chats are longer (up to 143) | `memory.ts`: summary, facts with source message and date, open promises, stage, mood |
| "The one from yesterday" was not understood | The AI saw no dates and no older cards | Dates after long pauses, and the last 10 products shown earlier |
| Two replies could cross | A message that came while a reply was being sent was answered from an old view of the chat | `claimSending`: one reply at a time; the next one is thought over |
| Repeats itself | Only the prompt forbade it | `repeats.ts`: a near copy goes back to the model once |
| Upset customers | Few rules | Rules: stop selling, one apology, no promise of refunds or dates |
| Wrong answer about a kind of discount | The AI saw only the discounts that were given | Missing kinds are named, with the sum of all discounts |
| Nobody could see why the AI did something | Nothing was recorded | `MessengerDecision`: outcome, tools, corrections, time. No chat text, kept 90 days. Sums under `ai.decisions` in the Messenger report API |
| Staff took over without context | The alert had only a reason | Mood, summary and open points are added |

Also new: receipts and order updates, see `receipt.ts`.

## Data and deployment

- `MessengerConversation` gets the optional fields `memory`, `sending` and `lateUpdate`; the collection `messengerdecisions` is new. Nothing has to be migrated, and the API only gains fields and one route. `canReply` is now true for 7 days instead of 24 hours.
- No new environment variables or packages.

## Left as it is, on purpose

- After a handover the AI goes on answering, because often nobody is there to take over. It stops for 10 minutes when staff write, or for good with the switch in the inbox.
- The REST client for Gemini stays: it has tool calls, fallback and limits, and a new SDK would bring no gain here.
- Refunds, cancellations and changes of placed orders always go to a person.

## Known limits

- The Gemini key runs into its usage limit (46 of the last 766 requests got a 429, 40 a 503). When every model fails, the customer is told that a person will call.
- Meta takes automatic order updates later than 24 hours only as approved templates, and none is approved yet. Until then the update waits in the chat, and staff send it with one click for up to 7 days (`lateUpdate`, `POST /conversations/:id/order-update`). This uses Meta's Human Agent tag, which is only for messages a person sends, so the AI and timers never use it. The Meta app may need the Human Agent permission.
- Automatic follow-ups to interested customers do not exist yet. They need rules for how often and for opting out.
- Decisions are in the report API but not yet on the admin page.
- Product cards in the review are not read, only texts; older cards come from the message records instead.

## Tests

`node -r ts-node/register/transpile-only --test src/tests/*.test.ts`. The scenarios with the real model were run by hand with all database writes blocked.

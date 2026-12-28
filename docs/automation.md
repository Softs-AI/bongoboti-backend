# Admin and automation additions

What was added on top of the existing panel, and how it behaves.

## Automation rules (`src/automation`, `/v1/admin/automations`)

A rule has a start, conditions, a delay, one action and a daily limit. Super admins and admins make them on the Automation page. A new rule is off.

| Starts when | Actions |
| --- | --- |
| New order, order reaches a status, unfinished order | notify, Messenger, SMS |
| Interested Messenger customer goes quiet | notify, Messenger |
| Messenger customer waits for a person, low stock | notify |
| Back in stock | notify, SMS to those with it on their wishlist |

- `find.ts` looks once a minute. Only what happens after a rule is turned on (or changed) counts.
- Every match is a run in `automationruns` with a unique key (rule and subject), so it happens once, on any number of servers.
- Right before acting it looks again: a customer who ordered, wrote or was helped meanwhile is skipped, with the reason in the history.
- Customers are written to from 9 AM to 9 PM in Dhaka.
- Reminders (unfinished order, quiet chat, stock, and anything a day or more after an order) keep to the opt-out list and to one message per customer in 24 hours over all rules, and one of the same rule in 7 days.
- Messenger messages go only within 24 hours of the customer's last message. The human agent tag is never used here.
- A message to a customer that comes more than 6 hours too late, as after the server was down, is not sent.
- The SMS gateway refusing is tried three times. No answer, or a restart in between, is a failure without a second try, because the message may have gone out. Admins get one notification an hour per failing rule.

## Messenger inbox

Give a customer to somebody, mark as urgent, notes for the team, no automatic follow-ups, and a filter for unread, urgent, mine and given to nobody. Each call for a person is kept in `messengercases` from when it opens until a reply or "Mark as done", which gives the settle times in the Messenger report.

The person who gets a customer hears of it in the notifications, which only super admins and admins see. Others use "Given to me".

The list shows how the newest order of each customer stands, a half done order, and "About to order" (the AI reads it in a chat of the last 7 days, with no open order). The filter has the same. The name or the bag icon opens all their orders, also those with the same mobile number that were not made in the chat.

## Advance AI, Messenger AI and customers

- Advance AI answers about stock (`stock_alerts`) and the team, the AI and open cases (`messenger_team_report`). Both only read.
- The Messenger AI has `similar_products`: in stock, most alike by attributes, category and price.
- The customer page shows what Messenger knows: notes, mood, rating and cases. It is linked through orders made in Messenger.

## Database

New collections, made by themselves: `automationrules`, `automationruns` (180 days), `automationoptouts`, `messengercases`. New optional fields on conversations: `assignedTo`, `urgent`, `notes`, `noFollowUps`. No migration, no new environment variables, no new packages. Deploy the backend before the admin.

## Not included

- Campaigns to a whole segment, such as for a festival, and their results. Needs a choice about SMS cost and consent first; the SMS panel can still send by hand.
- Messenger messages later than 24 hours, apart from order updates: needs templates that Meta approved.
- Call recordings and transcripts: the call engine sends results only.
- Net profit with every cost: the profit report covers what the shop records.

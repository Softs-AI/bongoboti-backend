/**
 * Daily birthday greeting job.
 *
 * Every midnight in Bangladesh it asks "whose birthday is today?" and sends
 * each of them one SMS. The lookup is served by the sparse
 * `{ birthMonth, birthDay }` index on Users, so the sweep costs one indexed
 * read no matter how large the collection grows.
 *
 * SMS is the channel because it is the only one that can reach a single
 * customer: FCM tokens are stored without a user, and there is no mail
 * transport in the project.
 */

import moment from "moment-timezone";
import Users from "../Models/UserModels";
import { isBengaliText } from "./isBanglaText";
import { SendMessageToSingleNumber } from "./SendMessage";

/** Bangladesh Standard Time. UTC+6 year round — no daylight saving to track. */
const TIMEZONE = "Asia/Dhaka";

/** Gap between sends, so a busy birthday does not burst the SMS gateway. */
const SEND_GAP_MS = 250;

let timer: NodeJS.Timeout | undefined;
/** Guards the startup sweep against overlapping with the midnight run. */
let running = false;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Bengali names come back as a script the SMS gateway bills as unicode, and the
 * rest of the shop's messages already fall back to "Sir/Maam" for them.
 */
export const buildGreeting = (name: string) => {
  const firstName = name?.split(" ")[0];
  const salutation =
    !firstName || isBengaliText(firstName) ? "Sir/Maam" : firstName;

  return `Happy Birthday ${salutation}!\n
Wishing you a beautiful year ahead from Bongoboti Family.\nEnjoy 10% off your next order with code BDAY10.\n
Shop: https://bongoboti.com`;
};

/**
 * Users whose birthday falls on `today` and who have not been greeted yet this
 * year.
 *
 * A 29 February birthday has no date at all in a common year, so those
 * customers are folded into 1 March instead of being skipped for three years.
 *
 * Deliberately not filtered by role: a birthday is only on an account because
 * someone entered it in their profile, and staff accounts shop here too.
 */
export const buildTodaysBirthdayQuery = (today: moment.Moment) => {
  const dates: Array<{ birthMonth: number; birthDay: number }> = [
    { birthMonth: today.month() + 1, birthDay: today.date() },
  ];

  const isFirstOfMarch = today.month() === 2 && today.date() === 1;
  if (isFirstOfMarch && !today.isLeapYear()) {
    dates.push({ birthMonth: 2, birthDay: 29 });
  }

  return {
    $or: dates,
    // Claimed below with the same field, so a restart mid-sweep never sends twice.
    lastBirthdayGreetingYear: { $ne: today.year() },
    mobileNumber: { $nin: ["", null] },
    isSuspended: { $ne: true },
  };
};

/**
 * The SMS gateway answers HTTP 200 even when it refuses the message — a bad key
 * comes back as {"Status":"109","Text":"Invalid api key/secret key"}. Only
 * Status "0" ("ACCEPTD") means the message was really queued, so anything else
 * has to count as a failure or a rejected send would look delivered.
 */
export const readGatewayStatus = (response: any): string | undefined => {
  if (!response) return undefined;
  if (typeof response === "object") return String(response.Status);
  try {
    return String(JSON.parse(response).Status);
  } catch {
    return undefined;
  }
};

export interface BirthdayGreetingSummary {
  date: string;
  found: number;
  sent: number;
  failed: number;
}

/**
 * Sends today's greetings. Safe to call at any time and any number of times —
 * each user is claimed for the current year before the SMS goes out, so only
 * one call can ever send to them. That also makes the startup call a catch-up
 * for a server that was down at midnight.
 */
export const sendBirthdayGreetings =
  async (): Promise<BirthdayGreetingSummary> => {
    const today = moment.tz(TIMEZONE);
    console.log(
      `🎂 Birthday greeting sweep starting for ${today.format("YYYY-MM-DD")}`,
    );
    const summary: BirthdayGreetingSummary = {
      date: today.format("YYYY-MM-DD"),
      found: 0,
      sent: 0,
      failed: 0,
    };

    if (running) return summary;
    running = true;

    try {
      const birthdayUsers = await Users.find(
        buildTodaysBirthdayQuery(today),
      ).select("_id name mobileNumber");
      summary.found = birthdayUsers.length;

      for (const user of birthdayUsers) {
        // Claim first: a crash between the claim and the send costs one missed
        // greeting, while sending first would risk texting a customer twice.
        const claimed = await Users.findOneAndUpdate(
          { _id: user._id, lastBirthdayGreetingYear: { $ne: today.year() } },
          {
            $set: {
              lastBirthdayGreetingYear: today.year(),
              lastBirthdayGreetingAt: new Date(),
            },
          },
        );
        if (!claimed) continue;

        const response = await SendMessageToSingleNumber({
          phoneNumber: user.mobileNumber,
          message: buildGreeting(user.name),
          userId: user._id.toString(),
        });

        // A network error is swallowed by the sender and comes back undefined;
        // a refusal comes back as a 200 with a non-zero status. Either way the
        // claim is released so the next sweep retries this customer today.
        const gatewayStatus = readGatewayStatus(response);
        if (gatewayStatus !== "0") {
          summary.failed += 1;
          console.log(
            `birthday greeting rejected for ${user.mobileNumber}:`,
            response === undefined ? "no response" : JSON.stringify(response),
          );
          await Users.updateOne(
            { _id: user._id },
            {
              $unset: {
                lastBirthdayGreetingYear: "",
                lastBirthdayGreetingAt: "",
              },
            },
          );
          continue;
        }

        summary.sent += 1;
        await sleep(SEND_GAP_MS);
      }

      console.log(
        `🎂 Birthday greetings ${summary.date}: ${summary.sent} sent, ${summary.failed} failed of ${summary.found} found`,
      );
    } catch (error: any) {
      console.log("birthday greeting sweep failed", error?.message);
    } finally {
      running = false;
    }

    return summary;
  };

export const msUntilNextDhakaMidnight = () =>
  moment.tz(TIMEZONE).add(1, "day").startOf("day").diff(moment.tz(TIMEZONE));

/**
 * Runs the sweep at 12:00 AM Bangladesh time every day.
 *
 * The next run is timed from the clock rather than a fixed 24h interval, so the
 * job cannot drift off midnight over months of uptime. It also sweeps once at
 * startup to cover a deploy or outage that spanned midnight.
 */
export const startBirthdayGreetingScheduler = () => {
  if (timer) return;

  const scheduleNext = () => {
    timer = setTimeout(
      async () => {
        await sendBirthdayGreetings();
        scheduleNext();
      },
      Math.max(msUntilNextDhakaMidnight(), 1000),
    );
  };

  scheduleNext();
  void sendBirthdayGreetings();
};

export const stopBirthdayGreetingScheduler = () => {
  if (timer) clearTimeout(timer);
  timer = undefined;
};
